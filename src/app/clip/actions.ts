"use server";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { uuidv7 } from "uuidv7";
import { withTenantContext, schema } from "@/db";
import { getSession } from "@/lib/session";
import { can } from "@/lib/access";
import { linkCard, logCard } from "@/lib/cards";
import { storeImage } from "@/lib/storage";
import { fetchImage, IMAGE_TYPES } from "@/lib/capture/fetch";
import { parsePage } from "@/lib/capture/parse";
import { extractFromPage } from "@/lib/capture/extract";
import { captureContext, hostOf, isHttpUrl, linkOnlyDraft, suggestSupplier, toDraft } from "@/lib/capture/draft";
import { CHECK_FIELDS, checksToColumns } from "@/lib/capture/fields";
import { aiTurn, inMinutes } from "@/lib/ai-limits";
import { LIVE_LINK } from "@/lib/project-archive";
import { CLIP_HTML_LIMIT } from "@/lib/clip-button";
import type { CaptureDraft } from "@/lib/capture/types";

/**
 * The window the "Save to presents" button opens. The page arrives from the designer's own browser, already read
 * by her, so nothing is fetched from the shop here except a photo her browser couldn't hand over. What arrives is
 * treated like any fetched page: parsed, read by the card filler, never rendered. Nothing is saved until she presses
 * the button in the window, so a page that opens this window by itself can add nothing.
 */

export type ClipProject = { id: string; name: string };
export type ClipRead =
  | { ok: false; signedOut?: true; error: string }
  | { ok: true; draft: CaptureDraft; known: { cardId: string; title: string; imageUrl: string | null } | null; projects: ClipProject[]; note: string | null };
export type ClipSaved =
  | { ok: false; error: string }
  | { ok: true; cardId: string; project: ClipProject | null; note: string | null };

const SIGNED_OUT = { ok: false as const, signedOut: true as const, error: "Sign in to presents first, then press the button again." };
const NO_PERMISSION = { ok: false as const, error: "You don't have permission to add products. Ask your studio admin." };
const UNSORTED = { name: "Unsorted", slug: "unsorted" };

export async function readClip(input: { url: string; html: string }): Promise<ClipRead> {
  const s = await getSession();
  if (!s) return SIGNED_OUT;
  if (!(await can(s, "capture", "canCreate"))) return NO_PERMISSION;
  const url = String(input?.url ?? "").trim();
  const html = String(input?.html ?? "").slice(0, CLIP_HTML_LIMIT);
  if (!isHttpUrl(url) || url.length > 2000) return { ok: false, error: "This page's address can't be saved as a link." };

  const { projects, known } = await withTenantContext(s.firm.id, async (tx) => {
    const P = schema.projects, C = schema.productCards;
    const projects = await tx.select({ id: P.id, name: P.name }).from(P).where(ne(P.status, "completed")).orderBy(desc(P.updatedAt)).limit(200);
    const [known] = await tx.select({ cardId: C.id, title: C.title, imageUrl: C.primaryImageBlobUrl }).from(C)
      .where(and(eq(C.sourceUrl, url), eq(C.status, "active"))).orderBy(desc(C.createdAt)).limit(1);
    return { projects, known: known ?? null };
  });
  const ctx = await captureContext(s);
  if (known) return { ok: true, draft: linkOnlyDraft(s, ctx, url), known, projects, note: null };

  let page;
  try { page = parsePage(html, url); } catch { return { ok: false, error: "This page couldn't be read. Try again once it has finished loading." }; }
  const candidates = page.images.map((i) => i.url);
  const plain = (): CaptureDraft => {
    const d = linkOnlyDraft(s, ctx, url);
    const title = (page.meta["og:title"] || page.title || d.title).replace(/\s+/g, " ").trim().slice(0, 200);
    return { ...d, title, needsCheck: title ? { title: true } : {}, imageCandidates: candidates, selectedImages: candidates.slice(0, 1) };
  };
  if (page.jsonLd.length === 0 && page.text.length < 300) {
    return { ok: true, draft: plain(), known: null, projects, note: "This page had very little on it to read. Check that it is a product's own page." };
  }
  const wait = await aiTurn(s.firm.id, s.user.id, "capture_link");
  if (wait != null) return { ok: true, draft: plain(), known: null, projects, note: `The card filler has read its hourly share and can read again ${inMinutes(wait)}. The name, the photo and the link are here.` };
  try {
    const res = await extractFromPage(page, ctx.groups.map((g) => g.slug) as [string, ...string[]]);
    return { ok: true, draft: toDraft(s, ctx, res, url, candidates, page.meta["og:site_name"] ?? null), known: null, projects, note: null };
  } catch (e) {
    console.error("clip: extraction failed", hostOf(url), e instanceof Error ? e.message : e);
    return { ok: true, draft: plain(), known: null, projects, note: "The card filler couldn't read the details just now. The name, the photo and the link are here." };
  }
}

