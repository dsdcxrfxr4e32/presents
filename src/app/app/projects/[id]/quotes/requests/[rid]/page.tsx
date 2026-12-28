import Image from "next/image";
import { IconBack } from "@/components/icons";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { Notice } from "@/components/auth-card";
import { LocalTime } from "@/components/local-time";
import { getPermissions } from "@/lib/access";
import { QUOTE_STATUS, RFQ_STATUS, SOURCE_LABEL, rfqState } from "@/lib/quotes";
import { requireSession } from "@/lib/session";
import { markRfqSent, setRfqClosed } from "../../actions";
import { LinkPanel } from "./link-panel";
import { quotationNo, requestName, requestNo } from "@/lib/request-name";

export const metadata = { title: "Quotation request · presents.design" };

const OK: Record<string, string> = {
  sent: "Marked as sent.", closed: "Request closed. The supplier's page no longer takes answers.", reopened: "Request reopened.",
};
const ERR: Record<string, string> = { permission: "You don't have permission to change quotation requests. Ask your admin." };

export default async function RfqPage({ params, searchParams }: { params: Promise<{ id: string; rid: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { id, rid } = await params;
  const sp = await searchParams;
  if (!z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(rid).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.rfq.canView && !perms.quotes.canView) notFound();

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const r = schema.rfqs;
    const [rfq] = await tx.select({
      id: r.id, number: r.rfqNumber, status: r.status, mode: r.sendMode, subject: r.emailSubject, message: r.emailBody, recipient: r.recipientEmail,
      expiresAt: r.uploadTokenExpiresAt, sentAt: r.sentAt, createdAt: r.createdAt, supplierId: r.supplierId,
      supplier: schema.suppliers.name, supplierEmail: schema.suppliers.contactEmail,
      code: schema.projects.projectCode, projectName: schema.projects.name, projectStatus: schema.projects.status, by: schema.users.fullName,
    }).from(r).innerJoin(schema.suppliers, eq(schema.suppliers.id, r.supplierId)).innerJoin(schema.projects, eq(schema.projects.id, r.projectId))
      .innerJoin(schema.users, eq(schema.users.id, r.createdBy)).where(and(eq(r.id, rid), eq(r.projectId, id))).limit(1);
    if (!rfq) return null;
    const i = schema.rfqItems;
    const items = await tx.select({ id: i.id, title: i.snapshotTitle, sku: i.snapshotSkuCode, image: i.snapshotImageBlobUrl, qty: i.requestedQuantity })
      .from(i).where(eq(i.rfqId, rid)).orderBy(asc(i.snapshotTitle), asc(i.id));
    const q = schema.quotes;
    const quotes = await tx.select({ id: q.id, number: q.quoteNumber, date: q.quoteDate, status: q.status, source: q.sourceChannel, updatedAt: q.updatedAt })
      .from(q).where(eq(q.rfqId, rid)).orderBy(desc(q.updatedAt));
    return { rfq, items, quotes };
  });
  if (!data) notFound();
  const { rfq, items, quotes } = data;
  const state = rfqState({ status: rfq.status, expiresAt: rfq.expiresAt, projectStatus: rfq.projectStatus, confirmed: quotes.some((x) => x.status === "confirmed") });
  const canEdit = perms.rfq.canEdit || perms.rfq.canCreate;
  const email = rfq.supplierEmail ?? rfq.recipient;

  return (
    <div className="max-w-[1040px] mx-auto space-y-6">
      <div>
        <Link href={`/app/projects/${id}/quotes`} className="text-xs text-ink-muted hover:text-ink"><IconBack /> Quotations</Link>
        <p className="text-xs text-ink-muted mt-3 mb-1.5"><span className="font-mono">{rfq.code}</span> · {rfq.projectName}</p>
        <div className="flex items-start gap-4">
          <div className="flex-1 min-w-0">
            <h1 className="page-title">{rfq.supplier}</h1>
            <p className="text-sm text-ink-secondary mt-1.5">
              {requestName(rfq.number)} · made by {rfq.by} on <LocalTime iso={rfq.createdAt.toISOString()} withTime={false} />
              {rfq.sentAt && <> · sent <LocalTime iso={rfq.sentAt.toISOString()} /></>}
            </p>
          </div>
          <span className={RFQ_STATUS[rfq.status].pill} data-rfq-status={rfq.status}>{RFQ_STATUS[rfq.status].label}</span>
        </div>
      </div>
      <Notice error={sp.error ? ERR[sp.error] ?? "Something went wrong." : undefined} ok={sp.ok ? OK[sp.ok] : undefined} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-start">
        <div className="space-y-6 min-w-0">
          <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
            <div className="p-5 border-b border-hairline flex items-baseline justify-between">
              <h2 className="section-title">Products requested</h2>
              <span className="text-xs text-ink-muted num">{items.length}</span>
            </div>
            <ul className="divide-y divide-[var(--border-hairline)]">
              {items.map((it) => (
                <li key={it.id} className="px-5 py-2.5 flex items-center gap-3">
                  <span className="relative h-11 w-11 shrink-0 rounded-[10px] bg-matte overflow-hidden">
                    {it.image && <Image src={it.image} alt="" fill sizes="44px" className="object-contain p-1 mix-blend-multiply" />}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm truncate">{it.title}</span>
                    {it.sku && <span className="block text-xs text-ink-muted font-mono truncate">{it.sku}</span>}
                  </span>
                  <span className="text-sm num text-ink-secondary">Qty {Number(it.qty)}</span>
                </li>
              ))}
            </ul>
            {rfq.message && <p className="px-5 py-4 border-t border-hairline text-sm text-ink-secondary whitespace-pre-line">{rfq.message}</p>}
          </section>

          <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
            <div className="p-5 border-b border-hairline flex items-center gap-4">
              <h2 className="section-title flex-1">Their answer</h2>
              {perms.quotes.canCreate && rfq.projectStatus === "active" && (
                <Link href={`/app/projects/${id}/quotes/requests/${rid}/enter`} className="btn-quiet border border-hairline">
                  {state === "confirmed" ? "Type in a newer quotation" : "Type in their quotation"}
                </Link>
              )}
            </div>
            {quotes.length === 0 ? (
              <p className="p-5 text-sm text-ink-secondary">No answer yet. When {rfq.supplier} sends prices on their page, they appear here and your team is told.</p>
            ) : (
              <ul className="divide-y divide-[var(--border-hairline)]">
                {quotes.map((x) => (
                  <li key={x.id}>
                    <Link href={`/app/projects/${id}/quotes/${x.id}`} className="px-5 py-3.5 flex items-center gap-4 hover:bg-hover" data-quote={x.id}>
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm">Quotation <span className="font-mono">{quotationNo(x.number)}</span></span>
                        <span className="block text-xs text-ink-muted">{SOURCE_LABEL[x.source]} · updated <LocalTime iso={x.updatedAt.toISOString()} /></span>
                      </span>
                      <span className={QUOTE_STATUS[x.status].pill}>{QUOTE_STATUS[x.status].label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-6 space-y-5">
          <div>
            <h2 className="section-title">The supplier&apos;s link</h2>
            <p className="text-sm text-ink-secondary mt-2" data-link-state={state}>
              {state === "open" ? <>Open until <LocalTime iso={rfq.expiresAt.toISOString()} />. {rfq.supplier} can answer and change the answer until you confirm it.</>
                : state === "expired" ? "The link has expired. Make a new one to let the supplier answer."
                : state === "confirmed" ? "You accepted their quotation, so the page now only thanks them."
                : rfq.projectStatus !== "active" ? "The project isn't active, so the page doesn't take answers."
                : "The request is closed, so the page doesn't take answers."}
            </p>
            {email ? <p className="text-xs text-ink-muted mt-1">Their email: {email}</p> : <p className="text-xs text-ink-muted mt-1">No email address for this supplier. <Link href={`/app/suppliers/${rfq.supplierId}`} className="underline underline-offset-4">Add one</Link> to email requests.</p>}
          </div>
          {canEdit && state !== "confirmed" && rfq.status !== "closed" && rfq.projectStatus === "active" && (
            <LinkPanel projectId={id} rfqId={rid} email={email} canEmail={perms.rfq.canSendExternal} />
          )}
          {canEdit && rfq.status === "draft" && (
            <form action={markRfqSent} className="pt-4 border-t border-hairline flex items-center gap-3">
              <input type="hidden" name="projectId" value={id} /><input type="hidden" name="rfqId" value={rid} />
              <p className="flex-1 text-xs text-ink-muted">Sent the link from your own email? Mark it so your team knows.</p>
              <button className="btn-quiet border border-hairline">Mark as sent</button>
            </form>
          )}
          {perms.rfq.canEdit && state !== "confirmed" && (
            <form action={setRfqClosed} className="pt-4 border-t border-hairline flex items-center gap-3">
              <input type="hidden" name="projectId" value={id} /><input type="hidden" name="rfqId" value={rid} />
              <input type="hidden" name="close" value={rfq.status === "closed" ? "0" : "1"} />
              <p className="flex-1 text-xs text-ink-muted">{rfq.status === "closed" ? "Let the supplier answer again." : "No longer need this quotation? Closing stops the page from taking answers."}</p>
              <button className="btn-quiet border border-hairline">{rfq.status === "closed" ? "Reopen request" : "Close request"}</button>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
