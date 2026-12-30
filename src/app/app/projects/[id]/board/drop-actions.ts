"use server";
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { uuidv7 } from "uuidv7";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { getPermissions } from "@/lib/access";
import { linkCard, logCard } from "@/lib/cards";
import { storeImage } from "@/lib/storage";
import { fetchImage, fetchPage, CaptureFetchError, IMAGE_TYPES } from "@/lib/capture/fetch";
import { parsePage } from "@/lib/capture/parse";
import { extractFromPage } from "@/lib/capture/extract";
import { captureContext, hostOf, isHttpUrl, suggestSupplier, toDraft } from "@/lib/capture/draft";
import { checksToColumns } from "@/lib/capture/fields";
import { mockAiOn } from "@/lib/ai-models";
import { PICTURES_PER_REQUEST, UNNAMED, namePictures, titleFromFileName, titleFromLink } from "@/lib/capture/pictures";
import { aiTurn, inMinutes } from "@/lib/ai-limits";
import { LIVE_LINK } from "@/lib/project-archive";
import type { Item, Placement } from "@/lib/board-geometry";

/**
 * A project starts on its board: photos, links and library products are dropped straight onto it and become
 * products of the project at once, with no form in between. Dropped inside an area they belong to that area;
 * anywhere else they wait in "Not in an area yet". The card filler reads what it can and marks what to check.
 */

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];
type Session = Awaited<ReturnType<typeof requireSession>>;
type Card = typeof schema.productCards.$inferSelect;

export type DropResult =
  | { ok: true; item: Item; placement: Placement | null; note?: string }
  | { ok: false; error: string };

const ID = z.string().uuid();
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const UNSORTED = { name: "Unsorted", slug: "unsorted" };

const MSG = {
  permission: "You don't have permission to add products. Ask your studio admin.",
  project: "This project can't take new products. It may be completed or no longer exist.",
  invalid: "That couldn't be read. Try again.",
  failed: "That couldn't be added. Try again.",
} as const;

class Refused extends Error {}

/** The group a product waits in until someone, or the card filler, says what it is. Made the first time it is needed. */
async function unsortedGroup(tx: Tx, firmId: string) {
  const G = schema.selectionGroups;
  await tx.insert(G).values({ firmId, name: UNSORTED.name, slug: UNSORTED.slug, isSystemDefault: true, sortOrder: 999 }).onConflictDoNothing();
  const [g] = await tx.select({ id: G.id, name: G.name }).from(G).where(eq(G.slug, UNSORTED.slug)).limit(1);
  return g;
}

/** Adds the card to the project, in the area when one was given and the person may arrange areas, and returns it as a board item. */
async function onto(tx: Tx, s: Session, card: Card, projectId: string, zoneId: string | null, extra: { supplierName: string | null; groupName: string | null }): Promise<{ item: Item; placement: Placement | null }> {
  const outcome = await linkCard(tx, s, card, projectId, zoneId ? [zoneId] : [], "1");
  if (outcome !== "linked") throw new Refused(outcome === "card_archived" ? "That product is in the Library Archive. Restore it to the library first." : MSG.project);
  const L = schema.projectLinks;
  const [link] = await tx.select({ id: L.id }).from(L).where(and(eq(L.projectId, projectId), eq(L.productCardId, card.id))).orderBy(desc(L.linkedAt), desc(L.id)).limit(1);
  const Z = schema.projectLinkZones;
  const [pl] = await tx.select({ id: Z.id, zoneId: Z.zoneId }).from(Z).where(eq(Z.projectLinkId, link.id)).limit(1);
  return {
    item: {
      linkId: link.id, cardId: card.id, title: card.title, brand: card.brand, imageUrl: card.primaryImageBlobUrl, quantity: "1",
      currency: card.currency, clientPrice: card.clientPrice, publicPrice: card.publicPrice, supplierName: extra.supplierName, groupName: extra.groupName, sourceUrl: card.sourceUrl,
    },
    placement: pl ? { id: pl.id, linkId: link.id, zoneId: pl.zoneId, x: null, y: null } : null,
  };
}

type Gate = { error: string } | { error?: undefined; s: Session; projectId: string; zoneId: string | null };
async function gate(projectId: unknown, zoneId: unknown): Promise<Gate> {
  const s = await requireSession();
  const perms = await getPermissions(s);
  const pid = ID.safeParse(projectId);
  if (!perms.capture.canCreate) return { error: MSG.permission };
  if (!pid.success) return { error: MSG.invalid };
  const zid = ID.safeParse(zoneId);
  return { s, projectId: pid.data, zoneId: zid.success && perms.zones.canEdit ? zid.data : null };
}

