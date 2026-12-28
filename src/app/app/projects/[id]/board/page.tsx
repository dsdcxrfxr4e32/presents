import { notFound } from "next/navigation";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { getPermissions } from "@/lib/access";
import { loadBoard } from "@/lib/board-load";
import { FIND_ALTERNATIVES } from "@/lib/features";
import { Board } from "./board";

export const metadata = { title: "Board · presents.design" };
// Find Alternatives (≈) is started from here and searches after the response; it needs the longer limit.
export const maxDuration = 300;

/** The project board (spec 4.3, 6.5): area frames on a freeform canvas, products dragged into them. */
export default async function BoardPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ view?: string; show?: string }>;
}) {
  const { id } = await params;
  const { view, show } = await searchParams;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);

  const { data, hasLibrary } = await withTenantContext(s.firm.id, async (tx) => {
    const data = await loadBoard(tx, id, perms);
    // An empty project offers the library only when the studio has one to offer.
    const any = data && data.items.length === 0 && perms.capture.canView
      ? await tx.select({ id: schema.productCards.id }).from(schema.productCards).where(eq(schema.productCards.status, "active")).limit(1)
      : [];
    return { data, hasLibrary: any.length > 0 };
  });
  if (!data) notFound();
  const readOnly = data.p.status === "completed";

  return (
    <Board
      project={{ id: data.p.id, name: data.p.name, code: data.p.code }}
      initialZones={data.zones}
      initialItems={data.items}
      initialPlacements={data.placements}
      suppliers={data.suppliers}
      hasLibrary={hasLibrary}
      initialView={view === "list" ? "list" : "canvas"}
      listStart={show && /^[a-z_:,]{1,80}$/.test(show) ? show : null}
      can={{
        rename: !readOnly,
        seeProducts: perms.capture.canView,
        edit: perms.zones.canEdit && !readOnly,
        createArea: perms.zones.canCreate && !readOnly,
        deleteArea: perms.zones.canDelete && !readOnly,
        removeLoose: perms.capture.canDelete && perms.zones.canEdit && !readOnly,
        addProduct: perms.capture.canCreate && !readOnly,
        findAlternatives: FIND_ALTERNATIVES && perms.capture.canCreate && !readOnly,
        setAside: perms.capture.canEdit && !readOnly,
        setPrice: perms.capture.canEdit && !readOnly,
        editRow: perms.capture.canEdit && !readOnly,
        seeCost: perms.quotes.canView, acceptQuote: perms.quotes.canApprove,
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
