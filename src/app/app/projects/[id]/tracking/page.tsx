import { productHref } from "@/lib/links";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { DateField } from "@/components/dates";
import { ExportLink } from "@/components/export-link";
import { LocalTime } from "@/components/local-time";
import { ProjectHeader } from "@/components/project-header";
import { Submit } from "@/components/submit";
import { getPermissions } from "@/lib/access";
import { WHO_ORDERS, leadText } from "@/lib/boq";
import { requireSession } from "@/lib/session";
import { TRACKING, TRACKING_LABEL, TRACKING_PILL, formatDay, isLate, trackedProducts, trackingNotes, utcToday, type Tracking } from "@/lib/tracking";
import { saveTracking } from "./actions";

export const metadata = { title: "Tracking · presents.design" };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Product, supplier, who orders, quantity, status and the three dates, in one grid for the header and every row. */
const GRID = "grid grid-cols-[minmax(180px,2fr)_40px_minmax(100px,1fr)_64px_112px_88px_88px_104px] gap-x-2 items-center";

const OK: Record<string, string> = {
  saved: "Saved.",
  unchanged: "Nothing to change.",
};

const ERROR: Record<string, string> = {
  permission: "You don't have permission to do that. Ask your admin.",
  archived: "This project is archived, so its tracking can't change.",
  locked: "Tracking opens once the project is active.",
  missing: "That project no longer exists.",
  line_missing: "That product is no longer in the project.",
  not_tracked: "Only products the client approved, or that are on the final list, are tracked.",
  status: "Choose a status.",
  date: "Pick each date from the calendar, or type it in full, such as 2027-01-12.",
  ship_before_order: "The ship date can't be before the order date.",
  delivery_before_ship: "The delivery date can't be before the ship date.",
  delivery_before_order: "The delivery date can't be before the order date.",
  note_long: "Keep the note under 1,000 characters.",
};