async function settle(run: () => Promise<DropResult>): Promise<DropResult> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof Refused) return { ok: false, error: e.message };
    console.error("board: drop failed", e instanceof Error ? e.message : e);
    return { ok: false, error: MSG.failed };
  }
}

/* ---------- a photo ---------- */

/** One dropped picture becomes one product. The browser has already shrunk it. A folder's name can come along as the supplier. */
export async function dropPhoto(form: FormData): Promise<DropResult> {
  const g = await gate(form.get("projectId"), form.get("zoneId"));
  if (g.error !== undefined) return { ok: false, error: g.error };
  const { s, projectId, zoneId } = g;
  const file = form.get("photo");
  if (!(file instanceof File) || file.size === 0 || !PHOTO_TYPES.includes(file.type)) return { ok: false, error: "That file isn't a picture we can read. Use JPEG, PNG or WebP." };
  if (file.size > 3_500_000) return { ok: false, error: "That picture is too large." };
  const title = titleFromFileName(String(form.get("name") ?? ""));
  const supplierName = String(form.get("supplier") ?? "").replace(/\s+/g, " ").trim().slice(0, 120);

  return settle(async () => pictureCard(s, projectId, zoneId, {
    bytes: new Uint8Array(await file.arrayBuffer()), contentType: file.type, ext: IMAGE_TYPES[file.type] ?? "jpg", title, supplierName, sourceUrl: null,
  }));
}

/** Stores one picture and makes it a product of the project, waiting in the Unsorted group until it is named. */
async function pictureCard(s: Session, projectId: string, zoneId: string | null, pic: {
  bytes: Uint8Array; contentType: string; ext: string; title: string; supplierName: string; sourceUrl: string | null;
}): Promise<DropResult> {
  const cardId = uuidv7();
  const imageUrl = await storeImage(`firms/${s.firm.id}/cards/${cardId}/${uuidv7()}.${pic.ext}`, pic.bytes, pic.contentType);
  return withTenantContext(s.firm.id, async (tx) => {
    const group = await unsortedGroup(tx, s.firm.id);
    let supplier: { id: string; name: string } | null = null;
    if (pic.supplierName) {
      const S = schema.suppliers;
      [supplier] = await tx.select({ id: S.id, name: S.name }).from(S).where(and(isNull(S.deletedAt), sql`lower(${S.name}) = lower(${pic.supplierName})`)).limit(1);
      if (!supplier) [supplier] = await tx.insert(S).values({ firmId: s.firm.id, name: pic.supplierName, createdBy: s.user.id }).returning({ id: S.id, name: S.name });
    }
    const [card] = await tx.insert(schema.productCards).values({
      id: cardId, firmId: s.firm.id, title: pic.title, selectionGroupId: group.id, currency: s.firm.defaultCurrency,
      primaryImageBlobUrl: imageUrl, supplierId: supplier?.id ?? null, sourceUrl: pic.sourceUrl, createdBy: s.user.id,
    }).returning();
    await logCard(tx, s, card.id, "created", projectId, { photos: 1, dropped: "photo" });
    return { ok: true as const, ...(await onto(tx, s, card, projectId, zoneId, { supplierName: supplier?.name ?? null, groupName: group.name })) };
  });
}

/* ---------- a typed name ---------- */

