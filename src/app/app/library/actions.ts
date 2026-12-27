"use server";
import { tradeChange } from "@/lib/price-history";
import { redirect, RedirectType } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { uuidv7 } from "uuidv7";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { can } from "@/lib/access";
import { fetchPage, fetchImage, CaptureFetchError, IMAGE_TYPES } from "@/lib/capture/fetch";
import { parsePage } from "@/lib/capture/parse";
import { extractFromPage, extractFromScreenshot } from "@/lib/capture/extract";
import { captureContext, linkOnlyDraft, toDraft } from "@/lib/capture/draft";
import { CHECK_FIELDS, checksFromColumns, checksToColumns, type CheckField } from "@/lib/capture/fields";
import type { CaptureResult, SaveState } from "@/lib/capture/types";
import { FORMULAS, clientPrice, parseMoney } from "@/lib/money";
import { storeImage } from "@/lib/storage";
import { linkCard, logCard, type LinkOutcome } from "@/lib/cards";
import { aiLimitText, aiTurn } from "@/lib/ai-limits";

type Session = Awaited<ReturnType<typeof requireSession>>;
const UUID = z.string().uuid();
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
import { hostOf, isHttpUrl } from "@/lib/capture/draft";

/* ---------- capture: read a page or a screenshot into a draft (nothing is saved) ---------- */

const NO_PERMISSION: CaptureResult = { ok: false, error: "You don't have permission to add products.", offerScreenshot: false };
const AI_DOWN = "The card filler couldn't read this just now. Try again in a minute, or start blank and type the details.";

export async function readProductPage(rawUrl: string): Promise<CaptureResult> {
  const s = await requireSession();
  if (!(await can(s, "capture", "canCreate"))) return NO_PERMISSION;
  const url = rawUrl.trim();
  if (!isHttpUrl(url) || url.length > 2000) {
    return { ok: false, error: "That doesn't look like a web address. Copy the full link from the shop's page.", offerScreenshot: false };
  }
  let page;
  try {
    const { html, finalUrl } = await fetchPage(url);
    page = parsePage(html, finalUrl);
  } catch (e) {
    if (e instanceof CaptureFetchError && e.reason === "blocked") {
      return { ok: false, error: "That address can't be opened from here.", offerScreenshot: false };
    }
    if (e instanceof CaptureFetchError && e.reason === "not_found") {
      return { ok: false, error: "The shop says this page doesn't exist any more. Check the link, or paste a screenshot of the page instead.", offerScreenshot: true };
    }
    // The shop turned our reader away. The link still goes in, with the name its address gives; a screenshot fills the rest.
    console.error("capture: page fetch failed", hostOf(url), e instanceof CaptureFetchError ? e.reason : "", e instanceof Error ? e.message : e);
    return { ok: true, draft: linkOnlyDraft(s, await captureContext(s), url), unread: hostOf(url) ?? "This shop" };
  }
  if (page.jsonLd.length === 0 && page.text.length < 300) {
    return { ok: false, error: "The page came back almost empty, which usually means the shop builds it in the browser. Paste a screenshot of it here instead.", offerScreenshot: true };
  }
  const ctx = await captureContext(s);
  const wait = await aiTurn(s.firm.id, s.user.id, "capture_link");
  if (wait != null) return { ok: false, error: `${aiLimitText(wait)} Or start blank and type the details.`, offerScreenshot: false };
  try {
    const res = await extractFromPage(page, ctx.groups.map((g) => g.slug) as [string, ...string[]]);
    return { ok: true, draft: toDraft(s, ctx, res, page.url, page.images.map((i) => i.url), page.meta["og:site_name"] ?? null) };
  } catch (e) {
    console.error("capture: extraction failed", hostOf(url), e);
    return { ok: false, error: AI_DOWN, offerScreenshot: true };
  }
}

const SCREENSHOT_TYPES = ["image/jpeg", "image/png", "image/webp"];

