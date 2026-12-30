import "server-only";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { schema, withTenantContext } from "@/db";
import { GAP, PAD, TILE_H, TILE_W, resolvePositions, sizesOf, type Placement, type Rect } from "../board-geometry";
import { checksToColumns } from "../capture/fields";
import { fetchImage } from "../capture/fetch";
import { logCard } from "../cards";
import { clientPrice } from "../money";
import { LIVE_LINK } from "../project-archive";
import type { requireSession } from "../session";
import { storeImage } from "../storage";
import type { CandidateDraft } from "./types";

/**
 * Spec 4.4 step 5 and 3.4.5: Accept turns one proposal into an independent product card (is_ai_alternative,
 * alternative_of_card_id = the original) and a project link in the same project and areas, placed beside the
 * original on the board. Both can then go to the client, who may approve either, both or neither.
 */

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];
type Session = Awaited<ReturnType<typeof requireSession>>;

export type AcceptRefusal = "archived" | "missing" | "decided" | "card_archived";
export class AcceptRefused extends Error {
  constructor(readonly code: AcceptRefusal) { super(code); }
}

/**
 * Copies a web proposal's photos into Blob before anything is saved, so a presentation never depends on a
 * shop's own image links (spec 4.2 step 4). A photo that can't be copied is skipped and counted.
 */
export async function copyPhotos(firmId: string, cardId: string, draft: CandidateDraft) {
  if (draft.origin === "library") return { urls: [] as string[], failed: 0 };
  const jobs = draft.images.slice(0, 4).map(async (url) => {
    const img = await fetchImage(url);
    return storeImage(`firms/${firmId}/cards/${cardId}/${uuidv7()}.${img.ext}`, img.bytes, img.contentType);
  });
  const results = await Promise.allSettled(jobs);
  results.forEach((r) => { if (r.status === "rejected") console.error("alternatives: photo copy failed", r.reason instanceof Error ? r.reason.message : r.reason); });
  const urls = results.map((r) => (r.status === "fulfilled" ? r.value : null)).filter((u): u is string => !!u);
  return { urls: [...new Set(urls)], failed: results.filter((r) => r.status === "rejected").length };
}

