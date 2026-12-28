import Link from "next/link";
import { IconBack } from "@/components/icons";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { QuoteForm } from "@/components/quote-form";
import { getPermissions } from "@/lib/access";
import { quoteFileLabel, quoteFilePrefix } from "@/lib/quote-files";
import { checkList, type QuoteDraft } from "@/lib/quotes";
import { requireSession } from "@/lib/session";
import { updateQuote } from "../../actions";
import { quotationNo } from "@/lib/request-name";

export const metadata = { title: "Correct a quotation · presents.design" };

/** A quote waiting for review can be corrected before anyone confirms it. */
export default async function EditQuotePage({ params }: { params: Promise<{ id: string; qid: string }> }) {
  const { id, qid } = await params;
  if (!z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(qid).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);
  const data = await withTenantContext(s.firm.id, async (tx) => {
    const q = schema.quotes;
    const [quote] = await tx.select({
      number: q.quoteNumber, status: q.status, validUntil: q.validUntil, notes: q.notes, file: q.sourceBlobUrl, rfqId: q.rfqId, supplier: schema.suppliers.name,
      rfqNumber: schema.rfqs.rfqNumber, checks: q.aiNeedsCheckFields, source: q.sourceChannel,
    })
      .from(q).innerJoin(schema.suppliers, eq(schema.suppliers.id, q.supplierId)).leftJoin(schema.rfqs, eq(schema.rfqs.id, q.rfqId))
      .where(and(eq(q.id, qid), eq(q.projectId, id))).limit(1);
    if (!quote?.rfqId) return null;
    const i = schema.rfqItems;
    const items = await tx.select({ id: i.id, linkId: i.projectLinkId, title: i.snapshotTitle, sku: i.snapshotSkuCode, imageUrl: i.snapshotImageBlobUrl, quantity: i.requestedQuantity, notes: i.notes })
      .from(i).where(eq(i.rfqId, quote.rfqId)).orderBy(asc(i.snapshotTitle), asc(i.id));
    const l = schema.quoteLines;
    const lines = await tx.select({ linkId: l.projectLinkId, price: l.unitTradePrice, currency: l.currency, lead: l.leadTimeText, finish: l.finishStatus, note: l.finishNotes, checks: l.aiNeedsCheckFields })
      .from(l).where(eq(l.quoteId, qid));
    return { quote, items, lines };
  });
  if (!data) notFound();
  const { quote, items, lines } = data;
  const draft: QuoteDraft = {
    currency: lines[0]?.currency ?? s.firm.defaultCurrency, reference: quote.number === quote.rfqNumber ? "" : quote.number,
    validUntil: quote.validUntil ?? "", notes: quote.notes ?? "", fileName: quote.file ? quoteFileLabel(quote.file) : null,
    lines: Object.fromEntries(items.map((it) => {
      const line = lines.find((x) => x.linkId === it.linkId);
      return [it.id, { price: line?.price ?? "", lead: line?.lead ?? "", finish: line?.finish ?? "", note: line?.note ?? "" }];
    })),
    // Marks the AI left that nobody has looked at yet stay until someone changes the field.
    check: Object.fromEntries([
      ["quote", checkList(quote.checks)],
      ...items.map((it) => [it.id, checkList(lines.find((x) => x.linkId === it.linkId)?.checks)]),
    ].filter(([, f]) => f.length)),
  };
  const readByAi = quote.source === "email_ai" || quote.source === "direct_upload";
  const back = `/app/projects/${id}/quotes/${qid}`;
  return (
    <div className="max-w-[760px] mx-auto space-y-6">
      <div>
        <Link href={back} className="text-xs text-ink-muted hover:text-ink"><IconBack /> Quotation {quotationNo(quote.number)}</Link>
        <h1 className="page-title mt-3">Correct the quotation from {quote.supplier}</h1>
      </div>
      {!perms.quotes.canEdit ? <p className="text-sm text-ink-secondary">You don&apos;t have permission to change quotes. Ask your admin.</p>
        : quote.status !== "draft_ai_review" ? <p className="text-sm text-ink-secondary">Only a quotation waiting for review can be changed.</p>
        : <QuoteForm items={items.map((it) => ({ id: it.id, title: it.title, sku: it.sku, imageUrl: it.imageUrl, quantity: it.quantity, notes: it.notes }))} draft={draft}
            currency={draft.currency} action={updateQuote.bind(null, id, qid)} audience="team" submitLabel="Save changes"
            quoteId={qid} filePrefix={quoteFilePrefix(s.firm.id, id, qid)} uploadUrl="/api/quotes/upload" readByAi={readByAi} />}
    </div>
  );
}