export async function readScreenshot(form: FormData): Promise<CaptureResult> {
  const s = await requireSession();
  if (!(await can(s, "capture", "canCreate"))) return NO_PERMISSION;
  const file = form.get("screenshot");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose a screenshot first.", offerScreenshot: true };
  if (!SCREENSHOT_TYPES.includes(file.type)) return { ok: false, error: "Use a PNG, JPEG or WebP screenshot.", offerScreenshot: true };
  if (file.size > 3_500_000) return { ok: false, error: "That screenshot is too large. Try a smaller one.", offerScreenshot: true };
  const sourceUrl = isHttpUrl(str(form, "sourceUrl")) ? str(form, "sourceUrl") : null;
  const ctx = await captureContext(s);
  const wait = await aiTurn(s.firm.id, s.user.id, "capture_screenshot");
  if (wait != null) return { ok: false, error: `${aiLimitText(wait)} Or start blank and type the details.`, offerScreenshot: false };
  try {
    const res = await extractFromScreenshot(new Uint8Array(await file.arrayBuffer()), file.type, ctx.groups.map((g) => g.slug) as [string, ...string[]]);
    return { ok: true, draft: toDraft(s, ctx, res, sourceUrl, [], null) };
  } catch (e) {
    console.error("capture: screenshot extraction failed", e);
    return { ok: false, error: AI_DOWN, offerScreenshot: true };
  }
}

/* ---------- save: the review form posts here ---------- */

const optional = (max: number) => z.string().trim().max(max).transform((v) => v || null);

function readCardForm(form: FormData) {
  const base = z.object({
    title: z.string().trim().min(1, "Give the product a name.").max(200),
    brand: optional(120), skuCode: optional(80), description: optional(4000),
    dimensionsText: optional(300), materialsText: optional(500), finishSpecText: optional(300),
    selectionGroupId: z.string().uuid("Choose a group for the product."),
    currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Currency must be a 3-letter code such as EUR."),
    formula: z.enum(FORMULAS),
    designerComments: z.string().max(4000),
  }).safeParse({
    title: str(form, "title"), brand: str(form, "brand"), skuCode: str(form, "skuCode"), description: str(form, "description"),
    dimensionsText: str(form, "dimensionsText"), materialsText: str(form, "materialsText"), finishSpecText: str(form, "finishSpecText"),
    selectionGroupId: str(form, "selectionGroupId"), currency: str(form, "currency"), formula: str(form, "formula"),
    designerComments: String(form.get("designerComments") ?? "").trim(),
  });
  if (!base.success) return { error: base.error.issues[0]?.message ?? "Check the form and try again." };
  const d = base.data;

  let publicPrice: string | null, tradePrice: string | null, custom: string | null, formulaValue: string | null;
  try {
    publicPrice = parseMoney(str(form, "publicPrice"));
    tradePrice = parseMoney(str(form, "tradePrice"));
    custom = d.formula === "custom" ? parseMoney(str(form, "customClientPrice")) : null;
    const fv = str(form, "formulaValue").replace(",", ".");
    formulaValue = d.formula === "custom" || fv === "" ? null : /^-?\d{1,6}(\.\d{1,4})?$/.test(fv) ? fv : (() => { throw new Error(); })();
  } catch {
    return { error: "One of the prices isn't a number. Use digits, for example 1.250,00." };
  }

  let needsCheck: Partial<Record<CheckField, boolean>> = {};
  try {
    const raw = JSON.parse(str(form, "needsCheck") || "{}") as Record<string, unknown>;
    needsCheck = Object.fromEntries(CHECK_FIELDS.filter((f) => raw[f] === true).map((f) => [f, true]));
  } catch { /* no flags */ }

  const styleTags = [...new Set(str(form, "styleTags").split(",").map((t) => t.trim().toLowerCase().slice(0, 40)).filter(Boolean))].slice(0, 12);
  // A typed address may come without "https://".
  const typedUrl = str(form, "sourceUrl").trim();
  const fullUrl = typedUrl && !/^https?:\/\//i.test(typedUrl) ? `https://${typedUrl}` : typedUrl;
  const sourceUrl = isHttpUrl(fullUrl) ? fullUrl.slice(0, 2000) : null;
  const quantity = str(form, "quantity").replace(",", ".") || "1";

  return {
    card: {
      title: d.title, brand: d.brand, skuCode: d.skuCode, description: d.description,
      dimensionsText: d.dimensionsText, materialsText: d.materialsText, finishSpecText: d.finishSpecText,
      selectionGroupId: d.selectionGroupId, styleTags, currency: d.currency,
      publicPrice, tradePrice, pricingFormulaType: d.formula, pricingFormulaValue: formulaValue,
      clientPrice: clientPrice(d.formula, formulaValue, tradePrice, publicPrice, custom), isCustomPrice: d.formula === "custom",
      designerComments: d.designerComments,
    },
    sourceUrl, needsCheck,
    supplier: { choice: str(form, "supplierId"), name: str(form, "newSupplierName").slice(0, 120), website: str(form, "newSupplierWebsite") },
    projectId: UUID.safeParse(str(form, "projectId")).success ? str(form, "projectId") : null,
    from: UUID.safeParse(str(form, "from")).success ? str(form, "from") : null,
    at: ["board", "boq", "tracking", "archive"].includes(str(form, "at")) ? str(form, "at") : null,
    zoneIds: form.getAll("zoneId").map(String).filter((v) => UUID.safeParse(v).success),
    quantity: /^\d{1,5}(\.\d{1,2})?$/.test(quantity) && Number(quantity) > 0 ? quantity : null,
  };
}

