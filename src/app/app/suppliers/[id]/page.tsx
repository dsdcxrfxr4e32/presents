import Image from "next/image";
import { IconBack } from "@/components/icons";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { Notice } from "@/components/auth-card";
import { LocalTime } from "@/components/local-time";
import { getPermissions } from "@/lib/access";
import { formatMoney } from "@/lib/money";
import { RFQ_STATUS } from "@/lib/quotes";
import { requireSession } from "@/lib/session";
import { SUPPLIER_ERRORS } from "@/lib/suppliers";
import { setSupplierArchived } from "../actions";
import { SupplierLine } from "../supplier-line";
import { quotationNo, requestName, requestNo } from "@/lib/request-name";

export const metadata = { title: "Supplier · presents.design" };

const OK: Record<string, string> = { created: "Supplier added.", saved: "Changes saved.", archived: "Supplier archived. Its requests and quotations stay on record.", restored: "Supplier restored." };

export default async function SupplierPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);
  const canEdit = perms.capture.canEdit || perms.rfq.canEdit || perms.rfq.canCreate;
  const canDelete = perms.capture.canDelete || perms.rfq.canDelete;
  // Requests and quotes carry trade prices: only people with access to quotes see them.
  const canSeeQuotes = perms.quotes.canView || perms.rfq.canView;

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [sup] = await tx.select().from(schema.suppliers).where(eq(schema.suppliers.id, id)).limit(1);
    if (!sup) return null;
    const c = schema.productCards;
    const products = await tx.select({ id: c.id, title: c.title, brand: c.brand, image: c.primaryImageBlobUrl, trade: c.tradePrice, currency: c.currency })
      .from(c).where(and(eq(c.supplierId, id), eq(c.status, "active"))).orderBy(asc(c.title)).limit(48);
    const r = schema.rfqs;
    const requests = !canSeeQuotes ? [] : await tx.select({ id: r.id, number: r.rfqNumber, status: r.status, sentAt: r.sentAt, createdAt: r.createdAt, projectId: r.projectId, code: schema.projects.projectCode, project: schema.projects.name })
      .from(r).innerJoin(schema.projects, eq(schema.projects.id, r.projectId)).where(eq(r.supplierId, id)).orderBy(desc(r.createdAt)).limit(50);
    const itemCounts = requests.length ? await tx.select({ rfqId: schema.rfqItems.rfqId, n: count() }).from(schema.rfqItems)
      .where(inArray(schema.rfqItems.rfqId, requests.map((x) => x.id))).groupBy(schema.rfqItems.rfqId) : [];
    const q = schema.quotes;
    const quotes = !canSeeQuotes ? [] : await tx.select({ id: q.id, number: q.quoteNumber, date: q.quoteDate, projectId: q.projectId, code: schema.projects.projectCode, project: schema.projects.name })
      .from(q).innerJoin(schema.projects, eq(schema.projects.id, q.projectId))
      .where(and(eq(q.supplierId, id), eq(q.status, "confirmed"))).orderBy(asc(schema.projects.projectCode), desc(q.quoteDate), desc(q.confirmedAt));
    const lines = quotes.length ? await tx.select({ quoteId: schema.quoteLines.quoteId, title: schema.projectLinks.snapshotTitle, price: schema.quoteLines.unitTradePrice, currency: schema.quoteLines.currency, lead: schema.quoteLines.leadTimeText, finish: schema.quoteLines.finishStatus, winning: schema.quoteLines.isWinningLine })
      .from(schema.quoteLines).innerJoin(schema.projectLinks, eq(schema.projectLinks.id, schema.quoteLines.projectLinkId))
      .where(inArray(schema.quoteLines.quoteId, quotes.map((x) => x.id))) : [];
    return { sup, products, requests, itemCounts, quotes, lines };
  });
  if (!data) notFound();
  const { sup } = data;
  const archived = !!sup.deletedAt;
  const byProject = new Map<string, typeof data.quotes>();
  for (const qt of data.quotes) byProject.set(qt.projectId, [...(byProject.get(qt.projectId) ?? []), qt]);

  return (
    <div className="max-w-[1180px] mx-auto space-y-6">
      <Link href={archived ? "/app/suppliers?view=archived" : "/app/suppliers"} className="text-xs text-ink-muted hover:text-ink"><IconBack /> Suppliers</Link>
      <div className="flex items-start gap-4">
        <div className="flex-1 min-w-0">
          <h1 className="page-title">{sup.name}</h1>
          <p className="text-sm text-ink-secondary mt-1">
            {[sup.contactName, sup.contactEmail, sup.contactPhone].filter(Boolean).join(" · ") || "No contact details yet"}
            {sup.websiteUrl && <> · <a href={sup.websiteUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-ink">{sup.websiteUrl.replace(/^https?:\/\//, "")}</a></>}
          </p>
        </div>
        {archived && <span className="pill pill-neutral">Archived</span>}
      </div>
      <Notice error={sp.error ? SUPPLIER_ERRORS[sp.error] ?? "Something went wrong." : undefined} ok={sp.ok ? OK[sp.ok] : undefined} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] items-start">
        <div className="space-y-6 min-w-0">
          <section className="rounded-[24px] bg-surface border border-hairline shadow-card" data-supplier-quotes>
            <div className="p-5 border-b border-hairline">
              <h2 className="section-title">Quotations by project</h2>
              <p className="text-xs text-ink-muted mt-0.5">Every accepted quotation from {sup.name}. In use marks the price a project works with now.</p>
            </div>
            {byProject.size === 0 ? <p className="p-5 text-sm text-ink-secondary">No accepted quotations yet.</p> : [...byProject.values()].map((list) => (
              <div key={list[0].projectId} className="border-b border-hairline last:border-b-0">
                <p className="px-5 pt-4 text-sm"><span className="font-mono text-xs text-ink-muted mr-2">{list[0].code}</span>{list[0].project}</p>
                <ul className="px-5 pb-4 pt-2 space-y-3">
                  {list.map((qt) => (
                    <li key={qt.id}>
                      <Link href={`/app/projects/${qt.projectId}/quotes/${qt.id}`} className="text-xs text-ink-secondary hover:text-ink">
                        Quotation <span className="font-mono">{quotationNo(qt.number)}</span> · <LocalTime iso={`${qt.date}T12:00:00Z`} withTime={false} />
                      </Link>
                      <ul className="mt-1.5 space-y-1">
                        {data.lines.filter((l) => l.quoteId === qt.id).map((l, i) => (
                          <li key={i} className="flex items-center gap-3 text-sm">
                            <span className="flex-1 min-w-0 truncate">{l.title}</span>
                            <span className="text-xs text-ink-muted">{l.lead ?? ""}</span>
                            <span className={`pill pill-${l.finish === "green" ? "green" : l.finish === "red" ? "red" : "yellow"}`}>{FINISH_SHORT[l.finish]}</span>
                            <span className={`num w-[110px] text-right ${l.winning ? "font-medium" : "text-ink-secondary"}`}>{formatMoney(l.price, l.currency)}</span>
                            {l.winning && <span className="pill pill-green">In use</span>}
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>

          <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
            <div className="p-5 border-b border-hairline flex items-baseline justify-between">
              <h2 className="section-title">Quotation requests</h2>
              <span className="text-xs text-ink-muted num">{data.requests.length}</span>
            </div>
            {data.requests.length === 0 ? <p className="p-5 text-sm text-ink-secondary">No quotation requests sent to {sup.name} yet. Send one from a project&apos;s Quotations.</p> : (
              <ul className="divide-y divide-[var(--border-hairline)]">
                {data.requests.map((r) => (
                  <li key={r.id}>
                    <Link href={`/app/projects/${r.projectId}/quotes/requests/${r.id}`} className="px-5 py-3 flex items-center gap-3 hover:bg-hover">
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm"><span className="text-xs mr-2">{requestName(r.number)}</span>{r.project}</span>
                        <span className="block text-xs text-ink-muted num">
                          {plural(data.itemCounts.find((x) => x.rfqId === r.id)?.n ?? 0, "product", "products")} · {r.sentAt ? <>sent <LocalTime iso={r.sentAt.toISOString()} withTime={false} /></> : "not sent yet"}
                        </span>
                      </span>
                      <span className={RFQ_STATUS[r.status].pill}>{RFQ_STATUS[r.status].label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
            <div className="p-5 border-b border-hairline flex items-baseline justify-between">
              <h2 className="section-title">Products</h2>
              <span className="text-xs text-ink-muted num">{data.products.length}</span>
            </div>
            {data.products.length === 0 ? <p className="p-5 text-sm text-ink-secondary">No library products name {sup.name} as their supplier yet.</p> : (
              <ul className="divide-y divide-[var(--border-hairline)]">
                {data.products.map((p) => (
                  <li key={p.id}>
                    <Link href={`/app/library/${p.id}`} className="px-5 py-2.5 flex items-center gap-3 hover:bg-hover">
                      <span className="relative h-11 w-11 shrink-0 rounded-[10px] bg-matte overflow-hidden">
                        {p.image && <Image src={p.image} alt="" fill sizes="44px" className="object-contain p-1 mix-blend-multiply" />}
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm truncate">{p.title}</span>
                        <span className="block text-xs text-ink-muted truncate">{p.brand ?? "Brand not set"}</span>
                      </span>
                      <span className="text-sm num text-ink-secondary">{p.trade ? formatMoney(p.trade, p.currency) : ""}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-6">
          <h2 className="section-title">Details</h2>
          {canEdit ? (
            <dl className="mt-4 -mx-6 divide-y divide-[var(--border-hairline)] border-y border-hairline text-sm" data-supplier-lines>
              <SupplierLine id={sup.id} field="name" label="Company name" raw={sup.name}>{sup.name}</SupplierLine>
              <SupplierLine id={sup.id} field="contactName" label="Contact person" raw={sup.contactName ?? ""}>{sup.contactName}</SupplierLine>
              <SupplierLine id={sup.id} field="contactEmail" label="Email for quotations" raw={sup.contactEmail ?? ""}>{sup.contactEmail}</SupplierLine>
              <SupplierLine id={sup.id} field="contactPhone" label="Phone" raw={sup.contactPhone ?? ""}>{sup.contactPhone && <span className="num">{sup.contactPhone}</span>}</SupplierLine>
              <SupplierLine id={sup.id} field="websiteUrl" label="Website" raw={sup.websiteUrl ?? ""}>{sup.websiteUrl && <a href={sup.websiteUrl} target="_blank" rel="noreferrer" className="underline underline-offset-4">{sup.websiteUrl.replace(/^https?:\/\//, "")}</a>}</SupplierLine>
              <SupplierLine id={sup.id} field="notes" label="Notes for your team" raw={sup.notes ?? ""} long>{sup.notes && <span className="whitespace-pre-line">{sup.notes}</span>}</SupplierLine>
            </dl>
          ) : (
            <dl className="mt-4 space-y-2 text-sm">
              {([["Contact", sup.contactName], ["Email", sup.contactEmail], ["Phone", sup.contactPhone], ["Notes", sup.notes]] as const).map(([k, v]) => (
                <div key={k} className="grid grid-cols-[96px_1fr] gap-3"><dt className="text-ink-muted">{k}</dt><dd className="whitespace-pre-line">{v ?? "Not set"}</dd></div>
              ))}
            </dl>
          )}
          {canDelete && (
            <form action={setSupplierArchived} className="mt-5 flex items-center gap-3">
              <input type="hidden" name="id" value={sup.id} /><input type="hidden" name="archive" value={archived ? "0" : "1"} />
              <p className="flex-1 text-xs text-ink-muted">{archived ? "Bring it back into the pickers." : "Archiving hides it from pickers. Requests and quotations stay on record."}</p>
              <button className="btn-quiet">{archived ? "Restore supplier" : "Archive supplier"}</button>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const FINISH_SHORT = { green: "Available", yellow: "Conditional", red: "Unavailable" } as const;
