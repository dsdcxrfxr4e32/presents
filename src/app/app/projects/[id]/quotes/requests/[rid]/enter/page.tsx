import Link from "next/link";
import { IconBack } from "@/components/icons";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { uuidv7 } from "uuidv7";
import { TeamQuoteEntry } from "@/components/team-quote-entry";
import { getPermissions } from "@/lib/access";
import { quoteFilePrefix } from "@/lib/quote-files";
import { requireSession } from "@/lib/session";
import { enterQuote, readTheirQuote } from "../../../actions";
import { requestName, requestNo } from "@/lib/request-name";

export const metadata = { title: "Add a quotation · presents.design" };

/** Spec 4.6 channel C: the supplier answered by email or phone; the AI reads their file, or the designer types the quote in. */
export default async function EnterQuotePage({ params }: { params: Promise<{ id: string; rid: string }> }) {
  const { id, rid } = await params;
  if (!z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(rid).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);
  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [r] = await tx.select({ number: schema.rfqs.rfqNumber, supplier: schema.suppliers.name, code: schema.projects.projectCode, status: schema.projects.status, currency: schema.projects.defaultCurrency })
      .from(schema.rfqs).innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.rfqs.supplierId)).innerJoin(schema.projects, eq(schema.projects.id, schema.rfqs.projectId))
      .where(and(eq(schema.rfqs.id, rid), eq(schema.rfqs.projectId, id))).limit(1);
    if (!r) return null;
    const i = schema.rfqItems;
    const items = await tx.select({ id: i.id, title: i.snapshotTitle, sku: i.snapshotSkuCode, imageUrl: i.snapshotImageBlobUrl, quantity: i.requestedQuantity, notes: i.notes })
      .from(i).where(eq(i.rfqId, rid)).orderBy(asc(i.snapshotTitle), asc(i.id));
    return { r, items };
  });
  if (!data) notFound();
  const back = `/app/projects/${id}/quotes/requests/${rid}`;
  // The new quote's id: its file goes into its folder before the quote exists (spec 7.3).
  const quoteId = uuidv7();
  return (
    <div className="max-w-[760px] mx-auto space-y-6">
      <div>
        <Link href={back} className="text-xs text-ink-muted hover:text-ink"><IconBack /> {requestName(data.r.number)}</Link>
        <p className="font-mono text-xs text-ink-muted mt-3 mb-1.5">{data.r.code}</p>
        <h1 className="page-title">Quotation from {data.r.supplier}</h1>
        <p className="text-sm text-ink-secondary mt-1.5">Let the AI read what they sent, or type it in. You can check it once more before acceptming.</p>
      </div>
      {!perms.quotes.canCreate ? <p className="text-sm text-ink-secondary">You don&apos;t have permission to add quotes. Ask your admin.</p>
        : data.r.status !== "active" ? <p className="text-sm text-ink-secondary">Quotations can only be added while the project is active.</p>
        : <TeamQuoteEntry items={data.items} currency={data.r.currency} supplier={data.r.supplier} quoteId={quoteId}
            filePrefix={quoteFilePrefix(s.firm.id, id, quoteId)} action={enterQuote.bind(null, id, rid)} read={readTheirQuote.bind(null, id, rid, quoteId)} />}
    </div>
  );
}
