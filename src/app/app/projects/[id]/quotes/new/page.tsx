import Link from "next/link";
import { IconBack } from "@/components/icons";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { REQUESTABLE } from "@/lib/quotes";
import { requireSession } from "@/lib/session";
import { NewRfqForm } from "./form";

export const metadata = { title: "Request quotes · presents.design" };

/** Spec 4.5: choose products, check each one's supplier, and send one request per supplier. */
export default async function NewRfqPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ links?: string }> }) {
  const { id } = await params;
  const { links: chosenOnBoard } = await searchParams;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [p] = await tx.select({ id: schema.projects.id, name: schema.projects.name, code: schema.projects.projectCode, status: schema.projects.status })
      .from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
    if (!p) return null;
    const l = schema.projectLinks;
    const links = await tx.select({
      linkId: l.id, title: l.snapshotTitle, brand: l.snapshotBrand, sku: l.snapshotSkuCode, imageUrl: l.snapshotImageBlobUrl, quantity: l.quantity, supplierId: l.snapshotSupplierId,
    }).from(l).where(and(eq(l.projectId, id), inArray(l.linkStatus, [...REQUESTABLE]))).orderBy(asc(l.snapshotTitle), asc(l.id));
    const suppliers = await tx.select({ id: schema.suppliers.id, name: schema.suppliers.name, email: schema.suppliers.contactEmail })
      .from(schema.suppliers).where(isNull(schema.suppliers.deletedAt)).orderBy(asc(schema.suppliers.name));
    const asked = await tx.select({ linkId: schema.rfqItems.projectLinkId, number: schema.rfqs.rfqNumber, supplier: schema.suppliers.name })
      .from(schema.rfqItems).innerJoin(schema.rfqs, eq(schema.rfqs.id, schema.rfqItems.rfqId)).innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.rfqs.supplierId))
      .where(eq(schema.rfqs.projectId, id)).orderBy(desc(schema.rfqs.createdAt));
    return { p, links, suppliers, asked };
  });
  if (!data) notFound();
  const { p, links, suppliers, asked } = data;
  const back = `/app/projects/${p.id}/quotes`;
  const blocked = !perms.rfq.canCreate ? "You don't have permission to request quotes. Ask your studio admin."
    : p.status === "upcoming" ? "Quote requests open once the project is active. Change its status on the Overview tab."
    : p.status === "completed" ? "This project is completed, so it can't send quote requests." : null;

  return (
    <div className="max-w-[1040px] mx-auto space-y-6">
      <div>
        <Link href={back} className="text-xs text-ink-muted hover:text-ink"><IconBack /> Quotes</Link>
        <p className="font-mono text-xs text-ink-muted mt-3 mb-1.5">{p.code}</p>
        <h1 className="page-title">Request quotes</h1>
        <p className="text-sm text-ink-secondary mt-1.5">{p.name}</p>
      </div>
      {blocked ? <p className="text-sm text-ink-secondary">{blocked}</p>
        : links.length === 0 ? <p className="text-sm text-ink-secondary">This project has no products yet. Add some from the library or the board first.</p>
        : (
          <NewRfqForm
            projectId={p.id}
            products={links.map((x) => ({
              ...x, supplierId: suppliers.some((v) => v.id === x.supplierId) ? x.supplierId : null,
              asked: asked.find((a) => a.linkId === x.linkId) ?? null,
            }))}
            suppliers={suppliers}
            canEmail={perms.rfq.canSendExternal}
            chosen={(chosenOnBoard ?? "").split(",").filter((x) => links.some((l) => l.linkId === x))}
          />
        )}
    </div>
  );
}