const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];

/**
 * Copies the chosen photos into Blob once (spec 4.2 step 4) so vendor hotlinks never break a
 * presentation. Order follows the form: the first photo becomes the cover. Failures are skipped.
 */
async function storePhotos(firmId: string, cardId: string, order: string[], uploads: File[], keep: Set<string>) {
  const jobs = order.slice(0, 12).map(async (entry): Promise<string | null> => {
    const base = `firms/${firmId}/cards/${cardId}/${uuidv7()}`;
    if (entry.startsWith("keep:")) return keep.has(entry.slice(5)) ? entry.slice(5) : null;
    if (entry.startsWith("upload:")) {
      const f = uploads[Number(entry.slice(7))];
      if (!f || !PHOTO_TYPES.includes(f.type) || f.size > 8_000_000) return null;
      return storeImage(`${base}.${IMAGE_TYPES[f.type]}`, new Uint8Array(await f.arrayBuffer()), f.type);
    }
    if (entry.startsWith("url:") && isHttpUrl(entry.slice(4))) {
      const img = await fetchImage(entry.slice(4));
      return storeImage(`${base}.${img.ext}`, img.bytes, img.contentType);
    }
    return null;
  });
  const results = await Promise.allSettled(jobs);
  results.forEach((r) => { if (r.status === "rejected") console.error("capture: photo copy failed", r.reason instanceof Error ? r.reason.message : r.reason); });
  const urls = results.map((r) => (r.status === "fulfilled" ? r.value : null)).filter((u): u is string => !!u);
  return { urls: [...new Set(urls)], failed: results.filter((r) => r.status === "rejected").length };
}

/** One photo's bytes for the crop window, when the place it is kept doesn't let a page read it. Nothing is stored. */
export async function photoForCrop(url: string): Promise<{ bytes: Uint8Array; type: string } | null> {
  const s = await requireSession();
  if (!(await can(s, "capture", "canEdit")) && !(await can(s, "capture", "canCreate"))) return null;
  if (typeof url !== "string" || url.length > 2000 || !isHttpUrl(url)) return null;
  try {
    const img = await fetchImage(url);
    // A function's answer is limited to 4.5 MB.
    return img.bytes.byteLength > 4_200_000 ? null : { bytes: img.bytes, type: img.contentType };
  } catch { return null; }
}

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

/** Resolves the supplier choice: an existing supplier (checked under RLS), a new one, or none. */
async function resolveSupplier(tx: Tx, s: Session, sup: { choice: string; name: string; website: string }): Promise<string | null | "invalid"> {
  if (sup.choice === "new") {
    if (!sup.name) return "invalid";
    const website = isHttpUrl(sup.website) ? new URL(sup.website).origin : null;
    const [row] = await tx.insert(schema.suppliers).values({ firmId: s.firm.id, name: sup.name, websiteUrl: website, createdBy: s.user.id })
      .returning({ id: schema.suppliers.id });
    return row.id;
  }
  if (!sup.choice) return null;
  if (!UUID.safeParse(sup.choice).success) return "invalid";
  const [row] = await tx.select({ id: schema.suppliers.id }).from(schema.suppliers)
    .where(and(eq(schema.suppliers.id, sup.choice), isNull(schema.suppliers.deletedAt))).limit(1);
  return row ? row.id : "invalid";
}