/** A new row typed into the list: a product with a name and nothing else yet, in the Unsorted group until it is sorted. */
export async function addNamed(input: { projectId: string; name: string; zoneId?: string | null }): Promise<DropResult> {
  const g = await gate(input.projectId, input.zoneId ?? null);
  if (g.error !== undefined) return { ok: false, error: g.error };
  const { s, projectId } = g;
  const title = String(input.name ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (!title) return { ok: false, error: "Type a name for the product." };
  return settle(() => withTenantContext(s.firm.id, async (tx) => {
    const group = await unsortedGroup(tx, s.firm.id);
    const [card] = await tx.insert(schema.productCards).values({
      id: uuidv7(), firmId: s.firm.id, title, selectionGroupId: group.id, currency: s.firm.defaultCurrency, createdBy: s.user.id,
    }).returning();
    await logCard(tx, s, card.id, "created", projectId, { photos: 0, dropped: "name" });
    return { ok: true as const, ...(await onto(tx, s, card, projectId, g.zoneId, { supplierName: null, groupName: group.name })) };
  }));
}

/* ---------- a link ---------- */

/** A dropped or pasted link. A page the studio already has is reused; a new one is read and becomes a card to check. */
export async function dropLink(input: { projectId: string; zoneId: string | null; url: string }): Promise<DropResult> {
  const g = await gate(input.projectId, input.zoneId);
  if (g.error !== undefined) return { ok: false, error: g.error };
  const { s, projectId, zoneId } = g;
  const url = String(input.url ?? "").trim();
  if (!isHttpUrl(url) || url.length > 2000) return { ok: false, error: "That doesn't look like a web address." };

  return settle(async () => {
    const reuse = (candidates: string[]) => withTenantContext(s.firm.id, async (tx): Promise<DropResult | null> => {
      const C = schema.productCards;
      const [card] = await tx.select().from(C).where(and(inArray(C.sourceUrl, candidates), eq(C.status, "active"))).orderBy(desc(C.createdAt)).limit(1);
      if (!card) return null;
      return fromCard(tx, s, card, projectId, zoneId);
    });
    const known = await reuse([url]);
    if (known) return known;

    let page;
    try {
      const { html, finalUrl } = await fetchPage(url);
      page = parsePage(html, finalUrl);
    } catch (e) {
      if (e instanceof CaptureFetchError && e.reason === "blocked") return { ok: false, error: "That address can't be opened from here." };
      if (e instanceof CaptureFetchError && e.reason === "not_a_page") {
        // The link is a picture itself, as when an image is dragged out of a web page.
        const img = await fetchImage(url).catch(() => null);
        if (img) {
          const name = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
          return pictureCard(s, projectId, zoneId, { bytes: img.bytes, contentType: img.contentType, ext: img.ext, title: titleFromFileName(name), supplierName: "", sourceUrl: null });
        }
      }
      if (e instanceof CaptureFetchError && e.reason === "not_found") return { ok: false, error: "The shop says this page doesn't exist any more. Check the link." };
      // The shop turned our reader away. The link still goes in, with the name its address gives.
      console.error("board: page fetch failed", hostOf(url), e instanceof CaptureFetchError ? e.reason : "", e instanceof Error ? e.message : e);
      return linkOnly(s, projectId, zoneId, url);
    }
    if (page.url !== url) {
      const again = await reuse([page.url]);
      if (again) return again;
    }

    const ctx = await captureContext(s);
    const candidates = page.images.map((i) => i.url);
    let draft: ReturnType<typeof toDraft> | null = null;
    let note: string | undefined;
    const readable = page.jsonLd.length > 0 || page.text.length >= 300;
    const wait = readable ? await aiTurn(s.firm.id, s.user.id, "capture_link") : null;
    if (readable && wait == null) {
      try {
        draft = toDraft(s, ctx, await extractFromPage(page, ctx.groups.map((x) => x.slug) as [string, ...string[]]), page.url, candidates, page.meta["og:site_name"] ?? null);
      } catch (e) {
        console.error("board: link extraction failed", hostOf(url), e instanceof Error ? e.message : e);
      }
    }
    if (!draft) note = wait != null ? `Added with its name and photo only. The card filler can read details again ${inMinutes(wait)}.` : "Added with its name and photo only. Open it to fill in the rest.";

    const cardId = uuidv7();
    const wanted = (draft ? draft.selectedImages : candidates.slice(0, 1)).slice(0, 4);
    const stored = await Promise.allSettled(wanted.map(async (src) => {
      const img = await fetchImage(src);
      return storeImage(`firms/${s.firm.id}/cards/${cardId}/${uuidv7()}.${img.ext}`, img.bytes, img.contentType);
    }));
    const photos = [...new Set(stored.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])))];

    return withTenantContext(s.firm.id, async (tx) => {
      const unsorted = draft ? null : await unsortedGroup(tx, s.firm.id);
      const supplier = draft?.supplier?.id ? draft.supplier : suggestSupplier(ctx, page.url, null);
      const supplierId = supplier?.id ?? null;
      const plainTitle = (page.meta["og:title"] || page.title || hostOf(page.url) || UNNAMED).replace(/\s+/g, " ").trim().slice(0, 200);
      const text = (v: string | undefined) => (v && v.trim() ? v.trim() : null);
      const [card] = await tx.insert(schema.productCards).values({
        id: cardId, firmId: s.firm.id, sourceUrl: page.url.slice(0, 2000), supplierId,
        title: draft?.title || plainTitle, brand: text(draft?.brand), skuCode: text(draft?.skuCode), description: text(draft?.description),
        dimensionsText: text(draft?.dimensionsText), materialsText: text(draft?.materialsText), finishSpecText: text(draft?.finishSpecText),
        selectionGroupId: draft?.selectionGroupId ?? unsorted!.id, currency: draft?.currency ?? s.firm.defaultCurrency,
        publicPrice: text(draft?.publicPrice),
        styleTags: draft ? draft.styleTags.split(",").map((t) => t.trim()).filter(Boolean) : [],
        primaryImageBlobUrl: photos[0] ?? null, galleryImageBlobUrls: photos.slice(1),
        aiExtractedAt: draft ? new Date() : null,
        // Nobody has looked at a dropped card yet, so the name always asks for a glance.
        aiNeedsCheckFields: draft ? checksToColumns(draft.needsCheck) : { title: true },
        createdBy: s.user.id,
      }).returning();
      await logCard(tx, s, card.id, "created", projectId, { photos: photos.length, dropped: "link" });
      if (draft) await logCard(tx, s, card.id, "ai_extracted", projectId, { source: "page", model: draft.aiModel || null });
      const G = schema.selectionGroups;
      const [group] = await tx.select({ name: G.name }).from(G).where(eq(G.id, card.selectionGroupId)).limit(1);
      const placed = await onto(tx, s, card, projectId, zoneId, { supplierName: supplierId ? supplier!.name : null, groupName: group?.name ?? null });
      return { ok: true as const, ...placed, note };
    });
  });
}

