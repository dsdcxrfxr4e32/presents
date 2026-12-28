import { Fragment } from "react";
import Image from "next/image";
import { IconBack } from "@/components/icons";
import Link from "next/link";
import { notFound } from "next/navigation";
import { alias } from "drizzle-orm/pg-core";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { Notice } from "@/components/auth-card";
import { LocalTime } from "@/components/local-time";
import { getPermissions } from "@/lib/access";
import { formatMoney } from "@/lib/money";
import { checkList, FINISH, QUOTE_STATUS, SOURCE_LABEL } from "@/lib/quotes";
import { requireSession } from "@/lib/session";
import { acceptLineAction, confirmQuoteAction, declineQuoteAction } from "../actions";
import { quotationNo, requestName, requestNo } from "@/lib/request-name";

export const metadata = { title: "Quotation · presents.design" };

const OK: Record<string, string> = {
  one: "Accepted. That product now carries this price; the others still wait for you.",
  confirmed: "Quote accepted. Its prices, lead times and availability are now on the project's products where it is the newest quote.",
  entered: "Quotation saved. Check it once more, then accept it.", saved: "Changes saved.", declined: "Offer rejected. Its open prices never reach the project.",
  one_no: "Rejected. That product keeps the price it had.",
  from_email: "Quotation read from the email. Check what the AI marked, then accept it.",
};
const ERR: Record<string, string> = {
  permission: "You don't have permission to accept or reject quotations. Ask your admin.", missing: "That quotation no longer exists.",
  decided: "This quotation was already accepted or rejected.", locked: "Quotations can only be accepted while the project is active.",
  empty: "This quotation has no priced products to confirm.",
};

const day = (d: string) => <LocalTime iso={`${d}T12:00:00Z`} withTime={false} />;
const lineTotal = (price: string, qty: string) => (Math.round(Number(price) * 100 * Number(qty)) / 100).toFixed(2);
const Check = () => <span className="pill pill-yellow ml-1.5 h-[18px] text-[11px] align-middle" data-check>Check</span>;