const LINK_ERROR: Record<Exclude<LinkOutcome, "linked">, string> = {
  project_missing: "That project no longer exists.",
  archived_project: "That project is completed, so nothing can be added to it.",
  card_archived: "Archived products can't be added to projects.",
};

export async function createCard(_: SaveState, form: FormData): Promise<SaveState> {
  const s = await requireSession();
  if (!(await can(s, "capture", "canCreate"))) return { error: "You don't have permission to add products." };
  const r = readCardForm(form);
  if ("error" in r) return { error: r.error };
  if (r.projectId && !r.quantity) return { error: "Quantity must be a positive number." };
  const linkRooms = r.projectId && (await can(s, "zones", "canEdit")) ? r.zoneIds : [];

  let order: string[] = [];
  try { order = (JSON.parse(str(form, "imageOrder") || "[]") as unknown[]).map(String); } catch { /* none */ }
  const uploads = form.getAll("photo").filter((f): f is File => f instanceof File && f.size > 0).slice(0, 8);
  const cardId = uuidv7();
  const photos = await storePhotos(s.firm.id, cardId, order, uploads, new Set());
  const aiExtracted = str(form, "aiExtracted") === "1";

  const outcome = await withTenantContext(s.firm.id, async (tx) => {
    const [group] = await tx.select({ id: schema.selectionGroups.id }).from(schema.selectionGroups)
      .where(eq(schema.selectionGroups.id, r.card.selectionGroupId)).limit(1);
    if (!group) return { error: "Choose a group for the product." };
    const supplierId = await resolveSupplier(tx, s, r.supplier);
    if (supplierId === "invalid") return { error: "Choose a supplier from the list, or give the new supplier a name." };
    const [card] = await tx.insert(schema.productCards).values({
      id: cardId, firmId: s.firm.id, ...r.card, supplierId, sourceUrl: r.sourceUrl,
      primaryImageBlobUrl: photos.urls[0] ?? null, galleryImageBlobUrls: photos.urls.slice(1),
      aiExtractedAt: aiExtracted ? new Date() : null, aiNeedsCheckFields: aiExtracted ? checksToColumns(r.needsCheck) : {},
      createdBy: s.user.id,
    }).returning();
    await logCard(tx, s, card.id, "created", r.projectId, { photos: photos.urls.length });
    if (aiExtracted) {
      await logCard(tx, s, card.id, "ai_extracted", r.projectId, {
        source: str(form, "aiSource") === "screenshot" ? "screenshot" : "page",
        model: str(form, "aiModel").slice(0, 80) || null,
      });
    }
    if (r.projectId) {
      const linked = await linkCard(tx, s, card, r.projectId, linkRooms, r.quantity!);
      if (linked !== "linked") throw new LinkRefused(LINK_ERROR[linked]);
    }
    return { ok: true as const };
  }).catch((e) => {
    if (e instanceof LinkRefused) return { error: e.message };
    throw e;
  });
  if ("error" in outcome) return { error: outcome.error };

  revalidatePath("/app/library");
  const note = photos.failed ? "&photos=failed" : "";
  if (r.projectId) {
    revalidatePath(`/app/projects/${r.projectId}`);
    redirect(`/app/projects/${r.projectId}?ok=product${note}`);
  }
  redirect(`/app/library/${cardId}?ok=created${note}`);
}

class LinkRefused extends Error {}

/* ---------- edit, checks, archive ---------- */

async function loadCard(tx: Tx, id: string) {
  const [card] = await tx.select().from(schema.productCards).where(eq(schema.productCards.id, id)).limit(1);
  return card ?? null;
}