/** A link whose shop wouldn't let us read the page: a product with the name its address gives and the link, to be filled in by hand. */
async function linkOnly(s: Session, projectId: string, zoneId: string | null, url: string): Promise<DropResult> {
  const ctx = await captureContext(s);
  const host = hostOf(url);
  const named = titleFromLink(url);
  return withTenantContext(s.firm.id, async (tx) => {
    const group = await unsortedGroup(tx, s.firm.id);
    const supplier = suggestSupplier(ctx, url, null);
    const supplierId = supplier?.id ?? null;
    const [card] = await tx.insert(schema.productCards).values({
      id: uuidv7(), firmId: s.firm.id, sourceUrl: url.slice(0, 2000), supplierId, title: named ?? host ?? UNNAMED,
      selectionGroupId: group.id, currency: s.firm.defaultCurrency, aiNeedsCheckFields: { title: true }, createdBy: s.user.id,
    }).returning();
    await logCard(tx, s, card.id, "created", projectId, { photos: 0, dropped: "link", unread: true });
    const placed = await onto(tx, s, card, projectId, zoneId, { supplierName: supplierId ? supplier!.name : null, groupName: group.name });
    return { ok: true as const, ...placed, note: `${host ?? "This shop"} turns automatic readers away, so this came in with its ${named ? "name and link" : "link"} only. Open it to add a photo and the rest.` };
  });
}

/* ---------- a product the studio already has ---------- */

async function fromCard(tx: Tx, s: Session, card: Card, projectId: string, zoneId: string | null): Promise<DropResult> {
  const L = schema.projectLinks;
  const [live] = await tx.select({ id: L.id }).from(L)
    .where(and(eq(L.projectId, projectId), eq(L.productCardId, card.id), inArray(L.linkStatus, [...LIVE_LINK]))).limit(1);
  if (live) return { ok: false, error: `${card.title} is already on this project.` };
  const [extra] = await tx.select({ supplierName: schema.suppliers.name, groupName: schema.selectionGroups.name }).from(schema.productCards)
    .leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.productCards.supplierId))
    .leftJoin(schema.selectionGroups, eq(schema.selectionGroups.id, schema.productCards.selectionGroupId))
    .where(eq(schema.productCards.id, card.id)).limit(1);
  const placed = await onto(tx, s, card, projectId, zoneId, { supplierName: extra?.supplierName ?? null, groupName: extra?.groupName ?? null });
  return { ok: true, ...placed, note: "Already in your library, so the same product was used." };
}

/** A product dragged in from the studio's library: the project points to the same card, never a copy. */
export async function dropFromLibrary(input: { projectId: string; zoneId: string | null; cardId: string }): Promise<DropResult> {
  const g = await gate(input.projectId, input.zoneId);
  if (g.error !== undefined) return { ok: false, error: g.error };
  const { s, projectId, zoneId } = g;
  if (!ID.safeParse(input.cardId).success) return { ok: false, error: MSG.invalid };
  return settle(() => withTenantContext(s.firm.id, async (tx) => {
    const [card] = await tx.select().from(schema.productCards).where(eq(schema.productCards.id, input.cardId)).limit(1);
    if (!card) throw new Refused("That product is no longer in the library.");
    const r = await fromCard(tx, s, card, projectId, zoneId);
    return r.ok ? { ...r, note: undefined } : r;
  }));
}