/** The project's order, shipment and delivery board (spec 4.9.2, per-project view). */
export default async function TrackingPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { id } = await params;
  const q = await searchParams;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [p] = await tx.select({ id: schema.projects.id, name: schema.projects.name, code: schema.projects.projectCode, status: schema.projects.status, clientName: schema.projects.clientName })
      .from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
    if (!p) return null;
    if (!perms.tracking.canView) return { p, rows: [], onBoq: new Set<string>(), areas: [], notes: new Map() };
    const { rows, onBoq } = await trackedProducts(tx, id);
    const ids = rows.map((r) => r.id);
    const areas = ids.length ? await tx.select({ linkId: schema.projectLinkZones.projectLinkId, name: schema.zones.name })
      .from(schema.projectLinkZones).innerJoin(schema.zones, eq(schema.zones.id, schema.projectLinkZones.zoneId))
      .where(inArray(schema.projectLinkZones.projectLinkId, ids)).orderBy(asc(schema.zones.sortOrder), asc(schema.zones.name)) : [];
    return { p, rows, onBoq, areas, notes: await trackingNotes(tx, ids) };
  });
  if (!data) notFound();
  const { p, rows, onBoq, areas, notes } = data;

  const today = utcToday();
  const editable = p.status === "active" && perms.tracking.canEdit;
  const show = TRACKING.includes(q.show as Tracking) ? (q.show as Tracking) : null;
  const counts = new Map<Tracking, number>(TRACKING.map((t) => [t, rows.filter((r) => r.status === t).length]));
  const late = rows.filter((r) => isLate(r.status, r.deliveryDate, today)).length;
  const shown = show ? rows.filter((r) => r.status === show) : rows;
  const ok = q.ok ? OK[q.ok] ?? null : null;
  const error = q.error ? ERROR[q.error] ?? "That didn't work. Try again." : null;
  const chip = (active: boolean) => `rounded-full px-3 h-8 inline-flex items-center gap-1.5 text-[13px] border ${active ? "border-ink bg-ink text-ink-inverse" : "border-hairline text-ink-secondary hover:text-ink hover:bg-hover"}`;

  return (
    <div className="max-w-[1280px] mx-auto space-y-6">
      <ProjectHeader p={p} current="tracking" />

      {ok && <p className="notice notice-ok" role="status" data-flash="ok">{ok}</p>}
      {error && <p className="notice" role="alert" data-flash="error">{error}</p>}

      {!perms.tracking.canView ? (
        <p className="text-sm text-ink-secondary">Your admin hasn&apos;t given you access to tracking.</p>
      ) : (
        <>
          {p.status === "upcoming" && (
            <p className="notice notice-ok" data-locked>Tracking opens once the project is active. Until then you can see what it will follow.</p>
          )}
          {p.status === "completed" && (
            <p className="text-sm text-ink-secondary" data-locked>This project is archived, so its tracking is read-only.</p>
          )}

          {rows.length === 0 ? (
            <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-8 text-center" data-tracking-empty>
              <h2 className="section-title">Nothing to track yet</h2>
              <p className="text-sm text-ink-secondary mt-2 max-w-[520px] mx-auto">
                Products show up here once the client approves them in a client link, or once they go on the final list.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {perms.presentations.canView && <Link href={`/app/projects/${p.id}/presentations`} className="btn-quiet border border-hairline">Go to client links</Link>}
                {perms.boq.canView && <Link href={`/app/projects/${p.id}/boq`} className="btn-quiet border border-hairline">Go to the final list</Link>}
              </div>
            </section>
          ) : (
            <section className="rounded-[24px] bg-surface border border-hairline shadow-card" data-tracking>
              <div className="p-5 flex flex-wrap items-center gap-3">
                <nav aria-label="Filter by status" className="flex flex-wrap gap-2 flex-1 min-w-[280px]">
                  {show ? <Link href={`/app/projects/${p.id}/tracking`} className={chip(false)}>All <span className="num">{rows.length}</span></Link>
                    : <span aria-current="true" className={chip(true)}>All <span className="num">{rows.length}</span></span>}
                  {TRACKING.filter((t) => counts.get(t)! > 0 || t === show).map((t) => t === show ? (
                    <span key={t} aria-current="true" className={chip(true)} data-chip={t}>{TRACKING_LABEL[t]} <span className="num">{counts.get(t)}</span></span>
                  ) : (
                    <Link key={t} href={`/app/projects/${p.id}/tracking?show=${t}`} className={chip(false)} data-chip={t}>{TRACKING_LABEL[t]} <span className="num">{counts.get(t)}</span></Link>
                  ))}
                </nav>
                {late > 0 && <span className="pill pill-red" data-late-count>{plural(late, "delivery date passed", "delivery dates passed")}</span>}
                {perms.tracking.canExport && <ExportLink href={`/api/tracking/xlsx?view=project&project=${p.id}`} />}
              </div>

              {shown.length === 0 ? (
                <p className="border-t border-hairline px-5 py-6 text-sm text-ink-secondary">Nothing is {TRACKING_LABEL[show!].toLowerCase()} right now.</p>
              ) : (
                <div className="border-t border-hairline overflow-x-auto">
                  <div className="min-w-[876px]">
                    <div className={`${GRID} px-4 py-2.5 text-[11px] font-medium text-ink-muted`} role="row">
                      <span>Product</span><span className="text-right">Qty</span><span className="pl-3">Supplier</span><span>Who orders</span>
                      <span>Status</span><span>Ordered</span><span>Shipped</span><span>Delivery</span>
                    </div>
                    {shown.map((r) => {
                      const where = areas.filter((a) => a.linkId === r.id).map((a) => a.name);
                      const note = notes.get(r.id);
                      const lateRow = isLate(r.status, r.deliveryDate, today);
                      const lead = leadText(r.leadTimeText, r.leadTimeDays);
                      return (
                        <details key={r.id} id={`line-${r.id}`} open={q.line === r.id} className="border-t border-hairline" data-track={r.id} data-status={r.status}>
                          <summary className={`${GRID} px-4 py-3 cursor-pointer list-none [&::-webkit-details-marker]:hidden hover:bg-hover`}>
                            <span className="flex items-center gap-2.5 min-w-0">
                              <span className="relative h-10 w-10 shrink-0 rounded-[10px] bg-matte overflow-hidden">
                                {r.image && <Image src={r.image} alt="" fill sizes="40px" className="object-contain p-1 mix-blend-multiply" />}
                              </span>
                              <span className="min-w-0">
                                <span className="block text-sm line-clamp-2 [overflow-wrap:anywhere]" title={r.title}>{r.title}</span>
                                <span className="block text-xs text-ink-muted truncate">
                                  {r.linkStatus === "rejected" ? <span className="text-[var(--pill-red-ink)]">Client declined · </span> : null}
                                  {!onBoq.has(r.id) ? <span data-off-boq>Not on the final list · </span> : null}
                                  {where.length ? where.join(", ") : r.sku ? <span className="font-mono">{r.sku}</span> : "Not in an area"}
                                </span>
                              </span>
                            </span>
                            <span className="text-sm text-right num">{Number(r.quantity)}</span>
                            <span className="text-sm pl-3 min-w-0 line-clamp-2 [overflow-wrap:anywhere]" title={r.supplierName ?? undefined}>{r.supplierName ?? <span className="text-ink-muted">None yet</span>}</span>
                            <span className="text-xs">{WHO_ORDERS[r.whoOrders]}</span>
                            <span><span className={TRACKING_PILL[r.status]} data-pill>{TRACKING_LABEL[r.status]}</span></span>
                            <DateCell iso={r.orderDate} />
                            <DateCell iso={r.shipDate} />
                            <span className="text-xs" data-delivery>
                              {r.deliveryDate ? <span className="num block">{formatDay(r.deliveryDate)}</span> : <span className="text-ink-muted">Not set</span>}
                              {r.deliveryDate && r.status !== "delivered" && (
                                lateRow ? <span className="block text-[11px] text-[var(--pill-red-ink)]" data-late>Date passed</span>
                                  : <span className="block text-[11px] text-ink-muted">Expected</span>
                              )}
                            </span>
                          </summary>

                          <div className="px-4 pb-5 pt-2 bg-subtle grid gap-5 md:grid-cols-[1.25fr_1fr]">
                            <div className="space-y-4">
                              {editable ? (
                                <form action={saveTracking.bind(null, p.id, r.id)} className="space-y-4" data-track-form>
                                  {show && <input type="hidden" name="show" value={show} />}
                                  <label className="block">
                                    <span className="field-label">Status</span>
                                    <span className="block w-[200px]">
                                      <select className="input" name="status" defaultValue={r.status}>
                                        {TRACKING.map((t) => <option key={t} value={t}>{TRACKING_LABEL[t]}</option>)}
                                      </select>
                                    </span>
                                  </label>
                                  <div className="flex flex-wrap gap-4">
                                    <DateField name="orderDate" label="Ordered on" defaultValue={r.orderDate} />
                                    <DateField name="shipDate" label="Shipped on" defaultValue={r.shipDate} />
                                    <DateField name="deliveryDate" label="Delivery" defaultValue={r.deliveryDate} hint="Expected, then the day it arrives" />
                                  </div>
                                  <label className="block">
                                    <span className="field-label">Note for the timeline (optional)</span>
                                    <textarea className="input" name="note" rows={2} maxLength={1000} placeholder="For example: the supplier confirmed the new dispatch date" />
                                  </label>
                                  <Submit busy="Saving…" className="btn-primary">Save</Submit>
                                </form>
                              ) : (
                                <dl className="grid grid-cols-[120px_1fr] gap-y-1.5 text-sm" data-track-readonly>
                                  <dt className="text-ink-muted">Status</dt><dd>{TRACKING_LABEL[r.status]}</dd>
                                  <dt className="text-ink-muted">Ordered on</dt><dd className="num">{r.orderDate ? formatDay(r.orderDate) : "Not set"}</dd>
                                  <dt className="text-ink-muted">Shipped on</dt><dd className="num">{r.shipDate ? formatDay(r.shipDate) : "Not set"}</dd>
                                  <dt className="text-ink-muted">Delivery</dt><dd className="num">{r.deliveryDate ? formatDay(r.deliveryDate) : "Not set"}</dd>
                                </dl>
                              )}
                            </div>
                            <div className="space-y-3 text-sm">
                              <p><span className="text-ink-muted">Lead time from the quote: </span>{lead ?? "Not known"}</p>
                              {note ? (
                                <div data-track-note>
                                  <p className="text-xs text-ink-muted">{note.by ?? "Someone"} · <LocalTime iso={note.at.toISOString()} /></p>
                                  <p className="mt-0.5 whitespace-pre-line">{note.note}</p>
                                </div>
                              ) : <p className="text-ink-muted">No notes yet.</p>}
                              <p><Link href={productHref(r.productCardId, p.id, "tracking")} className="underline underline-offset-4 text-ink-secondary hover:text-ink">Open the product card</Link></p>
                            </div>
                          </div>
                        </details>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function DateCell({ iso }: { iso: string | null }) {
  return iso ? <span className="text-xs num">{formatDay(iso)}</span> : <span className="text-xs text-ink-muted">Not set</span>;
}