const overlaps = (a: { x: number; y: number }, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + TILE_W && a.y < b.y + b.h && b.y < a.y + TILE_H;

/**
 * Where the alternative goes inside one area's frame: right of the original if that is free and inside the
 * frame, else below it, else left of it, else further down. Only free spots are used, so no product on the
 * board moves. Null leaves it to the board's own tidy placement.
 */
async function besideSpot(tx: Tx, zoneId: string, originalLinkId: string): Promise<{ x: number; y: number } | null> {
  const [frame] = await tx.select({ w: schema.zones.canvasWidth }).from(schema.zones).where(eq(schema.zones.id, zoneId)).limit(1);
  if (!frame) return null;
  const rows = await tx.select({
    id: schema.projectLinkZones.id, linkId: schema.projectLinkZones.projectLinkId, zoneId: schema.projectLinkZones.zoneId,
    x: schema.projectLinkZones.canvasX, y: schema.projectLinkZones.canvasY, status: schema.projectLinks.linkStatus, size: schema.projectLinks.boardSize,
  }).from(schema.projectLinkZones).innerJoin(schema.projectLinks, eq(schema.projectLinks.id, schema.projectLinkZones.projectLinkId))
    .where(eq(schema.projectLinkZones.zoneId, zoneId)).orderBy(asc(schema.projectLinkZones.id));
  // The same placements the board draws: only products still in play.
  const live: Placement[] = rows.filter((r) => (LIVE_LINK as readonly string[]).includes(r.status))
    .map(({ id, linkId, zoneId: z, x, y }) => ({ id, linkId, zoneId: z, x, y }));
  const pos = resolvePositions(frame.w, live, sizesOf(rows));
  const mine = rows.find((r) => r.linkId === originalLinkId);
  const at = mine ? pos.get(mine.id) ?? (mine.x != null && mine.y != null ? { x: mine.x, y: mine.y } : null) : null;
  if (!at) return null;
  const taken = [...pos.values()];
  const free = (p: { x: number; y: number }) => p.x >= 8 && !taken.some((t) => overlaps(p, t));
  const step = { x: TILE_W + GAP, y: TILE_H + GAP };
  const spots = [
    ...(at.x + step.x + TILE_W + PAD <= frame.w ? [{ x: at.x + step.x, y: at.y }] : []),
    { x: at.x, y: at.y + step.y },
    { x: at.x - step.x, y: at.y },
    ...[2, 3, 4, 5, 6].map((k) => ({ x: at.x, y: at.y + k * step.y })),
  ];
  const spot = spots.find(free);
  return spot ? { x: Math.round(spot.x), y: Math.round(spot.y) } : null;
}

/**
 * Turns a pending proposal into a card and a link. Runs inside the tenant transaction; the page was read and the
 * photos copied before it. `read` is the proposal as the AI read its page on Accept (readProposal): it replaces
 * what the search found, in the card and in the tray.
 */
export async function acceptCandidate(tx: Tx, s: Session, a: {
  projectId: string; trayId: string; candidateId: string; cardId: string; photos: string[];
  read?: { draft: CandidateDraft; read: boolean };
}): Promise<{ cardId: string; linkId: string }> {
  const T = schema.aiAlternativeTrays, K = schema.aiAlternativeCandidates;
  const [row] = await tx.select({ candidate: K, tray: T }).from(K).innerJoin(T, eq(T.id, K.trayId))
    .where(and(eq(K.id, a.candidateId), eq(K.trayId, a.trayId), eq(T.projectId, a.projectId))).for("update", { of: K }).limit(1);
  if (!row) throw new AcceptRefused("missing");
  if (row.candidate.decision !== "pending") throw new AcceptRefused("decided");
  const [project] = await tx.select({ status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.id, a.projectId)).limit(1);
  if (!project) throw new AcceptRefused("missing");
  if (project.status === "completed") throw new AcceptRefused("archived");
  const [original] = await tx.select().from(schema.projectLinks)
    .where(and(eq(schema.projectLinks.id, row.tray.sourceProjectLinkId), eq(schema.projectLinks.projectId, a.projectId))).limit(1);
  const [originalCard] = await tx.select().from(schema.productCards).where(eq(schema.productCards.id, row.tray.sourceCardId)).limit(1);
  if (!original || !originalCard) throw new AcceptRefused("missing");
  const stored = row.candidate.candidatePayload as unknown as CandidateDraft;
  const draft = stored.origin !== "library" && a.read ? a.read.draft : stored;

  let values: Omit<typeof schema.productCards.$inferInsert, "firmId" | "createdBy">;
  if (draft.origin === "library") {
    // A match from the studio's own library is copied as it stands now, with a pointer to the card it came from.
    const [lib] = draft.libraryCardId
      ? await tx.select().from(schema.productCards).where(eq(schema.productCards.id, draft.libraryCardId)).limit(1)
      : [];
    if (!lib || lib.status !== "active") throw new AcceptRefused("card_archived");
    values = {
      selectionGroupId: lib.selectionGroupId, sourceCardId: lib.id, title: lib.title, skuCode: lib.skuCode, brand: lib.brand,
      description: lib.description, dimensionsText: lib.dimensionsText, materialsText: lib.materialsText, finishSpecText: lib.finishSpecText,
      styleTags: lib.styleTags, primaryImageBlobUrl: lib.primaryImageBlobUrl, galleryImageBlobUrls: lib.galleryImageBlobUrls,
      sourceUrl: lib.sourceUrl, supplierId: lib.supplierId, currency: lib.currency, publicPrice: lib.publicPrice, tradePrice: lib.tradePrice,
      clientPrice: lib.clientPrice, pricingFormulaType: lib.pricingFormulaType, pricingFormulaValue: lib.pricingFormulaValue,
      isCustomPrice: lib.isCustomPrice, aiExtractedAt: lib.aiExtractedAt, aiNeedsCheckFields: lib.aiNeedsCheckFields,
      designerComments: lib.designerComments,
    };
  } else {
    // A page from the web: the card is what the page said, with every doubtful field marked for a check.
    const [supplier] = row.candidate.matchedSupplierId
      ? await tx.select({ id: schema.suppliers.id }).from(schema.suppliers)
        .where(and(eq(schema.suppliers.id, row.candidate.matchedSupplierId), isNull(schema.suppliers.deletedAt))).limit(1)
      : [];
    const formula = original.pricingFormulaType === "custom" ? "trade_plus_pct" : original.pricingFormulaType;
    const formulaValue = original.pricingFormulaType === "custom" ? null : original.pricingFormulaValue;
    const currency = draft.currency ?? original.currency;
    values = {
      selectionGroupId: originalCard.selectionGroupId, title: draft.title.slice(0, 200), skuCode: draft.skuCode, brand: draft.brand,
      description: draft.description, dimensionsText: draft.dimensionsText, materialsText: draft.materialsText,
      finishSpecText: draft.finishSpecText, styleTags: draft.styleTags.length ? draft.styleTags : originalCard.styleTags,
      primaryImageBlobUrl: a.photos[0] ?? null, galleryImageBlobUrls: a.photos.slice(1), sourceUrl: draft.sourceUrl,
      supplierId: supplier?.id ?? null, currency, publicPrice: draft.publicPrice, tradePrice: null,
      pricingFormulaType: formula, pricingFormulaValue: formulaValue,
      clientPrice: clientPrice(formula, formulaValue, null, draft.publicPrice, null), isCustomPrice: false,
      aiExtractedAt: new Date(), aiNeedsCheckFields: checksToColumns(draft.needsHumanCheck),
    };
  }

  const [card] = await tx.insert(schema.productCards).values({
    ...values, id: a.cardId, firmId: s.firm.id, isAiAlternative: true, alternativeOfCardId: originalCard.id, createdBy: s.user.id,
  }).returning();
  const story = { alternativeOf: originalCard.id, alternativeOfTitle: original.snapshotTitle, origin: draft.origin, reason: draft.rationale };
  await logCard(tx, s, card.id, "created", a.projectId, { ...story, photos: [card.primaryImageBlobUrl, ...card.galleryImageBlobUrls].filter(Boolean).length });
  if (draft.origin !== "library") {
    await logCard(tx, s, card.id, "ai_extracted", a.projectId, { source: "alternatives", model: draft.aiModel, read: a.read?.read ?? false });
  }

  // Same project, same areas, beside the original (spec 4.4 step 5).
  const areas = await tx.select({ zoneId: schema.projectLinkZones.zoneId }).from(schema.projectLinkZones)
    .innerJoin(schema.zones, eq(schema.zones.id, schema.projectLinkZones.zoneId))
    .where(and(eq(schema.projectLinkZones.projectLinkId, original.id), eq(schema.zones.projectId, a.projectId)))
    .orderBy(asc(schema.zones.sortOrder));
  const spots = await Promise.all(areas.map((z) => besideSpot(tx, z.zoneId, original.id)));
  const [link] = await tx.insert(schema.projectLinks).values({
    firmId: s.firm.id, projectId: a.projectId, productCardId: card.id, quantity: original.quantity, whoOrders: original.whoOrders,
    linkedBy: s.user.id, linkStatus: areas.length ? "active" : "dump",
    snapshotTitle: card.title, snapshotSkuCode: card.skuCode, snapshotBrand: card.brand, snapshotDescription: card.description,
    snapshotDimensionsText: card.dimensionsText, snapshotMaterialsText: card.materialsText, snapshotFinishSpecText: card.finishSpecText,
    snapshotImageBlobUrl: card.primaryImageBlobUrl, snapshotSupplierId: card.supplierId, currency: card.currency,
    snapshotPublicPrice: card.publicPrice, snapshotTradePrice: card.tradePrice, snapshotClientPrice: card.clientPrice,
    pricingFormulaType: card.pricingFormulaType, pricingFormulaValue: card.pricingFormulaValue, isCustomPrice: card.isCustomPrice,
  }).returning({ id: schema.projectLinks.id });
  if (areas.length) {
    await tx.insert(schema.projectLinkZones).values(areas.map((z, i) => ({
      firmId: s.firm.id, projectId: a.projectId, projectLinkId: link.id, zoneId: z.zoneId, canvasX: spots[i]?.x ?? null, canvasY: spots[i]?.y ?? null,
    })));
  }
  await logCard(tx, s, card.id, "linked", a.projectId, { rooms: areas.length, quantity: original.quantity, alternativeOf: originalCard.id });
  await tx.update(schema.aiAlternativeCandidates).set({
    decision: "accepted", acceptedCardId: card.id, acceptedLinkId: link.id,
    ...(draft !== stored ? { candidatePayload: draft as unknown as Record<string, unknown> } : {}),
  }).where(eq(schema.aiAlternativeCandidates.id, a.candidateId));
  await tx.update(schema.projects).set({ updatedAt: new Date() }).where(eq(schema.projects.id, a.projectId));
  return { cardId: card.id, linkId: link.id };
}

/** The proposals of one tray that are still waiting, for the page and the tests. */
export async function pendingCount(tx: Tx, trayId: string) {
  const rows = await tx.select({ id: schema.aiAlternativeCandidates.id }).from(schema.aiAlternativeCandidates)
    .where(and(eq(schema.aiAlternativeCandidates.trayId, trayId), inArray(schema.aiAlternativeCandidates.decision, ["pending"])));
  return rows.length;
}