const text = (max: number) => z.string().max(max * 4).transform((v) => v.replace(/\s+/g, " ").trim().slice(0, max));
const Draft = z.object({
  sourceUrl: z.string().max(2000),
  title: text(200), brand: text(120), skuCode: text(80),
  description: z.string().max(16000).transform((v) => v.trim().slice(0, 4000)),
  dimensionsText: text(300), materialsText: text(500), finishSpecText: text(300),
  publicPrice: z.string().max(40), currency: z.string().max(8), selectionGroupId: z.string().max(60), styleTags: z.string().max(600),
  needsCheck: z.record(z.string(), z.boolean()).optional(),
  aiExtracted: z.boolean().optional(), aiModel: z.string().max(80).optional(),
});
const UUID = z.string().uuid();
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Reads a typed price such as "1.250,00" or "1250.5". Null when there is none; undefined when it isn't a number. */
function money(raw: string): string | null | undefined {
  const v = raw.replace(/\s|[€$£]/g, "");
  if (!v) return null;
  if (!/^[\d.,]+$/.test(v)) return undefined;
  const n = /,\d{1,2}$/.test(v) ? v.replace(/\./g, "").replace(",", ".") : v.replace(/,/g, "");
  return /^\d{1,9}(\.\d{1,2})?$/.test(n) ? Number(n).toFixed(2) : undefined;
}

