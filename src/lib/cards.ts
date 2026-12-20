import "server-only";
import { and, eq, gt, inArray } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import type { requireSession } from "./session";

type Session = Awaited<ReturnType<typeof requireSession>>;
type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];
type Card = typeof schema.productCards.$inferSelect;
type ActivityType = (typeof schema.cardActivityType.enumValues)[number];

/** Spec 2.4.6 / OD-18: every view and every change is recorded on the card's timeline. */
export async function logCard(tx: Tx, s: Session, cardId: string, eventType: ActivityType, projectId: string | null = null, metadata: Record<string, unknown> = {}) {
  await tx.insert(schema.cardActivityLogs).values({
    firmId: s.firm.id, productCardId: cardId, projectId, eventType,
    actorType: "user", actorUserId: s.user.id, actorLabel: s.user.fullName, metadata,
  });
}

/** Records a view, at most once every ten minutes per person, so the timeline stays readable. */
export async function logView(s: Session, cardId: string) {
  await withTenantContext(s.firm.id, async (tx) => {
    const since = new Date(Date.now() - 10 * 60_000);
    const [recent] = await tx.select({ id: schema.cardActivityLogs.id }).from(schema.cardActivityLogs).where(and(
      eq(schema.cardActivityLogs.productCardId, cardId), eq(schema.cardActivityLogs.eventType, "viewed"),
      eq(schema.cardActivityLogs.actorUserId, s.user.id), gt(schema.cardActivityLogs.createdAt, since),
    )).limit(1);
    if (!recent) await logCard(tx, s, cardId, "viewed");
  });
}

/** Spec 3.3.2: the link freezes the card as it is right now; later master edits never reach it. */
function snapshot(card: Card) {
  return {
    snapshotTitle: card.title, snapshotSkuCode: card.skuCode, snapshotBrand: card.brand,
    snapshotDescription: card.description, snapshotDimensionsText: card.dimensionsText,
    snapshotMaterialsText: card.materialsText, snapshotFinishSpecText: card.finishSpecText,
    snapshotImageBlobUrl: card.primaryImageBlobUrl, snapshotSupplierId: card.supplierId,
    currency: card.currency, snapshotPublicPrice: card.publicPrice, snapshotTradePrice: card.tradePrice,
    snapshotClientPrice: card.clientPrice, pricingFormulaType: card.pricingFormulaType,
    pricingFormulaValue: card.pricingFormulaValue, isCustomPrice: card.isCustomPrice,
  };
}

export type LinkOutcome = "linked" | "project_missing" | "archived_project" | "card_archived";

/**
 * Adds a library card to a project as a new link (spec 3.3.1: a reference, never a copy of the card),
 * placed in the chosen rooms. Rooms from other projects are ignored (spec 2.4.4 invariant).
 */
export async function linkCard(tx: Tx, s: Session, card: Card, projectId: string, zoneIds: string[], quantity: string): Promise<LinkOutcome> {
  if (card.status !== "active") return "card_archived";
  const [p] = await tx.select({ id: schema.projects.id, status: schema.projects.status }).from(schema.projects)
    .where(eq(schema.projects.id, projectId)).limit(1);
  if (!p) return "project_missing";
  if (p.status === "completed") return "archived_project";
  const zones = zoneIds.length
    ? await tx.select({ id: schema.zones.id }).from(schema.zones).where(and(eq(schema.zones.projectId, projectId), inArray(schema.zones.id, zoneIds)))
    : [];
  const [link] = await tx.insert(schema.projectLinks).values({
    firmId: s.firm.id, projectId, productCardId: card.id, quantity, linkedBy: s.user.id, ...snapshot(card),
    // Placed straight into an area it is on the working board; otherwise it waits in the unsorted dump (spec 4.3).
    linkStatus: zones.length ? "active" : "dump",
  }).returning({ id: schema.projectLinks.id });
  if (zones.length) {
    await tx.insert(schema.projectLinkZones).values(zones.map((z) => ({ firmId: s.firm.id, projectId, projectLinkId: link.id, zoneId: z.id })));
  }
  await logCard(tx, s, card.id, "linked", projectId, { rooms: zones.length, quantity });
  await tx.update(schema.projects).set({ updatedAt: new Date() }).where(eq(schema.projects.id, projectId));
  return "linked";
}
