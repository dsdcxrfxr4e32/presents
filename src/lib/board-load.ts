import "server-only";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import type { Permissions } from "@/lib/access";
import { standingOf } from "@/lib/item-standing";

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

/**
 * Everything the board shows for one project: its areas, its live products with where each stands, and where they
 * are placed. Read when the board opens and again every so often, so people working on the same project see each
 * other's changes without reloading.
 */
export async function loadBoard(tx: Tx, projectId: string, perms: Permissions) {
  const [p] = await tx.select({ id: schema.projects.id, name: schema.projects.name, code: schema.projects.projectCode, status: schema.projects.status })
    .from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
  if (!p) return null;
  const zones = await tx.select({
    id: schema.zones.id, name: schema.zones.name, x: schema.zones.canvasX, y: schema.zones.canvasY, w: schema.zones.canvasWidth, h: schema.zones.canvasHeight,
  }).from(schema.zones).where(eq(schema.zones.projectId, projectId)).orderBy(schema.zones.sortOrder, schema.zones.createdAt);
  if (!perms.capture.canView) return { p, zones, items: [], placements: [], suppliers: [] };
  // Rejected and substituted products live in the project archive, not on the board.
  const items = await tx.select({
    linkId: schema.projectLinks.id, cardId: schema.projectLinks.productCardId, title: schema.projectLinks.snapshotTitle,
    brand: schema.projectLinks.snapshotBrand, imageUrl: schema.projectLinks.snapshotImageBlobUrl, quantity: schema.projectLinks.quantity,
    currency: schema.projectLinks.currency, clientPrice: schema.projectLinks.snapshotClientPrice, publicPrice: schema.projectLinks.snapshotPublicPrice,
    supplierName: schema.suppliers.name, groupName: schema.selectionGroups.name, isAlternative: schema.productCards.isAiAlternative,
    sourceUrl: schema.productCards.sourceUrl, notes: schema.projectLinks.notes, roughPct: schema.projectLinks.priceRoughPct,
  }).from(schema.projectLinks)
    .innerJoin(schema.productCards, eq(schema.productCards.id, schema.projectLinks.productCardId))
    .leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.projectLinks.snapshotSupplierId))
    .leftJoin(schema.selectionGroups, eq(schema.selectionGroups.id, schema.productCards.selectionGroupId))
    .where(and(eq(schema.projectLinks.projectId, projectId), inArray(schema.projectLinks.linkStatus, ["dump", "active", "approved"])))
    .orderBy(asc(schema.projectLinks.linkedAt));
  const liveIds = new Set(items.map((it) => it.linkId));
  const placements = await tx.select({
    id: schema.projectLinkZones.id, linkId: schema.projectLinkZones.projectLinkId, zoneId: schema.projectLinkZones.zoneId,
    x: schema.projectLinkZones.canvasX, y: schema.projectLinkZones.canvasY,
  }).from(schema.projectLinkZones).where(eq(schema.projectLinkZones.projectId, projectId)).orderBy(schema.projectLinkZones.id);
  const standing = await standingOf(tx, projectId, items.map((it) => it.linkId), { seeCost: perms.quotes.canView });
  // The studio's supplier names, offered while typing a supplier into the list.
  const suppliers = perms.capture.canEdit
    ? (await tx.select({ name: schema.suppliers.name }).from(schema.suppliers).where(isNull(schema.suppliers.deletedAt)).orderBy(asc(schema.suppliers.name)).limit(500)).map((r) => r.name)
    : [];
  return { p, zones, items: items.map((it) => ({ ...it, standing: standing.get(it.linkId) })), placements: placements.filter((pl) => liveIds.has(pl.linkId)), suppliers };
}