export async function updateCard(_: SaveState, form: FormData): Promise<SaveState> {
  const s = await requireSession();
  if (!(await can(s, "capture", "canEdit"))) return { error: "You don't have permission to edit products." };
  const cardId = str(form, "cardId");
  if (!UUID.safeParse(cardId).success) return { error: "This product no longer exists." };
  const r = readCardForm(form);
  if ("error" in r) return { error: r.error };

  const existing = await withTenantContext(s.firm.id, (tx) => loadCard(tx, cardId));
  if (!existing) return { error: "This product no longer exists." };
  let order: string[] = [];
  try { order = (JSON.parse(str(form, "imageOrder") || "[]") as unknown[]).map(String); } catch { /* none */ }
  const uploads = form.getAll("photo").filter((f): f is File => f instanceof File && f.size > 0).slice(0, 8);
  const current = [existing.primaryImageBlobUrl, ...existing.galleryImageBlobUrls].filter((u): u is string => !!u);
  // Photos already on the card are kept as they are; removed ones stay in Blob for frozen project snapshots.
  const photos = await storePhotos(s.firm.id, cardId, order, uploads, new Set(current));

  const result = await withTenantContext(s.firm.id, async (tx) => {
    const card = await loadCard(tx, cardId);
    if (!card) return { error: "This product no longer exists." };
    const [group] = await tx.select({ id: schema.selectionGroups.id }).from(schema.selectionGroups)
      .where(eq(schema.selectionGroups.id, r.card.selectionGroupId)).limit(1);
    if (!group) return { error: "Choose a group for the product." };
    const supplierId = await resolveSupplier(tx, s, r.supplier);
    if (supplierId === "invalid") return { error: "Choose a supplier from the list, or give the new supplier a name." };
    // Flags only ever clear here (spec 3.3.6): an edited or acknowledged field stops needing a check.
    const before = checksFromColumns(card.aiNeedsCheckFields);
    const after = Object.fromEntries(CHECK_FIELDS.filter((f) => before[f] && r.needsCheck[f]).map((f) => [f, true]));
    const next = { ...r.card, supplierId, sourceUrl: r.sourceUrl,
      primaryImageBlobUrl: photos.urls[0] ?? null, galleryImageBlobUrls: photos.urls.slice(1), aiNeedsCheckFields: checksToColumns(after) };
    const changed = Object.entries(next).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify((card as Record<string, unknown>)[k])).map(([k]) => k);
    await tx.update(schema.productCards).set({ ...next, updatedAt: new Date() }).where(eq(schema.productCards.id, cardId));
    if (changed.length) await logCard(tx, s, cardId, "updated", null, { fields: changed, ...(changed.includes("tradePrice") ? tradeChange(card.tradePrice, next.tradePrice ?? null) : {}) });
    // A card edited from inside a project (founder, 24 Dec 2026): that project's own lines of it follow, so the list
    // shows what the card says. Other projects keep the copy they were given.
    if (r.from) {
      const L = schema.projectLinks;
      await tx.update(L).set({
        snapshotTitle: next.title, snapshotSkuCode: next.skuCode, snapshotBrand: next.brand, snapshotDescription: next.description,
        snapshotDimensionsText: next.dimensionsText, snapshotMaterialsText: next.materialsText, snapshotFinishSpecText: next.finishSpecText,
        snapshotImageBlobUrl: next.primaryImageBlobUrl, snapshotSupplierId: supplierId, currency: next.currency,
        snapshotPublicPrice: next.publicPrice, snapshotTradePrice: next.tradePrice, snapshotClientPrice: next.clientPrice,
        pricingFormulaType: next.pricingFormulaType, pricingFormulaValue: next.pricingFormulaValue, isCustomPrice: next.isCustomPrice,
        updatedAt: new Date(),
      }).where(and(eq(L.productCardId, cardId), eq(L.projectId, r.from), inArray(L.linkStatus, ["dump", "active"])));
      // An approved line keeps its prices and details, but its name and photo follow (founder, 24 Dec 2026): one product, one name.
      await tx.update(L).set({ snapshotTitle: next.title, snapshotImageBlobUrl: next.primaryImageBlobUrl, updatedAt: new Date() })
        .where(and(eq(L.productCardId, cardId), eq(L.projectId, r.from), eq(L.linkStatus, "approved")));
    }
    return { ok: true as const };
  });
  if ("error" in result) return { error: result.error };
  revalidatePath("/app/library");
  if (r.from) revalidatePath(`/app/projects/${r.from}`, "layout");
  redirect(`/app/library/${cardId}?ok=updated${photos.failed ? "&photos=failed" : ""}${r.from ? `&from=${r.from}${r.at ? `&at=${r.at}` : ""}` : ""}`, RedirectType.replace);
}

