import { notFound } from "next/navigation";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { getPermissions } from "@/lib/access";
import { standingOf } from "@/lib/item-standing";
import { Board } from "./board";

export const metadata = { title: "Board · presents.design" };
// Find Alternatives (≈) is started from here and searches after the response; it needs the longer limit.
export const maxDuration = 300;

/** The project board (spec 4.3, 6.5): area frames on a freeform canvas, products dragged into them. */
export default async function BoardPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ view?: string }>;
}) {
  const { id } = await params;
  const { view } = await searchParams;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [p] = await tx.select({ id: schema.projects.id, name: schema.projects.name, code: schema.projects.projectCode, status: schema.projects.status })
      .from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
    if (!p) return null;
    const zones = await tx.select({
      id: schema.zones.id, name: schema.zones.name, x: schema.zones.canvasX, y: schema.zones.canvasY, w: schema.zones.canvasWidth, h: schema.zones.canvasHeight,
    }).from(schema.zones).where(eq(schema.zones.projectId, id)).orderBy(schema.zones.sortOrder, schema.zones.createdAt);
    if (!perms.capture.canView) return { p, zones, items: [], placements: [] };
    // Rejected and substituted products live in the project archive, not on the board.
    const items = await tx.select({
      linkId: schema.projectLinks.id, cardId: schema.projectLinks.productCardId, title: schema.projectLinks.snapshotTitle,
      brand: schema.projectLinks.snapshotBrand, imageUrl: schema.projectLinks.snapshotImageBlobUrl, quantity: schema.projectLinks.quantity,
      currency: schema.projectLinks.currency, clientPrice: schema.projectLinks.snapshotClientPrice, publicPrice: schema.projectLinks.snapshotPublicPrice,
      supplierName: schema.suppliers.name, groupName: schema.selectionGroups.name, isAlternative: schema.productCards.isAiAlternative,
    }).from(schema.projectLinks)
      .innerJoin(schema.productCards, eq(schema.productCards.id, schema.projectLinks.productCardId))
      .leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.projectLinks.snapshotSupplierId))
      .leftJoin(schema.selectionGroups, eq(schema.selectionGroups.id, schema.productCards.selectionGroupId))
      .where(and(eq(schema.projectLinks.projectId, id), inArray(schema.projectLinks.linkStatus, ["dump", "active", "approved"])))
      .orderBy(asc(schema.projectLinks.linkedAt));
    const liveIds = new Set(items.map((it) => it.linkId));
    const placements = await tx.select({
      id: schema.projectLinkZones.id, linkId: schema.projectLinkZones.projectLinkId, zoneId: schema.projectLinkZones.zoneId,
      x: schema.projectLinkZones.canvasX, y: schema.projectLinkZones.canvasY,
    }).from(schema.projectLinkZones).where(eq(schema.projectLinkZones.projectId, id)).orderBy(schema.projectLinkZones.id);
    const standing = await standingOf(tx, id, items.map((it) => it.linkId), { seeCost: perms.quotes.canView });
    return { p, zones, items: items.map((it) => ({ ...it, standing: standing.get(it.linkId) })), placements: placements.filter((pl) => liveIds.has(pl.linkId)) };
  });
  if (!data) notFound();
  const readOnly = data.p.status === "completed";

  return (
    <Board
      project={{ id: data.p.id, name: data.p.name, code: data.p.code }}
      initialZones={data.zones}
      initialItems={data.items}
      initialPlacements={data.placements}
      initialView={view === "areas" || view === "types" || view === "list" ? view : "canvas"}
      can={{
        seeProducts: perms.capture.canView,
        edit: perms.zones.canEdit && !readOnly,
        createArea: perms.zones.canCreate && !readOnly,
        addProduct: perms.capture.canCreate && !readOnly,
        findAlternatives: perms.capture.canCreate && !readOnly,
        setAside: perms.capture.canEdit && !readOnly,
        setPrice: perms.capture.canEdit && !readOnly,
        seeCost: perms.quotes.canView,
        askPrices: perms.rfq.canCreate && !readOnly,
        show: perms.presentations.canCreate && !readOnly,
        recordAnswer: perms.presentations.canEdit && !readOnly,
        approve: perms.boq.canCreate && !readOnly,
        unapprove: perms.boq.canEdit && !readOnly,
        order: perms.tracking.canEdit && !readOnly,
      }}
      usualPct={s.firm.defaultMarkupPct ? String(Number(s.firm.defaultMarkupPct)) : null}
      lockNote={readOnly ? "This project is completed, so its board is read-only." : !perms.zones.canEdit ? "You can look around; ask your studio admin for permission to arrange areas." : null}
    />
  );
}