export async function saveClip(form: FormData): Promise<ClipSaved> {
  const s = await getSession();
  if (!s) return SIGNED_OUT;
  if (!(await can(s, "capture", "canCreate"))) return NO_PERMISSION;
  const projectId = UUID.safeParse(form.get("projectId")).success ? String(form.get("projectId")) : null;
  const knownId = UUID.safeParse(form.get("cardId")).success ? String(form.get("cardId")) : null;

  // A product the studio already has: the project points to the same card.
  if (knownId) {
    if (!projectId) return { ok: true, cardId: knownId, project: null, note: "It is already in your library." };
    return withTenantContext(s.firm.id, async (tx): Promise<ClipSaved> => {
      const C = schema.productCards, L = schema.projectLinks;
      const [card] = await tx.select().from(C).where(eq(C.id, knownId)).limit(1);
      if (!card) return { ok: false, error: "That product is no longer in your library." };
      const [project] = await tx.select({ id: schema.projects.id, name: schema.projects.name }).from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
      const [live] = await tx.select({ id: L.id }).from(L).where(and(eq(L.projectId, projectId), eq(L.productCardId, card.id), inArray(L.linkStatus, [...LIVE_LINK]))).limit(1);
      if (live && project) return { ok: true, cardId: card.id, project, note: "It was already on this project." };
      const outcome = await linkCard(tx, s, card, projectId, [], "1");
      if (outcome !== "linked" || !project) return { ok: false, error: outcome === "archived_project" ? "That project is completed, so nothing can be added to it." : "That project can't take new products." };
      return { ok: true, cardId: card.id, project, note: "Already in your library, so the same product was used." };
    });
  }

  let raw: unknown;
  try { raw = JSON.parse(String(form.get("draft") ?? "")); } catch { return { ok: false, error: "That couldn't be saved. Press the button on the product page again." }; }
  const parsed = Draft.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That couldn't be saved. Press the button on the product page again." };
  const d = parsed.data;
  if (!d.title) return { ok: false, error: "Give the product a name." };
  if (!isHttpUrl(d.sourceUrl)) return { ok: false, error: "This page's address can't be saved as a link." };
  const price = money(d.publicPrice);
  if (price === undefined) return { ok: false, error: "The price isn't a number. Use digits, for example 1.250,00." };
  const currency = /^[A-Za-z]{3}$/.test(d.currency) ? d.currency.toUpperCase() : s.firm.defaultCurrency;

  // Photos: the ones her browser handed over come as files; any it couldn't are fetched from the shop, where that is allowed.
  let order: string[] = [];
  try { order = (JSON.parse(String(form.get("imageOrder") ?? "[]")) as unknown[]).map(String).slice(0, 4); } catch { /* none */ }
  const uploads = form.getAll("photo").filter((f): f is File => f instanceof File && f.size > 0).slice(0, 4);
  const cardId = uuidv7();
  const stored = await Promise.allSettled(order.map(async (entry): Promise<string | null> => {
    const base = `firms/${s.firm.id}/cards/${cardId}/${uuidv7()}`;
    if (entry.startsWith("upload:")) {
      const f = uploads[Number(entry.slice(7))];
      if (!f || !PHOTO_TYPES.includes(f.type) || f.size > 3_500_000) return null;
      return storeImage(`${base}.${IMAGE_TYPES[f.type]}`, new Uint8Array(await f.arrayBuffer()), f.type);
    }
    if (entry.startsWith("url:") && isHttpUrl(entry.slice(4))) {
      const img = await fetchImage(entry.slice(4));
      return storeImage(`${base}.${img.ext}`, img.bytes, img.contentType);
    }
    return null;
  }));
  const photos = [...new Set(stored.flatMap((r) => (r.status === "fulfilled" && r.value ? [r.value] : [])))];
  const ctx = await captureContext(s);

  return withTenantContext(s.firm.id, async (tx): Promise<ClipSaved> => {
    const G = schema.selectionGroups, C = schema.productCards;
    // Pressed twice, or saved from another window meanwhile: the link is one product.
    const [same] = await tx.select({ id: C.id }).from(C).where(and(eq(C.sourceUrl, d.sourceUrl), eq(C.status, "active"))).orderBy(desc(C.createdAt)).limit(1);
    let groupId = ctx.groups.find((g) => g.id === d.selectionGroupId)?.id ?? null;
    if (!groupId) {
      await tx.insert(G).values({ firmId: s.firm.id, name: UNSORTED.name, slug: UNSORTED.slug, isSystemDefault: true, sortOrder: 999 }).onConflictDoNothing();
      [{ id: groupId }] = await tx.select({ id: G.id }).from(G).where(eq(G.slug, UNSORTED.slug)).limit(1);
    }
    const supplier = suggestSupplier(ctx, d.sourceUrl, null);
    const checks: Record<string, boolean> = Object.fromEntries(CHECK_FIELDS.filter((f) => d.needsCheck?.[f] === true).map((f) => [f, true]));
    let card;
    if (same) [card] = await tx.select().from(C).where(eq(C.id, same.id)).limit(1);
    else {
      [card] = await tx.insert(C).values({
        id: cardId, firmId: s.firm.id, sourceUrl: d.sourceUrl, supplierId: supplier?.id ?? null,
        title: d.title, brand: d.brand || null, skuCode: d.skuCode || null, description: d.description || null,
        dimensionsText: d.dimensionsText || null, materialsText: d.materialsText || null, finishSpecText: d.finishSpecText || null,
        selectionGroupId: groupId!, currency, publicPrice: price,
        styleTags: [...new Set(d.styleTags.split(",").map((t) => t.trim().toLowerCase().slice(0, 40)).filter(Boolean))].slice(0, 12),
        primaryImageBlobUrl: photos[0] ?? null, galleryImageBlobUrls: photos.slice(1),
        aiExtractedAt: d.aiExtracted ? new Date() : null, aiNeedsCheckFields: checksToColumns(checks), createdBy: s.user.id,
      }).returning();
      await logCard(tx, s, card.id, "created", projectId, { photos: photos.length, dropped: "button" });
      if (d.aiExtracted) await logCard(tx, s, card.id, "ai_extracted", projectId, { source: "page", model: d.aiModel || null });
    }
    if (!projectId) return { ok: true, cardId: card.id, project: null, note: same ? "It is already in your library." : null };
    const [project] = await tx.select({ id: schema.projects.id, name: schema.projects.name }).from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
    const L = schema.projectLinks;
    const [live] = await tx.select({ id: L.id }).from(L).where(and(eq(L.projectId, projectId), eq(L.productCardId, card.id), inArray(L.linkStatus, [...LIVE_LINK]))).limit(1);
    if (live && project) return { ok: true, cardId: card.id, project, note: "It was already on this project." };
    const outcome = await linkCard(tx, s, card, projectId, [], "1");
    if (outcome !== "linked" || !project) throw new Error(outcome === "archived_project" ? "completed" : "project");
    return { ok: true, cardId: card.id, project, note: null };
  }).catch((e): ClipSaved => {
    const why = e instanceof Error ? e.message : "";
    if (why === "completed") return { ok: false, error: "That project is completed, so nothing can be added to it." };
    if (why === "project") return { ok: false, error: "That project can't take new products." };
    console.error("clip: save failed", why);
    return { ok: false, error: "That couldn't be saved. Try again." };
  });
}
