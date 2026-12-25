"use server";
import { and, asc, desc, eq, gte, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { uuidv7 } from "uuidv7";
import { withTenantContext, schema } from "@/db";
import { getSession, getWaiting } from "@/lib/session";
import { can } from "@/lib/access";
import { linkCard, logCard } from "@/lib/cards";
import { storeImage } from "@/lib/storage";
import { fetchImage, IMAGE_TYPES } from "@/lib/capture/fetch";
import { parsePage } from "@/lib/capture/parse";
import { extractFromPage } from "@/lib/capture/extract";
import { captureContext, hostOf, isHttpUrl, linkOnlyDraft, suggestSupplier, toDraft } from "@/lib/capture/draft";
import { CHECK_FIELDS, checksToColumns } from "@/lib/capture/fields";
import { aiTurn, inMinutes } from "@/lib/ai-limits";
import { prepareImport } from "@/app/app/projects/[id]/board/import-actions";
import { putInArea } from "@/app/app/projects/[id]/board/actions";
import { LIVE_LINK } from "@/lib/project-archive";
import { CLIP_HTML_LIMIT } from "@/lib/clip-button";
import type { CaptureDraft } from "@/lib/capture/types";

/**
 * The window the "Save to presents" button opens. The page arrives from the designer's own browser, already read
 * by her, so nothing is fetched from the shop here except a photo her browser couldn't hand over. What arrives is
 * treated like any fetched page: parsed, read by the card filler, never rendered. Nothing is saved until she presses
 * the button in the window, so a page that opens this window by itself can add nothing.
 */

export type ClipArea = { id: string; name: string };
export type ClipProject = { id: string; name: string; areas?: ClipArea[] };
export type ClipRead =
  | { ok: false; signedOut?: true; elsewhere?: true; error: string }
  | { ok: true; draft: CaptureDraft; known: { cardId: string; title: string; imageUrl: string | null } | null; projects: ClipProject[]; note: string | null };
export type ClipSaved =
  | { ok: false; error: string }
  | { ok: true; cardId: string; project: ClipProject | null; area?: string | null; note: string | null };

const SIGNED_OUT = { ok: false as const, signedOut: true as const, error: "Sign in to presents first, then press the button again." };
const ELSEWHERE_NOW = { ok: false as const, elsewhere: true as const, error: "This login is open on another computer. Open presents here and choose to continue, then press the button again." };
const noSession = async () => ((await getWaiting()) ? ELSEWHERE_NOW : SIGNED_OUT);
const NO_PERMISSION = { ok: false as const, error: "You don't have permission to add products. Ask your studio admin." };
type Session = NonNullable<Awaited<ReturnType<typeof getSession>>>;
const UNSORTED = { name: "Unsorted", slug: "unsorted" };

export async function readClip(input: { url: string; html: string }): Promise<ClipRead> {
  const s = await getSession();
  if (!s) return noSession();
  if (!(await can(s, "capture", "canCreate"))) return NO_PERMISSION;
  const url = String(input?.url ?? "").trim();
  const html = String(input?.html ?? "").slice(0, CLIP_HTML_LIMIT);
  if (!isHttpUrl(url) || url.length > 2000) return { ok: false, error: "This page's address can't be saved as a link." };

  const { projects, known } = await withTenantContext(s.firm.id, async (tx) => {
    const P = schema.projects, C = schema.productCards;
    const projects = await tx.select({ id: P.id, name: P.name }).from(P).where(ne(P.status, "completed")).orderBy(desc(P.updatedAt)).limit(200);
    const Z = schema.zones;
    const zones = projects.length ? await tx.select({ id: Z.id, name: Z.name, projectId: Z.projectId }).from(Z)
      .where(inArray(Z.projectId, projects.map((p) => p.id))).orderBy(asc(Z.sortOrder), asc(Z.id)) : [];
    const withAreas = projects.map((p) => ({ ...p, areas: zones.filter((z) => z.projectId === p.id).map(({ id, name }) => ({ id, name })) }));
    const [known] = await tx.select({ cardId: C.id, title: C.title, imageUrl: C.primaryImageBlobUrl }).from(C)
      .where(and(eq(C.sourceUrl, url), eq(C.status, "active"))).orderBy(desc(C.createdAt)).limit(1);
    return { projects: withAreas, known: known ?? null };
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

/**
 * Saves what the window or the browser button's side window shows. The side window also names an area, one of the
 * project's own (`zoneId`) or a new one (`newArea`), because only products in an area are part of the project.
 */
export async function saveClip(form: FormData): Promise<ClipSaved> {
  const s = await getSession();
  if (!s) return noSession();
  const projectId = String(form.get("projectId") ?? "");
  const newArea = String(form.get("newArea") ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  let zoneId = UUID.safeParse(form.get("zoneId")).success ? String(form.get("zoneId")) : null;
  const mayPlace = await can(s, "zones", "canEdit");
  if (newArea && UUID.safeParse(projectId).success) {
    if (!(await can(s, "zones", "canCreate"))) return { ok: false, error: "You can't add areas to this project. Choose one it already has." };
    const made = await prepareImport({ projectId, areas: [{ name: newArea, count: 1 }], suppliers: [] });
    if (!made.ok) return { ok: false, error: made.error };
    zoneId = Object.entries(made.areas).find(([k]) => k === newArea.toLowerCase())?.[1] ?? null;
  }
  const res = await save(s, form, mayPlace ? zoneId : null);
  if (!res.ok || !res.project || !zoneId) return res;
  if (!mayPlace) return { ...res, note: "You can't arrange areas on this project, so it waits outside them." };

  // A product that was on the project already is put in the chosen area too, if it isn't there.
  const Z = schema.projectLinkZones, L = schema.projectLinks;
  const find = () => withTenantContext(s.firm.id, async (tx) => {
    const [area] = await tx.select({ name: schema.zones.name }).from(schema.zones).where(and(eq(schema.zones.id, zoneId), eq(schema.zones.projectId, projectId))).limit(1);
    const links = await tx.select({ id: L.id, zoneId: Z.zoneId }).from(L).leftJoin(Z, eq(Z.projectLinkId, L.id))
      .where(and(eq(L.projectId, projectId), eq(L.productCardId, res.cardId), inArray(L.linkStatus, [...LIVE_LINK]))).orderBy(asc(L.id));
    return { area: area?.name ?? null, linkId: links[0]?.id ?? null, there: links.some((l) => l.zoneId === zoneId) };
  });
  const { area, linkId, there } = await find();
  if (!area || !linkId) return res;
  if (there) return { ...res, area };
  const put = await putInArea({ projectId, linkId, zoneId, placementId: uuidv7() });
  return put.ok ? { ...res, area, note: null } : { ...res, note: put.error };
}

export type AddedToday = { linkId: string; projectId: string; title: string; imageUrl: string | null; price: string | null; currency: string; area: string | null; project: string };

/** What this person added to projects since her day began, the newest first, for the foot of the side window. */
export async function addedToday(since: string): Promise<AddedToday[]> {
  const s = await getSession();
  if (!s) return [];
  const from = new Date(since);
  const dayAgo = Date.now() - 26 * 3_600_000;
  if (Number.isNaN(from.getTime()) || from.getTime() < dayAgo) return [];
  return withTenantContext(s.firm.id, async (tx) => {
    const L = schema.projectLinks, LZ = schema.projectLinkZones;
    const links = await tx.select({ linkId: L.id, projectId: L.projectId, title: L.snapshotTitle, imageUrl: L.snapshotImageBlobUrl, price: L.snapshotPublicPrice, currency: L.currency, project: schema.projects.name })
      .from(L).innerJoin(schema.projects, eq(schema.projects.id, L.projectId))
      .where(and(eq(L.linkedBy, s.user.id), gte(L.linkedAt, from), inArray(L.linkStatus, [...LIVE_LINK]))).orderBy(desc(L.linkedAt), desc(L.id)).limit(12);
    if (!links.length) return [];
    const zones = await tx.select({ linkId: LZ.projectLinkId, name: schema.zones.name }).from(LZ).innerJoin(schema.zones, eq(schema.zones.id, LZ.zoneId))
      .where(inArray(LZ.projectLinkId, links.map((l) => l.linkId)));
    return links.map((l) => ({ ...l, area: zones.find((z) => z.linkId === l.linkId)?.name ?? null }));
  });
}

async function save(s: Session, form: FormData, zoneId: string | null): Promise<ClipSaved> {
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
      const outcome = await linkCard(tx, s, card, projectId, zoneId ? [zoneId] : [], "1");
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
  const supplierName = form.has("supplier") ? String(form.get("supplier")).replace(/\s+/g, " ").trim().slice(0, 120) : null;
  const photoNote = order.length > 0 && photos.length === 0 ? "The shop kept its photo, so paste a screenshot of it on the product." : null;

  return withTenantContext(s.firm.id, async (tx): Promise<ClipSaved> => {
    const G = schema.selectionGroups, C = schema.productCards;
    // Pressed twice, or saved from another window meanwhile: the link is one product.
    const [same] = await tx.select({ id: C.id }).from(C).where(and(eq(C.sourceUrl, d.sourceUrl), eq(C.status, "active"))).orderBy(desc(C.createdAt)).limit(1);
    let groupId = ctx.groups.find((g) => g.id === d.selectionGroupId)?.id ?? null;
    if (!groupId) {
      await tx.insert(G).values({ firmId: s.firm.id, name: UNSORTED.name, slug: UNSORTED.slug, isSystemDefault: true, sortOrder: 999 }).onConflictDoNothing();
      [{ id: groupId }] = await tx.select({ id: G.id }).from(G).where(eq(G.slug, UNSORTED.slug)).limit(1);
    }
    // The side window shows the supplier's name and lets her correct it; a name the studio doesn't have yet is added.
    let supplierId = supplierName === null ? suggestSupplier(ctx, d.sourceUrl, null)?.id ?? null : null;
    if (supplierName && !same) {
      const S = schema.suppliers;
      const [found] = await tx.select({ id: S.id }).from(S).where(and(isNull(S.deletedAt), sql`lower(${S.name}) = lower(${supplierName})`)).limit(1);
      supplierId = found?.id ?? (await tx.insert(S).values({ firmId: s.firm.id, name: supplierName, websiteUrl: new URL(d.sourceUrl).origin, createdBy: s.user.id }).returning({ id: S.id }))[0].id;
    }
    const checks: Record<string, boolean> = Object.fromEntries(CHECK_FIELDS.filter((f) => d.needsCheck?.[f] === true).map((f) => [f, true]));
    let card;
    if (same) [card] = await tx.select().from(C).where(eq(C.id, same.id)).limit(1);
    else {
      [card] = await tx.insert(C).values({
        id: cardId, firmId: s.firm.id, sourceUrl: d.sourceUrl, supplierId,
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
    if (!projectId) return { ok: true, cardId: card.id, project: null, note: same ? "It is already in your library." : photoNote };
    const [project] = await tx.select({ id: schema.projects.id, name: schema.projects.name }).from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
    const L = schema.projectLinks;
    const [live] = await tx.select({ id: L.id }).from(L).where(and(eq(L.projectId, projectId), eq(L.productCardId, card.id), inArray(L.linkStatus, [...LIVE_LINK]))).limit(1);
    if (live && project) return { ok: true, cardId: card.id, project, note: "It was already on this project." };
    const outcome = await linkCard(tx, s, card, projectId, zoneId ? [zoneId] : [], "1");
    if (outcome !== "linked" || !project) throw new Error(outcome === "archived_project" ? "completed" : "project");
    return { ok: true, cardId: card.id, project, note: photoNote };
  }).catch((e): ClipSaved => {
    const why = e instanceof Error ? e.message : "";
    if (why === "completed") return { ok: false, error: "That project is completed, so nothing can be added to it." };
    if (why === "project") return { ok: false, error: "That project can't take new products." };
    console.error("clip: save failed", why);
    return { ok: false, error: "That couldn't be saved. Try again." };
  });
}