/** One quote: what the supplier offered per product, and the confirm or decline step (spec 4.6 step 4). */
export default async function QuotePage({ params, searchParams }: { params: Promise<{ id: string; qid: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { id, qid } = await params;
  const sp = await searchParams;
  if (!z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(qid).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.quotes.canView && !perms.rfq.canView) notFound();

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const q = schema.quotes;
    const confirmer = alias(schema.users, "confirmer");
    const [quote] = await tx.select({
      id: q.id, number: q.quoteNumber, date: q.quoteDate, validUntil: q.validUntil, status: q.status, source: q.sourceChannel, notes: q.notes,
      hasFile: q.sourceBlobUrl, checks: q.aiNeedsCheckFields, emailId: q.inboundEmailId, confirmedAt: q.confirmedAt, confirmedBy: confirmer.fullName, rfqId: q.rfqId, updatedAt: q.updatedAt,
      supplierId: q.supplierId, supplier: schema.suppliers.name, code: schema.projects.projectCode, projectName: schema.projects.name, projectStatus: schema.projects.status,
    }).from(q).innerJoin(schema.suppliers, eq(schema.suppliers.id, q.supplierId)).innerJoin(schema.projects, eq(schema.projects.id, q.projectId))
      .leftJoin(confirmer, eq(confirmer.id, q.confirmedBy)).where(and(eq(q.id, qid), eq(q.projectId, id))).limit(1);
    if (!quote) return null;
    const l = schema.quoteLines, L = schema.projectLinks;
    const lines = await tx.select({
      id: l.id, linkId: l.projectLinkId, price: l.unitTradePrice, currency: l.currency, lead: l.leadTimeText, finish: l.finishStatus, note: l.finishNotes,
      cardId: l.productCardId, winning: l.isWinningLine, acceptedAt: l.acceptedAt, rejectedAt: l.rejectedAt, checks: l.aiNeedsCheckFields, title: L.snapshotTitle, sku: L.snapshotSkuCode, image: L.snapshotImageBlobUrl, linkQty: L.quantity,
    }).from(l).innerJoin(L, eq(L.id, l.projectLinkId)).where(eq(l.quoteId, qid)).orderBy(asc(L.snapshotTitle), asc(l.id));
    const items = quote.rfqId ? await tx.select({ linkId: schema.rfqItems.projectLinkId, title: schema.rfqItems.snapshotTitle, qty: schema.rfqItems.requestedQuantity })
      .from(schema.rfqItems).where(eq(schema.rfqItems.rfqId, quote.rfqId)) : [];
    const [rfq] = quote.rfqId ? await tx.select({ number: schema.rfqs.rfqNumber }).from(schema.rfqs).where(eq(schema.rfqs.id, quote.rfqId)).limit(1) : [];
    // What this supplier asked for the same products before (founder, 28 Dec 2026), newest first, from every project.
    const cards = [...new Set(lines.map((x) => x.cardId))];
    const before = cards.length ? await tx.select({ cardId: l.productCardId, price: l.unitTradePrice, currency: l.currency, date: q.quoteDate })
      .from(l).innerJoin(q, eq(q.id, l.quoteId)).where(and(eq(q.supplierId, quote.supplierId), ne(q.id, qid), inArray(l.productCardId, cards)))
      .orderBy(desc(q.quoteDate), desc(l.createdAt)) : [];
    // Every earlier quotation these products got, from any supplier and project (founder, 28 Dec 2026: "in this page,
    // I should also see any previous quotations that this product got"; his pick of three, "A line that unfolds").
    const history = cards.length ? await tx.select({
      id: l.id, cardId: l.productCardId, price: l.unitTradePrice, currency: l.currency, date: q.quoteDate, quoteId: q.id, projectId: q.projectId,
      status: q.status, accepted: l.acceptedAt, turnedDown: l.rejectedAt, winning: l.isWinningLine, supplier: schema.suppliers.name, code: schema.projects.projectCode,
    }).from(l).innerJoin(q, eq(q.id, l.quoteId)).innerJoin(schema.suppliers, eq(schema.suppliers.id, q.supplierId)).innerJoin(schema.projects, eq(schema.projects.id, q.projectId))
      .where(and(ne(q.id, qid), inArray(l.productCardId, cards))).orderBy(desc(q.quoteDate), desc(q.updatedAt)).limit(300) : [];
    return { quote, lines, items, rfq, before, history };
  });
  if (!data) notFound();
  const { quote, lines, items } = data;
  const dayText = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const earlier = (cardId: string) => data.before.filter((b) => b.cardId === cardId);
  const last = (cardId: string) => earlier(cardId)[0] ?? null;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const got = (cardId: string) => data.history.filter((h) => h.cardId === cardId);
  const outcome = (h: (typeof data.history)[number]) => h.winning ? { label: "In use", pill: "pill pill-approved" }
    : h.status === "superseded" ? { label: "Replaced", pill: "pill pill-neutral before:hidden" }
    : h.turnedDown || h.status === "rejected" ? { label: "Rejected", pill: "pill pill-rejected" }
    : h.accepted || h.status === "confirmed" ? { label: "Accepted", pill: "pill pill-approved" }
    : { label: "To review", pill: "pill pill-waiting" };
  // How far this quote's price stands from the supplier's last one: up in the pills' red, down in their green.
  const change = (cardId: string, price: string, currency: string) => {
    const b = last(cardId);
    if (!b || b.currency !== currency || Number(b.price) <= 0) return null;
    const pct = ((Number(price) - Number(b.price)) / Number(b.price)) * 100;
    if (Math.abs(pct) < 0.05) return <span className="text-ink-muted">same</span>;
    const up = pct > 0;
    return (
      <span className="inline-flex items-center gap-1 font-semibold" style={{ color: up ? "#93291B" : "#1F5A38" }}>
        <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden><path d={up ? "M5 1 9 8H1z" : "M5 9 9 2H1z"} fill="currentColor" /></svg>
        {up ? "+" : "−"}{Math.abs(pct).toFixed(1)}%
      </span>
    );
  };
  const seeCost = perms.quotes.canView;
  const draft = quote.status === "draft_ai_review";
  const qtyOf = (linkId: string, fallback: string) => items.find((x) => x.linkId === linkId)?.qty ?? fallback;
  const can = draft && perms.quotes.canApprove && quote.projectStatus === "active";
  const col = draft || lines.some((l) => l.rejectedAt);
  const open = lines.filter((l) => !l.acceptedAt && !l.rejectedAt).length, taken = lines.length - open;
  const unpriced = items.filter((it) => !lines.some((l) => l.linkId === it.linkId));
  const totals = new Map<string, number>();
  for (const l of lines) totals.set(l.currency, (totals.get(l.currency) ?? 0) + Number(lineTotal(l.price, qtyOf(l.linkId, l.linkQty))));
  // Spec 4.6 step 4: what the AI marked to check, shown until the quote is confirmed or declined.
  const quoteChecks = draft ? checkList(quote.checks) : [];
  const lineChecks = new Map(lines.map((l) => [l.id, draft ? checkList(l.checks) : []]));
  const marked = quoteChecks.length + [...lineChecks.values()].reduce((n, c) => n + c.length, 0);
  const flagged = (lineId: string, field: string) => lineChecks.get(lineId)?.includes(field);

  return (
    <div className="max-w-[1240px] mx-auto space-y-6">
      <div>
        <Link href={`/app/projects/${id}/quotes`} className="text-xs text-ink-muted hover:text-ink"><IconBack /> Quotations</Link>
        <p className="text-xs text-ink-muted mt-3 mb-1.5"><span className="font-mono">{quote.code}</span> · {quote.projectName}</p>
        <div className="flex items-start gap-4">
          <div className="flex-1 min-w-0">
            <h1 className="page-title"><Link href={`/app/suppliers/${quote.supplierId}`} className="hover:underline underline-offset-4">{quote.supplier}</Link></h1>
            <p className="text-sm text-ink-secondary mt-1.5">
              Quotation <span className="font-mono">{quotationNo(quote.number)}</span>{quoteChecks.includes("reference") && <Check />} · {day(quote.date)}
              {quote.validUntil && <> · valid until {day(quote.validUntil)}{quoteChecks.includes("validUntil") && <Check />}</>} · {SOURCE_LABEL[quote.source]}
              {quote.emailId && perms.quotes.canView && <> · <Link href={`/app/inbox/${quote.emailId}`} className="underline underline-offset-4" data-quote-email>See the email</Link></>}
              {quote.rfqId && data.rfq && <> · for <Link href={`/app/projects/${id}/quotes/requests/${quote.rfqId}`} className="underline underline-offset-4">{requestName(data.rfq.number)}</Link></>}
            </p>
          </div>
          <span className={QUOTE_STATUS[quote.status].pill} data-quote-status={quote.status}>{QUOTE_STATUS[quote.status].label}</span>
        </div>
      </div>
      <Notice error={sp.error ? ERR[sp.error] ?? "Something went wrong." : undefined} ok={sp.ok ? OK[sp.ok] : undefined} />
      {marked > 0 && (
        <p className="text-sm text-ink-secondary" data-check-summary>
          The AI read this quotation from their {quote.source === "email_ai" ? "email" : "file"}. Compare {marked === 1 ? "the value" : `the ${marked} values`} marked{" "}
          <span className="pill pill-yellow h-[18px] text-[11px] align-middle">Check</span> with what they sent before you accept
          {perms.quotes.canEdit && quote.rfqId ? <>, and <Link href={`/app/projects/${id}/quotes/${qid}/edit`} className="underline underline-offset-4">correct the quotation</Link> where needed.</> : "."}
        </p>
      )}

      <section className="rounded-[24px] bg-surface border border-hairline shadow-card overflow-x-auto">
        <table className="w-full text-sm min-w-[760px]" data-quote-lines>
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-[0.12em] text-ink-muted whitespace-nowrap">
              <th className="px-5 py-3 font-normal">Product</th><th className="px-3 py-3 font-normal text-right">Qty</th>
              {seeCost && <th className="px-3 py-3 font-normal text-right">Their last price</th>}<th className="px-3 py-3 font-normal text-right">{seeCost ? "This quotation" : "Unit price"}</th>{seeCost && <th className="px-3 py-3 font-normal text-right">Change</th>}<th className="px-3 py-3 font-normal text-right">Total</th>
              <th className="px-3 py-3 font-normal">Lead time</th><th className="px-3 py-3 font-normal">Availability</th>{col && <th className="px-5 py-3 font-normal text-right"><span className="sr-only">Accept</span></th>}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <Fragment key={l.id}>
              <tr className="border-t border-hairline align-top" data-line={l.linkId}>
                <td className="px-5 py-3">
                  <div className="flex items-start gap-3">
                    <span className="relative h-11 w-11 shrink-0 rounded-[10px] bg-matte overflow-hidden">
                      {l.image && <Image src={l.image} alt="" fill sizes="44px" className="object-contain p-1 mix-blend-multiply" />}
                    </span>
                    <span className="min-w-0">
                      <span className="block">{l.title}</span>
                      {l.sku && <span className="block text-xs text-ink-muted font-mono">{l.sku}</span>}
                      {l.note && <span className="block text-xs text-ink-secondary mt-1 whitespace-pre-line">{l.note}</span>}
                      {seeCost && got(l.cardId).length > 0 && (
                        <label className="block text-xs mt-1.5 underline underline-offset-4 cursor-pointer w-fit whitespace-nowrap" data-earlier-toggle>
                          <input type="checkbox" className="peer sr-only" data-earlier-open />
                          <span className="peer-checked:hidden">{plural(got(l.cardId).length, "earlier quotation", "earlier quotations")}</span>
                          <span className="hidden peer-checked:inline">Hide {plural(got(l.cardId).length, "earlier quotation", "earlier quotations")}</span>
                        </label>
                      )}
                      {quote.status === "confirmed" && !l.rejectedAt && (
                        <span className="block text-xs mt-1 text-ink-muted" data-use={l.winning ? "in-use" : "newer"}>{l.winning ? "This price is in use on the project." : "A newer quotation is in use for this product."}</span>
                      )}
                    </span>
                  </div>
                </td>
                <td className="px-3 py-3 text-right num">{Number(qtyOf(l.linkId, l.linkQty))}</td>
                {seeCost && (
                  <td className="px-3 py-3 text-right num whitespace-nowrap" data-earlier title={earlier(l.cardId).map((b) => `${formatMoney(b.price, b.currency)} on ${dayText(b.date)}`).join("\n") || undefined}>
                    {last(l.cardId) ? <>{formatMoney(last(l.cardId)!.price, last(l.cardId)!.currency)}<span className="block text-xs text-ink-muted">{dayText(last(l.cardId)!.date)}</span></> : <span className="text-ink-muted">First quotation</span>}
                  </td>
                )}
                <td className="px-3 py-3 text-right num whitespace-nowrap font-semibold">{formatMoney(l.price, l.currency)}{flagged(l.id, "price") && <Check />}</td>
                {seeCost && <td className="px-3 py-3 text-right num whitespace-nowrap" data-change>{change(l.cardId, l.price, l.currency)}</td>}
                <td className="px-3 py-3 text-right num">{formatMoney(lineTotal(l.price, qtyOf(l.linkId, l.linkQty)), l.currency)}</td>
                <td className="px-3 py-3 text-ink-secondary">{l.lead ?? "Not given"}{flagged(l.id, "lead") && <Check />}</td>
                <td className="px-3 py-3 whitespace-nowrap"><span className={FINISH[l.finish].pill}>{FINISH[l.finish].label}</span>{flagged(l.id, "finish") && <Check />}</td>
                {col && (
                  <td className="px-5 py-2 text-right whitespace-nowrap">
                    {l.acceptedAt ? <span className="pill pill-approved" data-line-accepted>Accepted</span>
                      : l.rejectedAt ? <span className="pill pill-rejected" data-line-rejected>Rejected</span> : can ? (
                      <span className="inline-flex gap-2">
                        <form action={acceptLineAction}>
                          <input type="hidden" name="projectId" value={id} /><input type="hidden" name="quoteId" value={qid} /><input type="hidden" name="linkId" value={l.linkId} />
                          <button className="btn-quiet border border-hairline" data-accept-line>Accept</button>
                        </form>
                        <form action={declineQuoteAction}>
                          <input type="hidden" name="projectId" value={id} /><input type="hidden" name="quoteId" value={qid} /><input type="hidden" name="linkId" value={l.linkId} />
                          <button className="btn-quiet border border-hairline" style={{ color: "#93291B" }} data-reject-line>Reject</button>
                        </form>
                      </span>
                    ) : null}
                  </td>
                )}
              </tr>
              {seeCost && got(l.cardId).length > 0 && (
                <tr className="hidden [tr:has([data-earlier-open]:checked)+&]:table-row" data-earlier-rows>
                  <td colSpan={12} className="px-5 pb-4 pt-0">
                    <ul className="rounded-[12px] bg-[#F3EEE7] divide-y divide-[var(--border-hairline)] text-sm">
                      {got(l.cardId).map((h) => (
                        <li key={h.id} className="grid grid-cols-[120px_1fr_110px_120px_104px] items-center gap-4 px-4 py-2">
                          <span className="text-ink-muted num whitespace-nowrap">{dayText(h.date)}</span>
                          <Link href={`/app/projects/${h.projectId}/quotes/${h.quoteId}`} className="truncate hover:underline underline-offset-4">{h.supplier}</Link>
                          <span className="text-ink-muted font-mono text-xs">{h.code}</span>
                          <span className="text-right num whitespace-nowrap">{formatMoney(h.price, h.currency)}</span>
                          <span><span className={`${outcome(h).pill} whitespace-nowrap`}>{outcome(h).label}</span></span>
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              )}
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            {[...totals.entries()].map(([cur, sum]) => (
              <tr key={cur} className="border-t border-hairline">
                <td className="px-5 py-3 text-ink-muted" colSpan={seeCost ? 5 : 3}>Total in {cur}{quoteChecks.includes("currency") && <Check />}</td>
                <td className="px-3 py-3 text-right num font-medium" data-total={cur}>{formatMoney(sum.toFixed(2), cur)}</td>
                <td colSpan={col ? 3 : 2} />
              </tr>
            ))}
          </tfoot>
        </table>
        {unpriced.length > 0 && (
          <p className="px-5 py-3 border-t border-hairline text-xs text-ink-muted" data-unpriced>Not priced: {unpriced.map((u) => u.title).join(", ")}.</p>
        )}
      </section>

      <div className="grid gap-6 md:grid-cols-2 items-start">
        <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-5 space-y-3">
          <h2 className="section-title">Notes and file</h2>
          {quote.notes ? <p className="text-sm text-ink-secondary whitespace-pre-line" data-quote-notes>{quote.notes}</p> : <p className="text-sm text-ink-muted">No notes.</p>}
          {quote.hasFile ? <a href={`/api/quotes/${quote.id}/file`} target="_blank" rel="noopener" className="btn-quiet border border-hairline inline-flex" data-quote-file>Open their file</a>
            : <p className="text-xs text-ink-muted">No file attached.</p>}
        </section>

        <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-5 space-y-4">
          <h2 className="section-title">Decision</h2>
          {quote.status === "confirmed" ? (
            <p className="text-sm text-ink-secondary">{quote.confirmedBy ? `Accepted by ${quote.confirmedBy}` : "The prices were filled in by themselves when the quotation came"}{quote.confirmedAt && <> on <LocalTime iso={quote.confirmedAt.toISOString()} /></>}.</p>
          ) : quote.status === "rejected" ? (
            <p className="text-sm text-ink-secondary">Rejected. Its prices never reached the project.</p>
          ) : (
            <>
              <p className="text-sm text-ink-secondary">
                Accepting puts these prices, lead times and availability on the project&apos;s products, and works out the client prices again unless one is set by hand.
                When products have more than one accepted quotation, the newest one is used. Each product can also be accepted or rejected by itself, in its line above.
              </p>
              {quote.projectStatus !== "active" ? <p className="text-xs text-ink-muted">Quotations can only be accepted while the project is active.</p>
                : perms.quotes.canApprove ? (
                  <div className="flex flex-wrap gap-2">
                    <form action={confirmQuoteAction}>
                      <input type="hidden" name="projectId" value={id} /><input type="hidden" name="quoteId" value={qid} />
                      <button className="btn-primary" data-confirm>{taken ? `Accept the other ${open}` : lines.length > 1 ? `Accept all ${lines.length}` : "Accept quotation"}</button>
                    </form>
                    <form action={declineQuoteAction}>
                      <input type="hidden" name="projectId" value={id} /><input type="hidden" name="quoteId" value={qid} />
                      <button className="btn-quiet border border-hairline" style={{ minHeight: 40, color: "#93291B" }} data-decline>{taken ? `Reject the other ${open}` : "Reject the offer"}</button>
                    </form>
                    {perms.quotes.canEdit && quote.rfqId && <Link href={`/app/projects/${id}/quotes/${qid}/edit`} className="btn-quiet border border-hairline" style={{ minHeight: 40 }}>Correct it</Link>}
                  </div>
                ) : <p className="text-xs text-ink-muted">Someone with permission to accept quotations accepts it.</p>}
              {draft && quote.source === "supplier_portal" && <p className="text-xs text-ink-muted">The supplier can still change their answer until you accept it.</p>}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
