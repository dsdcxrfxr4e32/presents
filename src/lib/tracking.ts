import "server-only";
import { and, asc, desc, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import { currentBoq } from "./boq";
import { notifyTeam } from "./presentations";

/**
 * Order, shipment and delivery tracking (spec 4.9, rules 3.6.4). The dates are the team's own entries: nothing here
 * fills one in, and marking a product delivered only records it (no invoicing, no project completion, no archiving).
 */

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

export const TRACKING = ["not_ordered", "ordered", "in_production", "in_transit", "delivered", "issue"] as const;
export type Tracking = (typeof TRACKING)[number];

export const TRACKING_LABEL: Record<Tracking, string> = {
  not_ordered: "Not ordered", ordered: "Ordered", in_production: "In production", in_transit: "In transit", delivered: "Delivered", issue: "Issue",
};
export const TRACKING_PILL: Record<Tracking, string> = {
  not_ordered: "pill pill-neutral", ordered: "pill pill-yellow", in_production: "pill pill-yellow", in_transit: "pill pill-yellow",
  delivered: "pill pill-green", issue: "pill pill-red",
};

export type TrackingActor = { firmId: string; userId: string; label: string };

export class TrackingRefused extends Error {
  constructor(readonly code: string) { super(code); }
}

export const trackingUrl = (projectId: string, linkId?: string) =>
  `/app/projects/${projectId}/tracking${linkId ? `?line=${linkId}#line-${linkId}` : ""}`;

/** Today as YYYY-MM-DD in UTC, for when the browser didn't say which day it is where the person is. */
export const utcToday = () => new Date().toISOString().slice(0, 10);

export const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** A plain calendar date the team typed, or null when left empty. Anything else is refused by the caller. */
export function readDate(v: FormDataEntryValue | null): string | null | undefined {
  const s = String(v ?? "").trim();
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined;
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return undefined;
  const year = d.getUTCFullYear();
  return year >= 2000 && year <= 2100 ? s : undefined;
}

export const formatDay = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** Expected delivery is past and the product hasn't arrived. */
export const isLate = (status: Tracking, delivery: string | null, today: string) => !!delivery && status !== "delivered" && delivery < today;

const supplierJoin = () => {
  const L = schema.projectLinks, q = schema.quotes;
  return eq(schema.suppliers.id, sql`coalesce(${q.supplierId}, ${L.snapshotSupplierId})`);
};

/** What a tracking row shows about a product in a project. */
function rowFields() {
  const L = schema.projectLinks;
  return {
    id: L.id, projectId: L.projectId, productCardId: L.productCardId, title: L.snapshotTitle, image: L.snapshotImageBlobUrl, sku: L.snapshotSkuCode,
    quantity: L.quantity, whoOrders: L.whoOrders, status: L.trackingStatus, linkStatus: L.linkStatus,
    orderDate: L.orderDate, shipDate: L.shipDate, deliveryDate: L.deliveryDate, leadTimeText: L.leadTimeText, leadTimeDays: L.leadTimeDays,
    supplierId: schema.suppliers.id, supplierName: schema.suppliers.name,
  };
}

/**
 * The products a project tracks (spec 4.9.1): those the client approved and those on the BOQ it works from. A
 * product whose order is already under way stays, even if it has since left the BOQ, so no order goes missing.
 */
export async function trackedProducts(tx: Tx, projectId: string) {
  const L = schema.projectLinks, bl = schema.boqLines;
  const boq = await currentBoq(tx, projectId);
  const onBoq = boq ? await tx.select({ linkId: bl.projectLinkId, sort: bl.sortOrder }).from(bl).where(eq(bl.boqId, boq.id)) : [];
  const boqIds = onBoq.map((x) => x.linkId);
  const keep: SQL[] = [eq(L.linkStatus, "approved"), ne(L.trackingStatus, "not_ordered")];
  if (boqIds.length) keep.push(inArray(L.id, boqIds));
  const rows = await tx.select(rowFields()).from(L)
    .leftJoin(schema.quoteLines, eq(schema.quoteLines.id, L.activeQuoteLineId))
    .leftJoin(schema.quotes, eq(schema.quotes.id, schema.quoteLines.quoteId))
    .leftJoin(schema.suppliers, supplierJoin())
    .where(and(eq(L.projectId, projectId), or(...keep)));
  const sort = new Map(onBoq.map((x) => [x.linkId, x.sort]));
  rows.sort((a, b) => {
    const sa = sort.get(a.id), sb = sort.get(b.id);
    if (sa !== undefined && sb !== undefined) return sa - sb;
    if (sa !== undefined) return -1;
    if (sb !== undefined) return 1;
    return a.title.localeCompare(b.title);
  });
  return { rows, boq, onBoq: new Set(boqIds) };
}

/** The newest note the team left on each product's tracking, from the product's timeline. */
export async function trackingNotes(tx: Tx, linkIds: string[]) {
  if (!linkIds.length) return new Map<string, { note: string; by: string | null; at: Date; status: string | null }>();
  const c = schema.cardActivityLogs;
  const link = sql<string>`${c.metadata}->>'link'`;
  const rows = await tx.select({ link, note: sql<string>`${c.metadata}->>'note'`, status: sql<string | null>`${c.metadata}->>'tracking'`, by: c.actorLabel, at: c.createdAt })
    .from(c).where(and(inArray(link, linkIds), sql`${c.metadata}->>'note' is not null`)).orderBy(desc(c.createdAt));
  const out = new Map<string, { note: string; by: string | null; at: Date; status: string | null }>();
  for (const r of rows) if (!out.has(r.link)) out.set(r.link, { note: r.note, by: r.by, at: r.at, status: r.status });
  return out;
}

export type TrackingChange = { status: Tracking; orderDate: string | null; shipDate: string | null; deliveryDate: string | null; note: string | null };

/** Dates must follow the order of events: ordered, then shipped, then delivered. */
export function datesInOrder(c: Pick<TrackingChange, "orderDate" | "shipDate" | "deliveryDate">): string | null {
  if (c.orderDate && c.shipDate && c.shipDate < c.orderDate) return "ship_before_order";
  if (c.shipDate && c.deliveryDate && c.deliveryDate < c.shipDate) return "delivery_before_ship";
  if (c.orderDate && c.deliveryDate && c.deliveryDate < c.orderDate) return "delivery_before_order";
  return null;
}

const EVENT: Partial<Record<Tracking, "ordered" | "shipped" | "delivered">> = { ordered: "ordered", in_transit: "shipped", delivered: "delivered" };

/**
 * Saves one product's tracking. Only an active project's products change (spec 5.4); the product must be one the
 * project tracks. The product's timeline records the change, a shipment tells the team (tracking.item_shipped).
 */
export async function updateTracking(tx: Tx, a: TrackingActor, projectId: string, linkId: string, c: TrackingChange) {
  const [p] = await tx.select({ status: schema.projects.status, code: schema.projects.projectCode })
    .from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
  if (!p) throw new TrackingRefused("missing");
  if (p.status === "completed") throw new TrackingRefused("archived");
  if (p.status !== "active") throw new TrackingRefused("locked");

  const L = schema.projectLinks;
  const [link] = await tx.select().from(L).where(and(eq(L.id, linkId), eq(L.projectId, projectId))).for("update").limit(1);
  if (!link) throw new TrackingRefused("line_missing");
  if (link.linkStatus !== "approved" && link.trackingStatus === "not_ordered") {
    const boq = await currentBoq(tx, projectId);
    const [on] = boq ? await tx.select({ id: schema.boqLines.id }).from(schema.boqLines)
      .where(and(eq(schema.boqLines.boqId, boq.id), eq(schema.boqLines.projectLinkId, linkId))).limit(1) : [];
    if (!on) throw new TrackingRefused("not_tracked");
  }
  const order = datesInOrder(c);
  if (order) throw new TrackingRefused(order);

  const dates: Record<string, string | null> = {};
  if (c.orderDate !== link.orderDate) dates.order = c.orderDate;
  if (c.shipDate !== link.shipDate) dates.ship = c.shipDate;
  if (c.deliveryDate !== link.deliveryDate) dates.delivery = c.deliveryDate;
  const moved = c.status !== link.trackingStatus;
  if (!moved && !Object.keys(dates).length && !c.note) return { changed: false as const };

  await tx.update(L).set({ trackingStatus: c.status, orderDate: c.orderDate, shipDate: c.shipDate, deliveryDate: c.deliveryDate }).where(eq(L.id, linkId));
  await tx.insert(schema.cardActivityLogs).values({
    firmId: a.firmId, productCardId: link.productCardId, projectId, eventType: (moved && EVENT[c.status]) || "updated",
    metadata: {
      link: linkId, tracking: c.status, ...(moved ? { from: link.trackingStatus } : {}),
      ...(Object.keys(dates).length ? { dates } : {}), ...(c.note ? { note: c.note } : {}),
    },
    actorType: "user", actorUserId: a.userId, actorLabel: a.label,
  });

  if (moved && c.status === "in_transit") {
    const [s] = await tx.select({ name: schema.suppliers.name }).from(L)
      .leftJoin(schema.quoteLines, eq(schema.quoteLines.id, L.activeQuoteLineId))
      .leftJoin(schema.quotes, eq(schema.quotes.id, schema.quoteLines.quoteId))
      .leftJoin(schema.suppliers, supplierJoin()).where(eq(L.id, linkId)).limit(1);
    await notifyTeam(tx, {
      firmId: a.firmId, projectId, createdBy: a.userId, module: "tracking", eventKey: "tracking.item_shipped",
      title: `${link.snapshotTitle} has shipped`,
      body: [p.code, s?.name, c.deliveryDate ? `expected ${formatDay(c.deliveryDate)}` : null].filter(Boolean).join(" · "),
      actionUrl: trackingUrl(projectId, linkId),
    });
  }
  return { changed: true as const, status: c.status };
}

export const DUE = { late: "Due date passed", week: "Within 7 days", fortnight: "Within 14 days", later: "Later", none: "No delivery date" } as const;
export type Due = keyof typeof DUE;

const within = (delivery: string | null, today: string, days: number) => !!delivery && delivery >= today && delivery <= addDays(today, days - 1);

export type TransitFilter = { project?: string; supplier?: string; who?: "firm" | "client"; due?: Due };

/** Everything on its way across the studio's active projects (spec 4.9.2), soonest expected first. */
export async function inTransit(tx: Tx) {
  const L = schema.projectLinks, P = schema.projects;
  return tx.select({ ...rowFields(), projectCode: P.projectCode, projectName: P.name }).from(L)
    .innerJoin(P, eq(P.id, L.projectId))
    .leftJoin(schema.quoteLines, eq(schema.quoteLines.id, L.activeQuoteLineId))
    .leftJoin(schema.quotes, eq(schema.quotes.id, schema.quoteLines.quoteId))
    .leftJoin(schema.suppliers, supplierJoin())
    .where(and(eq(L.trackingStatus, "in_transit"), eq(P.status, "active")))
    .orderBy(sql`${L.deliveryDate} asc nulls last`, asc(L.shipDate), asc(P.projectCode), asc(L.snapshotTitle));
}

type TransitRow = Awaited<ReturnType<typeof inTransit>>[number];

export function matchesDue(due: Due, delivery: string | null, today: string) {
  if (due === "late") return !!delivery && delivery < today;
  if (due === "week") return within(delivery, today, 7);
  if (due === "fortnight") return within(delivery, today, 14);
  if (due === "later") return !!delivery && delivery > addDays(today, 13);
  return !delivery;
}

export function filterTransit(rows: TransitRow[], f: TransitFilter, today: string) {
  return rows.filter((r) => (!f.project || r.projectId === f.project) && (!f.supplier || r.supplierId === f.supplier)
    && (!f.who || r.whoOrders === f.who) && (!f.due || matchesDue(f.due, r.deliveryDate, today)));
}
