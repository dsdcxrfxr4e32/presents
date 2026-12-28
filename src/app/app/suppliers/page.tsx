import Link from "next/link";
import { and, asc, count, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import { Notice } from "@/components/auth-card";
import { getPermissions } from "@/lib/access";
import { requireSession } from "@/lib/session";
import { SUPPLIER_ERRORS } from "@/lib/suppliers";
import { createSupplier } from "./actions";
import { SupplierFieldset } from "./supplier-fields";

export const metadata = { title: "Suppliers · presents.design" };

/** Spec 6.7: the studio's master list of suppliers, with their quote history one click away. */
export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ view?: string; q?: string; error?: string }> }) {
  const sp = await searchParams;
  const archived = sp.view === "archived";
  const q = (sp.q ?? "").trim().toLowerCase();
  const s = await requireSession();
  const perms = await getPermissions(s);
  const canEdit = perms.capture.canEdit || perms.rfq.canEdit || perms.rfq.canCreate;

  const { rows, products, requests, quotes, archivedCount } = await withTenantContext(s.firm.id, async (tx) => {
    const t = schema.suppliers;
    const rows = await tx.select().from(t).where(archived ? isNotNull(t.deletedAt) : isNull(t.deletedAt)).orderBy(asc(t.name));
    const ids = rows.map((r) => r.id);
    const by = async <T extends { supplierId: string | null; n: number }>(p: Promise<T[]>) => new Map((await p).map((x) => [x.supplierId, x.n]));
    return {
      rows,
      products: ids.length ? await by(tx.select({ supplierId: schema.productCards.supplierId, n: count() }).from(schema.productCards)
        .where(and(inArray(schema.productCards.supplierId, ids), eq(schema.productCards.status, "active"))).groupBy(schema.productCards.supplierId)) : new Map(),
      requests: ids.length ? await by(tx.select({ supplierId: schema.rfqs.supplierId, n: count() }).from(schema.rfqs)
        .where(and(inArray(schema.rfqs.supplierId, ids), inArray(schema.rfqs.status, ["draft", "sent"]))).groupBy(schema.rfqs.supplierId)) : new Map(),
      quotes: ids.length ? await by(tx.select({ supplierId: schema.quotes.supplierId, n: count() }).from(schema.quotes)
        .where(and(inArray(schema.quotes.supplierId, ids), eq(schema.quotes.status, "confirmed"))).groupBy(schema.quotes.supplierId)) : new Map(),
      archivedCount: archived ? 0 : (await tx.select({ n: count() }).from(t).where(isNotNull(t.deletedAt)))[0].n,
    };
  });
  const shown = q ? rows.filter((r) => [r.name, r.contactName, r.contactEmail, r.websiteUrl].some((v) => v?.toLowerCase().includes(q))) : rows;

  return (
    <div className="max-w-[1180px] mx-auto space-y-6">
      <div className="flex items-end gap-4">
        <div className="flex-1">
          <h1 className="page-title">{archived ? "Archived suppliers" : "Suppliers"}</h1>
          <p className="text-sm text-ink-secondary mt-1">
            {archived ? "Hidden from pickers. Their requests and quotations stay on record." : "Everyone you buy from, with the products, quotation requests and quotations that belong to them."}
          </p>
        </div>
        <Link href={archived ? "/app/suppliers" : "/app/suppliers?view=archived"} className="text-sm text-ink-secondary hover:text-ink underline underline-offset-4">
          {archived ? "Back to suppliers" : `Archived (${archivedCount})`}
        </Link>
      </div>
      <Notice error={sp.error ? SUPPLIER_ERRORS[sp.error] ?? "Something went wrong." : undefined} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)] items-start">
        <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
          <form className="p-4 border-b border-hairline" action="/app/suppliers">
            {archived && <input type="hidden" name="view" value="archived" />}
            <input className="input" name="q" defaultValue={sp.q ?? ""} placeholder="Find a supplier by name, contact or email" aria-label="Find a supplier" />
          </form>
          {shown.length === 0 ? (
            <p className="p-6 text-sm text-ink-secondary">
              {q ? "No supplier matches that search." : archived ? "No archived suppliers." : "No suppliers yet. Add one here. A supplier you type on a project's list is added by itself."}
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border-hairline)]" data-supplier-list>
              {shown.map((r) => {
                const open = requests.get(r.id) ?? 0;
                return (
                  <li key={r.id}>
                    <Link href={`/app/suppliers/${r.id}`} className="px-5 py-3.5 flex items-center gap-4 hover:bg-hover" data-supplier={r.id}>
                      <span className="h-9 w-9 shrink-0 rounded-full bg-subtle grid place-items-center font-display text-[17px]">{r.name.slice(0, 1).toUpperCase()}</span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-medium truncate">{r.name}</span>
                        <span className="block text-xs text-ink-muted truncate">
                          {[r.contactName, r.contactEmail ?? "No email yet"].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      <span className="hidden sm:flex gap-5 text-xs text-ink-secondary num">
                        <span>{products.get(r.id) ?? 0} products</span>
                        <span>{quotes.get(r.id) ?? 0} quotations</span>
                      </span>
                      {open > 0 && <span className="pill pill-yellow num">{open} open {open === 1 ? "request" : "requests"}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {!archived && canEdit && (
          <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-6">
            <h2 className="section-title">Add a supplier</h2>
            <p className="text-xs text-ink-muted mt-1 mb-5">The email is where quotation requests go.</p>
            <form action={createSupplier} className="space-y-5">
              <SupplierFieldset />
              <div className="flex justify-end"><button className="btn-primary">Add supplier</button></div>
            </form>
          </section>
        )}
      </div>
    </div>
  );
}
