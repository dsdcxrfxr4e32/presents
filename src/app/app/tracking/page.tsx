import Image from "next/image";
import Link from "next/link";
import { z } from "zod";
import { withTenantContext } from "@/db";
import { TodayInput } from "@/components/dates";
import { ExportLink } from "@/components/export-link";
import { Submit } from "@/components/submit";
import { getPermissions } from "@/lib/access";
import { WHO_ORDERS } from "@/lib/boq";
import { requireSession } from "@/lib/session";
import { DUE, filterTransit, formatDay, inTransit, isLate, matchesDue, trackingUrl, utcToday, type Due, type TransitFilter } from "@/lib/tracking";
import { markDelivered } from "./actions";

export const metadata = { title: "Tracking · presents.design" };

const UUID = z.string().uuid();

/** Product, supplier, who orders, quantity, shipped, expected delivery and the row's actions. */
const GRID = "grid grid-cols-[minmax(200px,2fr)_40px_minmax(100px,1fr)_64px_96px_112px_184px] gap-x-2 items-center";

const ERROR: Record<string, string> = {
  permission: "You don't have permission to do that. Ask your admin.",
  archived: "That project is archived, so its tracking can't change.",
  locked: "That project isn't active, so its tracking can't change yet.",
  line_missing: "That product is no longer in its project.",
  not_in_transit: "That product is no longer in transit. Its project's tracking shows where it is.",
  delivery_before_ship: "Its ship date is after today. Correct the dates on the project's tracking.",
  delivery_before_order: "Its order date is after today. Correct the dates on the project's tracking.",
};