async function cardAction(
  form: FormData, action: "canEdit" | "canDelete" | "canCreate",
  fn: (tx: Tx, s: Session, card: NonNullable<Awaited<ReturnType<typeof loadCard>>>) => Promise<string>,
  elsewhere?: (q: string) => string | null,
) {
  const s = await requireSession();
  const cardId = UUID.parse(str(form, "cardId"));
  if (!(await can(s, "capture", action))) redirect(`/app/library/${cardId}?error=permission`);
  const q = await withTenantContext(s.firm.id, async (tx) => {
    const card = await loadCard(tx, cardId);
    return card ? fn(tx, s, card) : "error=missing";
  });
  revalidatePath("/app/library");
  const dest = elsewhere?.(q);
  if (dest) {
    revalidatePath(dest.split("?")[0]);
    redirect(dest);
  }
  redirect(`/app/library/${cardId}?${q}`);
}

export async function acknowledgeChecks(form: FormData) {
  await cardAction(form, "canEdit", async (tx, s, card) => {
    await tx.update(schema.productCards).set({ aiNeedsCheckFields: {}, updatedAt: new Date() }).where(eq(schema.productCards.id, card.id));
    await logCard(tx, s, card.id, "updated", null, { checked: Object.keys(card.aiNeedsCheckFields) });
    return "ok=checked";
  });
}

export async function archiveCard(form: FormData) {
  await cardAction(form, "canDelete", async (tx, s, card) => {
    if (card.status === "archived") return "ok=archived";
    await tx.update(schema.productCards).set({ status: "archived", archivedAt: new Date(), archivedBy: s.user.id, updatedAt: new Date() })
      .where(eq(schema.productCards.id, card.id));
    await logCard(tx, s, card.id, "archived");
    return "ok=archived";
  });
}

export async function restoreCard(form: FormData) {
  await cardAction(form, "canDelete", async (tx, s, card) => {
    if (card.status === "active") return "ok=restored";
    await tx.update(schema.productCards).set({ status: "active", archivedAt: null, archivedBy: null, updatedAt: new Date() })
      .where(eq(schema.productCards.id, card.id));
    await logCard(tx, s, card.id, "restored");
    return "ok=restored";
  });
}

/* ---------- projects ---------- */

export async function linkToProject(form: FormData) {
  const s = await requireSession();
  const projectId = UUID.safeParse(str(form, "projectId"));
  const rooms = (await can(s, "zones", "canEdit")) ? form.getAll("zoneId").map(String).filter((v) => UUID.safeParse(v).success) : [];
  const quantity = str(form, "quantity").replace(",", ".") || "1";
  await cardAction(form, "canCreate", async (tx, s2, card) => {
    if (!projectId.success) return "error=project";
    if (!/^\d{1,5}(\.\d{1,2})?$/.test(quantity) || Number(quantity) <= 0) return "error=quantity";
    const outcome = await linkCard(tx, s2, card, projectId.data, rooms, quantity);
    return outcome === "linked" ? "ok=linked" : `error=${outcome}`;
  }, (q) => (q === "ok=linked" && projectId.success && str(form, "returnTo") === "project" ? `/app/projects/${projectId.data}?ok=product` : null));
}

export async function unlinkFromProject(form: FormData) {
  const linkId = UUID.safeParse(str(form, "linkId"));
  await cardAction(form, "canDelete", async (tx, s, card) => {
    if (!linkId.success) return "error=missing";
    const [link] = await tx.select({ id: schema.projectLinks.id, projectId: schema.projectLinks.projectId, status: schema.projects.status })
      .from(schema.projectLinks).innerJoin(schema.projects, eq(schema.projects.id, schema.projectLinks.projectId))
      .where(and(eq(schema.projectLinks.id, linkId.data), eq(schema.projectLinks.productCardId, card.id))).limit(1);
    if (!link) return "error=missing";
    if (link.status === "completed") return "error=archived_project";
    // Items already presented, quoted or on a BOQ stay put; only plain board items can be removed.
    const removed = await tx.transaction((sp) => sp.delete(schema.projectLinks)
      .where(and(eq(schema.projectLinks.id, link.id), inArray(schema.projectLinks.linkStatus, ["dump", "active"])))
      .returning({ id: schema.projectLinks.id })).catch(() => []);
    if (!removed.length) return "error=in_use";
    await logCard(tx, s, card.id, "updated", link.projectId, { removedFromProject: true });
    return "ok=unlinked";
  });
}