/**
 * Copy and paste of a tile (founder, 24 Dec 2026): a second line of the same product in the same area, with the same
 * number of pieces. The library card is shared, never copied.
 */
export async function copyTile(input: { projectId: string; linkId: string; zoneId: string }): Promise<DropResult> {
  const g = await gate(input.projectId, input.zoneId);
  if (g.error !== undefined) return { ok: false, error: g.error };
  const { s, projectId, zoneId } = g;
  if (!ID.safeParse(input.linkId).success || !zoneId) return { ok: false, error: MSG.invalid };
  return settle(() => withTenantContext(s.firm.id, async (tx) => {
    const L = schema.projectLinks;
    const [from] = await tx.select({ cardId: L.productCardId, quantity: L.quantity, size: L.boardSize }).from(L)
      .where(and(eq(L.id, input.linkId), eq(L.projectId, projectId), inArray(L.linkStatus, [...LIVE_LINK]))).limit(1);
    if (!from) throw new Refused("That product is no longer on this project.");
    const [card] = await tx.select().from(schema.productCards).where(eq(schema.productCards.id, from.cardId)).limit(1);
    if (!card) throw new Refused("That product is no longer in the library.");
    const [extra] = await tx.select({ supplierName: schema.suppliers.name, groupName: schema.selectionGroups.name }).from(schema.productCards)
      .leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.productCards.supplierId))
      .leftJoin(schema.selectionGroups, eq(schema.selectionGroups.id, schema.productCards.selectionGroupId))
      .where(eq(schema.productCards.id, card.id)).limit(1);
    const placed = await onto(tx, s, card, projectId, zoneId, { supplierName: extra?.supplierName ?? null, groupName: extra?.groupName ?? null });
    if (!placed.placement) throw new Refused("That area is no longer on this project.");
    if (Number(from.quantity) !== 1 || from.size !== 1) await tx.update(L).set({ quantity: from.quantity, boardSize: from.size }).where(eq(L.id, placed.item.linkId));
    return { ok: true, item: { ...placed.item, quantity: from.quantity, size: from.size }, placement: placed.placement };
  }));
}

export type LibraryPick = { cardId: string; title: string; brand: string | null; imageUrl: string | null; groupName: string | null; onProject: boolean };

/** The library side panel on the board: the studio's products, newest first, narrowed by a few typed words. */
export async function searchLibrary(input: { projectId: string; q: string }): Promise<LibraryPick[]> {
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.capture.canView || !ID.safeParse(input.projectId).success) return [];
  const words = String(input.q ?? "").trim().slice(0, 80).split(/\s+/).filter(Boolean).slice(0, 5);
  return withTenantContext(s.firm.id, async (tx) => {
    const C = schema.productCards;
    const match = words.map((w) => {
      const like = `%${w.replace(/[%_\\]/g, "\\$&")}%`;
      return or(ilike(C.title, like), ilike(C.brand, like), ilike(C.skuCode, like), ilike(schema.selectionGroups.name, like), ilike(schema.suppliers.name, like));
    });
    const rows = await tx.select({ cardId: C.id, title: C.title, brand: C.brand, imageUrl: C.primaryImageBlobUrl, groupName: schema.selectionGroups.name })
      .from(C).leftJoin(schema.selectionGroups, eq(schema.selectionGroups.id, C.selectionGroupId)).leftJoin(schema.suppliers, eq(schema.suppliers.id, C.supplierId))
      .where(and(eq(C.status, "active"), ...match)).orderBy(desc(C.updatedAt), asc(C.id)).limit(60);
    if (!rows.length) return [];
    const L = schema.projectLinks;
    const here = await tx.select({ cardId: L.productCardId }).from(L)
      .where(and(eq(L.projectId, input.projectId), inArray(L.linkStatus, [...LIVE_LINK]), inArray(L.productCardId, rows.map((r) => r.cardId))));
    const on = new Set(here.map((h) => h.cardId));
    return rows.map((r) => ({ ...r, onProject: on.has(r.cardId) }));
  });
}

/* ---------- naming and sorting dropped pictures ---------- */