/** Everything on its way across the studio's active projects (spec 4.9.2, the firm-wide in-transit board). */
export default async function InTransitPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const s = await requireSession();
  const perms = await getPermissions(s);

  if (!perms.tracking.canView) {
    return (
      <div className="max-w-[1180px] mx-auto space-y-2">
        <h1 className="page-title">Tracking</h1>
        <p className="text-sm text-ink-secondary">Your admin hasn&apos;t given you access to tracking.</p>
      </div>
    );
  }

  const all = await withTenantContext(s.firm.id, (tx) => inTransit(tx));
  const today = utcToday();
  const f: TransitFilter = {
    project: UUID.safeParse(sp.project).success ? sp.project : undefined,
    supplier: UUID.safeParse(sp.supplier).success ? sp.supplier : undefined,
    who: sp.who === "firm" || sp.who === "client" ? sp.who : undefined,
    due: sp.due && Object.hasOwn(DUE, sp.due) ? (sp.due as Due) : undefined,
  };
  const base = filterTransit(all, { ...f, due: undefined }, today);
  const rows = filterTransit(all, f, today);
  const projects = [...new Map(all.map((r) => [r.projectId, `${r.projectCode} · ${r.projectName}`])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const suppliers = [...new Map(all.filter((r) => r.supplierId).map((r) => [r.supplierId!, r.supplierName!])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const filtered = !!(f.project || f.supplier || f.who || f.due);

  const query = (over: Partial<Record<keyof TransitFilter, string | undefined>>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...f, ...over })) if (v) q.set(k, v);
    const str = q.toString();
    return str ? `?${str}` : "";
  };
  const kpis: Array<{ key: Due | undefined; label: string; n: number }> = [
    { key: undefined, label: "In transit", n: base.length },
    { key: "week", label: "Arriving within 7 days", n: base.filter((r) => matchesDue("week", r.deliveryDate, today)).length },
    { key: "late", label: "Delivery date passed", n: base.filter((r) => matchesDue("late", r.deliveryDate, today)).length },
    { key: "none", label: "No delivery date", n: base.filter((r) => matchesDue("none", r.deliveryDate, today)).length },
  ];
  const ok = sp.ok === "delivered" ? "Marked as delivered. The project's tracking keeps the date." : null;
  const error = sp.error ? ERROR[sp.error] ?? "That didn't work. Try again." : null;
  const hidden = (["project", "supplier", "who", "due"] as const).map((k) => f[k] ? <input key={k} type="hidden" name={k} value={f[k]} /> : null);

  return (
    <div className="max-w-[1280px] mx-auto space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex-1 min-w-[260px]">
          <h1 className="page-title">Tracking</h1>
          <p className="text-sm text-ink-secondary mt-1">Everything on its way to your active projects. Each project&apos;s Tracking tab has the full list, from order to delivery.</p>
        </div>
        {perms.tracking.canExport && rows.length > 0 && <ExportLink href={`/api/tracking/xlsx${query({})}`} />}
      </div>

      {ok && <p className="notice notice-ok" role="status" data-flash="ok">{ok}</p>}
      {error && <p className="notice" role="alert" data-flash="error">{error}</p>}

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4" data-kpis>
        {kpis.map((k) => {
          const active = f.due === k.key;
          return (
            <Link key={k.label} href={`/app/tracking${query({ due: k.key })}`} aria-current={active ? "true" : undefined}
              className={`rounded-[18px] border p-4 bg-surface hover:bg-hover ${active ? "border-ink" : "border-hairline"}`} data-kpi={k.key ?? "all"}>
              <span className="block text-xs text-ink-muted">{k.label}</span>
              <span className={`block mt-1 font-display text-[30px] leading-none num ${k.key === "late" && k.n > 0 ? "text-[var(--pill-red-ink)]" : ""}`}>{k.n}</span>
            </Link>
          );
        })}
      </div>

      <form className="flex flex-wrap items-end gap-3" data-filters>
        <label className="block">
          <span className="field-label">Project</span>
          <span className="block w-[240px]">
            <select className="input" name="project" defaultValue={f.project ?? ""}>
              <option value="">All projects</option>
              {projects.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </span>
        </label>
        <label className="block">
          <span className="field-label">Supplier</span>
          <span className="block w-[200px]">
            <select className="input" name="supplier" defaultValue={f.supplier ?? ""}>
              <option value="">All suppliers</option>
              {suppliers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </span>
        </label>
        <label className="block">
          <span className="field-label">Who orders</span>
          <span className="block w-[130px]">
            <select className="input" name="who" defaultValue={f.who ?? ""}>
              <option value="">Anyone</option>
              <option value="firm">{WHO_ORDERS.firm}</option>
              <option value="client">{WHO_ORDERS.client}</option>
            </select>
          </span>
        </label>
        <label className="block">
          <span className="field-label">Expected delivery</span>
          <span className="block w-[180px]">
            <select className="input" name="due" defaultValue={f.due ?? ""}>
              <option value="">Any time</option>
              {(Object.keys(DUE) as Due[]).map((d) => <option key={d} value={d}>{DUE[d]}</option>)}
            </select>
          </span>
        </label>
        <button className="btn-quiet">Show</button>
        {filtered && <Link href="/app/tracking" className="text-sm text-ink-secondary hover:text-ink underline underline-offset-4 pb-2.5">Clear filters</Link>}
      </form>

      {rows.length === 0 ? (
        <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-8 text-center" data-transit-empty>
          <h2 className="section-title">{filtered ? "Nothing in transit matches these filters" : "Nothing is in transit right now"}</h2>
          <p className="text-sm text-ink-secondary mt-2 max-w-[520px] mx-auto">
            A product shows up here when someone sets it to In transit on its project&apos;s Tracking tab.
          </p>
        </section>
      ) : (
        <section className="rounded-[24px] bg-surface border border-hairline shadow-card overflow-hidden" data-transit>
          <div className="overflow-x-auto">
            <div className="min-w-[876px]">
              <div className={`${GRID} px-4 py-2.5 text-[11px] font-medium text-ink-muted`} role="row">
                <span>Product</span><span className="text-right">Qty</span><span className="pl-3">Supplier</span><span>Who orders</span>
                <span>Shipped</span><span>Expected delivery</span><span className="sr-only">Actions</span>
              </div>
              {rows.map((r) => {
                const late = isLate(r.status, r.deliveryDate, today);
                return (
                  <div key={r.id} className={`${GRID} px-4 py-3 border-t border-hairline`} role="row" data-transit-row={r.id}>
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span className="relative h-10 w-10 shrink-0 rounded-[10px] bg-matte overflow-hidden">
                        {r.image && <Image src={r.image} alt="" fill sizes="40px" className="object-contain p-1 mix-blend-multiply" />}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm line-clamp-2 [overflow-wrap:anywhere]" title={r.title}>{r.title}</span>
                        <Link href={`/app/projects/${r.projectId}/tracking`} className="block text-xs text-ink-muted hover:text-ink truncate">
                          <span className="font-mono">{r.projectCode}</span> · {r.projectName}
                        </Link>
                      </span>
                    </span>
                    <span className="text-sm text-right num">{Number(r.quantity)}</span>
                    <span className="text-sm pl-3 min-w-0 line-clamp-2 [overflow-wrap:anywhere]" title={r.supplierName ?? undefined}>{r.supplierName ?? <span className="text-ink-muted">None yet</span>}</span>
                    <span className="text-xs">{WHO_ORDERS[r.whoOrders]}</span>
                    <span className="text-xs">{r.shipDate ? <span className="num">{formatDay(r.shipDate)}</span> : <span className="text-ink-muted">Not set</span>}</span>
                    <span className="text-xs" data-delivery>
                      {r.deliveryDate ? <span className="num block">{formatDay(r.deliveryDate)}</span> : <span className="text-ink-muted">Not set</span>}
                      {late && <span className="block text-[11px] text-[var(--pill-red-ink)]" data-late>Date passed</span>}
                    </span>
                    <span className="flex items-center justify-end gap-3">
                      {perms.tracking.canEdit && (
                        <form action={markDelivered.bind(null, r.id)}>
                          <TodayInput />
                          {hidden}
                          <Submit busy="Saving…" className="btn-quiet whitespace-nowrap">Delivered today</Submit>
                        </form>
                      )}
                      <Link href={trackingUrl(r.projectId, r.id)} className="text-xs text-ink-secondary hover:text-ink underline underline-offset-4">Open</Link>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
