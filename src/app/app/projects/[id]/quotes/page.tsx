import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, count, desc, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { LocalTime } from "@/components/local-time";
import { IconBack } from "@/components/icons";
import { getPermissions } from "@/lib/access";
import { formatMoney } from "@/lib/money";
import { FINISH, QUOTE_STATUS, RFQ_STATUS } from "@/lib/quotes";
import { requireSession } from "@/lib/session";

export const metadata = { title: "Quotes · presents.design" };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const day = (d: string) => <LocalTime iso={`${d}T12:00:00Z`} withTime={false} />;

/** The project's quote requests, the quotes that came back, and every product's quotes side by side (spec 4.5, 4.6). */
export default async function QuotesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);
  const canView = perms.quotes.canView || perms.rfq.canView;

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [p] = await tx.select({ id: schema.projects.id, name: schema.projects.name, code: schema.projects.projectCode, status: schema.projects.status, clientName: schema.projects.clientName })
      .from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
    if (!p) return null;
    if (!canView) return { p, rfqs: [], counts: [], quotes: [], lines: [] };
    const r = schema.rfqs;
    const rfqs = await tx.select({ id: r.id, number: r.rfqNumber, status: r.status, mode: r.sendMode, sentAt: r.sentAt, createdAt: r.createdAt, supplier: schema.suppliers.name })
      .from(r).innerJoin(schema.suppliers, eq(schema.suppliers.id, r.supplierId)).where(eq(r.projectId, id)).orderBy(desc(r.createdAt));
    const counts = rfqs.length ? await tx.select({ rfqId: schema.rfqItems.rfqId, n: count() }).from(schema.rfqItems)
      .where(inArray(schema.rfqItems.rfqId, rfqs.map((x) => x.id))).groupBy(schema.rfqItems.rfqId) : [];
    const q = schema.quotes;
    const quotes = await tx.select({ id: q.id, number: q.quoteNumber, date: q.quoteDate, status: q.status, source: q.sourceChannel, supplier: schema.suppliers.name, updatedAt: q.updatedAt })
      .from(q).innerJoin(schema.suppliers, eq(schema.suppliers.id, q.supplierId)).where(eq(q.projectId, id)).orderBy(desc(q.quoteDate), desc(q.updatedAt));
    const l = schema.quoteLines, L = schema.projectLinks;
    const lines = await tx.select({
      id: l.id, quoteId: l.quoteId, linkId: l.projectLinkId, price: l.unitTradePrice, currency: l.currency, lead: l.leadTimeText, finish: l.finishStatus,
      winning: l.isWinningLine, title: L.snapshotTitle, sku: L.snapshotSkuCode, image: L.snapshotImageBlobUrl, qty: L.quantity,
      inUse: L.activeQuoteLineId, status: q.status, date: q.quoteDate, number: q.quoteNumber, supplier: schema.suppliers.name,
    }).from(l).innerJoin(q, eq(q.id, l.quoteId)).innerJoin(L, eq(L.id, l.projectLinkId)).innerJoin(schema.suppliers, eq(schema.suppliers.id, q.supplierId))
      .where(and(eq(q.projectId, id), ne(q.status, "rejected"), ne(q.status, "superseded"))).orderBy(desc(q.quoteDate), desc(q.confirmedAt));
    return { p, rfqs, counts, quotes, lines };
  });
  if (!data) notFound();
  const { p, rfqs, quotes, lines } = data;
  const canRequest = perms.rfq.canCreate && p.status === "active";
  const toReview = quotes.filter((x) => x.status === "draft_ai_review");
  const declined = quotes.filter((x) => x.status === "rejected");

  const products = new Map<string, typeof lines>();
  for (const x of lines) products.set(x.linkId, [...(products.get(x.linkId) ?? []), x]);
  const rank = (x: (typeof lines)[number]) => (x.winning ? 0 : x.status === "confirmed" ? 1 : 2);
  const compared = [...products.values()]
    .map((ls) => ls.sort((a, b) => rank(a) - rank(b)))
    .sort((a, b) => a[0].title.localeCompare(b[0].title));

  return (
    <div className="-m-4 md:-m-8" data-quotes-view>
      {/* The board's own top, so Quotations reads as a third view beside Board and List and never as a page of its own
          (founder, 28 Dec 2026: "Quotations opens as a page on its own, and it's very confusing"). */}
      <header className="min-h-14 md:h-[76px] border-b border-hairline bg-surface/80 px-3 md:px-4 py-2 md:py-0 flex flex-wrap md:flex-nowrap items-center gap-x-4 gap-y-2">
        <div className="basis-full md:basis-0 flex-1 min-w-0 flex items-center gap-2.5">
          <Link href={`/app/projects/${p.id}`} aria-label="Back to the project"
            className="h-10 w-10 shrink-0 grid place-items-center rounded-[8px] text-[22px] leading-none text-ink-secondary hover:bg-hover hover:text-ink"><IconBack /></Link>
          <h1 className="font-display text-[28px] md:text-[38px] leading-[1.2] truncate">{p.name}</h1>
          <span className="font-mono text-[14px] text-ink-muted shrink-0">{p.code}</span>
        </div>
        <div role="tablist" aria-label="Board view" data-quotes-switch className="shrink-0 rounded-[10px] bg-subtle border border-hairline p-0.5 flex">
          <Link href={`/app/projects/${p.id}/board`} className="h-8 px-3.5 rounded-[8px] text-[13px] font-medium text-ink-secondary hover:text-ink inline-flex items-center">Board</Link>
          <Link href={`/app/projects/${p.id}/board?view=list`} className="h-8 px-3.5 rounded-[8px] text-[13px] font-medium text-ink-secondary hover:text-ink inline-flex items-center">List</Link>
          <span aria-current="page" className="h-8 px-3.5 rounded-[8px] text-[13px] font-medium bg-surface text-ink shadow-card inline-flex items-center">Quotations</span>
        </div>
        {/* As wide as the board's three buttons, so the switch keeps its place between the views. */}
        <div className="flex-1 md:flex-none md:w-[244px] min-w-0 flex items-center justify-end gap-2 whitespace-nowrap">
          {canRequest && <Link href={`/app/projects/${p.id}/quotes/new`} className="btn-quiet" data-request-top>+ Request quotes</Link>}
        </div>
      </header>
      <div className="max-w-[1180px] mx-auto space-y-6 p-4 md:p-8">

      {!canView ? (
        <p className="text-sm text-ink-secondary">Your admin hasn&apos;t given you access to quotes.</p>
      ) : (
        <>
          {toReview.length > 0 && (
            <section className="rounded-[24px] bg-surface border border-hairline shadow-card" data-to-review>
              <div className="p-5 border-b border-hairline">
                <h2 className="section-title">To review</h2>
                <p className="text-xs text-ink-muted mt-0.5">Check each quote, then confirm it to put its prices on the products.</p>
              </div>
              <ul className="divide-y divide-[var(--border-hairline)]">
                {toReview.map((x) => (
                  <li key={x.id}>
                    <Link href={`/app/projects/${p.id}/quotes/${x.id}`} className="px-5 py-3.5 flex items-center gap-4 hover:bg-hover">
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm">{x.supplier}</span>
                        <span className="block text-xs text-ink-muted num">Quote <span className="font-mono">{x.number}</span> · {day(x.date)} · {plural(lines.filter((l) => l.quoteId === x.id).length, "product", "products")}</span>
                      </span>
                      <span className={QUOTE_STATUS[x.status].pill}>{QUOTE_STATUS[x.status].label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="rounded-[24px] bg-surface border border-hairline shadow-card" data-compare>
            <div className="p-5 border-b border-hairline">
              <h2 className="section-title">Compare</h2>
              <p className="text-xs text-ink-muted mt-0.5">Every quote for each product, side by side. The newest confirmed quote sets the price the project uses.</p>
            </div>
            {compared.length === 0 ? (
              <p className="p-5 text-sm text-ink-secondary">Quotes appear here as suppliers answer.</p>
            ) : compared.map((ls) => {
              const first = ls[0];
              const low = new Map<string, number>();
              for (const x of ls) low.set(x.currency, Math.min(low.get(x.currency) ?? Infinity, Number(x.price)));
              return (
                <div key={first.linkId} className="border-b border-hairline last:border-b-0 px-5 py-4" data-compare-product={first.linkId}>
                  <div className="flex items-center gap-3">
                    <span className="relative h-11 w-11 shrink-0 rounded-[10px] bg-matte overflow-hidden">
                      {first.image && <Image src={first.image} alt="" fill sizes="44px" className="object-contain p-1 mix-blend-multiply" />}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm truncate">{first.title}</p>
                      <p className="text-xs text-ink-muted truncate">{first.sku ? <span className="font-mono">{first.sku} · </span> : null}<span className="num">Quantity {Number(first.qty)}</span></p>
                    </div>
                  </div>
                  <table className="mt-3 w-full text-sm table-fixed">
                    <colgroup><col className="w-[30%]" /><col className="w-[15%]" /><col className="w-[22%]" /><col className="w-[17%]" /><col className="w-[16%]" /></colgroup>
                    <tbody>
                      {ls.map((x) => (
                        <tr key={x.id} className="border-t border-hairline" data-line={x.id}>
                          <td className="py-2 pr-3">
                            <Link href={`/app/projects/${p.id}/quotes/${x.quoteId}`} className="hover:underline underline-offset-4">{x.supplier}</Link>
                            <span className="block text-xs text-ink-muted num">{day(x.date)}</span>
                          </td>
                          <td className="py-2 pr-3 text-right num">
                            {formatMoney(x.price, x.currency)}
                            {ls.length > 1 && Number(x.price) === low.get(x.currency) && <span className="block text-[11px] text-ink-muted">Lowest</span>}
                          </td>
                          <td className="py-2 pr-3 text-xs text-ink-secondary">{x.lead ?? "No lead time given"}</td>
                          <td className="py-2 pr-3"><span className={FINISH[x.finish].pill}>{FINISH[x.finish].label}</span></td>
                          <td className="py-2 text-right whitespace-nowrap">
                            {x.winning ? <span className="pill pill-green" data-in-use>In use</span>
                              : <span className={QUOTE_STATUS[x.status].pill}>{QUOTE_STATUS[x.status].label}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })}
          </section>

          <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
            <div className="p-5 border-b border-hairline flex items-center gap-4">
              <div className="flex-1">
                <h2 className="section-title">Quote requests</h2>
                <p className="text-xs text-ink-muted mt-0.5">Each supplier gets a private link on your studio&apos;s address to send prices, lead times and availability.</p>
              </div>
              {canRequest && <Link href={`/app/projects/${p.id}/quotes/new`} className="btn-primary">Request quotes</Link>}
            </div>
            {p.status === "upcoming" && perms.rfq.canCreate && (
              <p className="px-5 pt-4 text-xs text-ink-muted">Quote requests open once the project is active. Change its status on the Overview tab.</p>
            )}
            {rfqs.length === 0 ? (
              <p className="p-5 text-sm text-ink-secondary">No quote requests yet.{canRequest ? " Choose products from this project and each supplier gets a request with only their products." : ""}</p>
            ) : (
              <ul className="divide-y divide-[var(--border-hairline)]">
                {rfqs.map((r) => (
                  <li key={r.id}>
                    <Link href={`/app/projects/${p.id}/quotes/requests/${r.id}`} className="px-5 py-3.5 flex items-center gap-4 hover:bg-hover" data-rfq={r.id}>
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm">{r.supplier}</span>
                        <span className="block text-xs text-ink-muted num">
                          <span className="font-mono">{r.number}</span> · {plural(data.counts.find((c) => c.rfqId === r.id)?.n ?? 0, "product", "products")} ·{" "}
                          {r.sentAt ? <>sent <LocalTime iso={r.sentAt.toISOString()} withTime={false} /></> : <>made <LocalTime iso={r.createdAt.toISOString()} withTime={false} /></>}
                        </span>
                      </span>
                      <span className={RFQ_STATUS[r.status].pill}>{RFQ_STATUS[r.status].label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {declined.length > 0 && (
            <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
              <div className="p-5 border-b border-hairline"><h2 className="section-title">Rejected</h2></div>
              <ul className="divide-y divide-[var(--border-hairline)]">
                {declined.map((x) => (
                  <li key={x.id}>
                    <Link href={`/app/projects/${p.id}/quotes/${x.id}`} className="px-5 py-3 flex items-center gap-4 hover:bg-hover text-sm">
                      <span className="flex-1">{x.supplier} · <span className="font-mono text-xs">{x.number}</span></span>
                      <span className="text-xs text-ink-muted num">{day(x.date)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      </div>
    </div>
  );
}