/** `pauseMs`: how long to wait before the next request, so a big pile stays inside the AI plan's requests per minute. `retry`: worth trying again shortly. */
export type NamedResult =
  | { ok: true; named: { cardId: string; title: string; groupName: string | null }[]; pauseMs: number }
  | { ok: false; error: string; retry?: boolean };
const NAMING_PAUSE_MS = 12_500;

/**
 * Looks at up to eight just-dropped pictures in one AI reading. A picture whose file name said nothing gets a plain
 * name; every picture gets a group. Both are marked to check, and anything a person has already changed is left alone.
 */
export async function nameDropped(form: FormData): Promise<NamedResult> {
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.capture.canCreate) return { ok: false, error: MSG.permission };
  const ids = form.getAll("cardId").map(String).filter((v) => ID.safeParse(v).success).slice(0, PICTURES_PER_REQUEST);
  const thumbs = form.getAll("thumb").filter((f): f is File => f instanceof File && f.size > 0 && f.size < 400_000 && PHOTO_TYPES.includes(f.type)).slice(0, PICTURES_PER_REQUEST);
  if (!ids.length || ids.length !== thumbs.length) return { ok: false, error: MSG.invalid };

  const ctx = await withTenantContext(s.firm.id, async (tx) => ({
    groups: await tx.select({ id: schema.selectionGroups.id, slug: schema.selectionGroups.slug, name: schema.selectionGroups.name }).from(schema.selectionGroups)
      .orderBy(asc(schema.selectionGroups.sortOrder), asc(schema.selectionGroups.name)),
    cards: await tx.select({ id: schema.productCards.id, title: schema.productCards.title, groupId: schema.productCards.selectionGroupId, createdBy: schema.productCards.createdBy })
      .from(schema.productCards).where(inArray(schema.productCards.id, ids)),
  }));
  const unsorted = ctx.groups.find((x) => x.slug === UNSORTED.slug);
  if (!unsorted || ctx.groups.length < 2) return { ok: true, named: [], pauseMs: 0 };
  const wait = await aiTurn(s.firm.id, s.user.id, "capture_pictures");
  if (wait != null) return { ok: false, error: `The pictures are in. Naming and sorting them can continue ${inMinutes(wait)}.` };

  let result;
  try {
    const images = await Promise.all(thumbs.map(async (f) => ({ data: new Uint8Array(await f.arrayBuffer()), mediaType: f.type })));
    result = await namePictures(images, ctx.groups.map((x) => x.slug) as [string, ...string[]]);
  } catch (e) {
    console.error("board: naming pictures failed", e instanceof Error ? e.message : e);
    return { ok: false, retry: true, error: "The pictures are in, but some couldn't be named just now. Open the board again later and the naming continues, or name them yourself." };
  }

  const named = await withTenantContext(s.firm.id, async (tx) => {
    const out: { cardId: string; title: string; groupName: string | null }[] = [];
    for (let i = 0; i < ids.length; i++) {
      const card = ctx.cards.find((c) => c.id === ids[i]);
      const got = result.named[i];
      if (!card || !got) continue;
      const group = ctx.groups.find((x) => x.slug === got.groupSlug);
      const rename = card.title === UNNAMED && got.title ? got.title : null;
      const regroup = card.groupId === unsorted.id && group && group.id !== unsorted.id ? group : null;
      if (!rename && !regroup) continue;
      const flags: Record<string, boolean> = { ...(rename ? { title: true } : {}), ...(regroup ? { selection_group_id: true } : {}) };
      await tx.update(schema.productCards).set({
        ...(rename ? { title: rename } : {}), ...(regroup ? { selectionGroupId: regroup.id } : {}),
        aiExtractedAt: new Date(), aiNeedsCheckFields: sql`${schema.productCards.aiNeedsCheckFields} || ${JSON.stringify(flags)}::jsonb`, updatedAt: new Date(),
      }).where(eq(schema.productCards.id, card.id));
      // The project's own copy of the name follows, since nobody has worked with it yet.
      if (rename) {
        await tx.update(schema.projectLinks).set({ snapshotTitle: rename, updatedAt: new Date() })
          .where(and(eq(schema.projectLinks.productCardId, card.id), eq(schema.projectLinks.snapshotTitle, UNNAMED)));
      }
      await logCard(tx, s, card.id, "ai_extracted", null, { source: "picture", model: result.model.slice(0, 80) });
      out.push({ cardId: card.id, title: rename ?? card.title, groupName: regroup?.name ?? null });
    }
    return out;
  });
  return { ok: true, named, pauseMs: mockAiOn() ? 0 : NAMING_PAUSE_MS };
}
