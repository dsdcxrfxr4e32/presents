import "server-only";
import { and, eq, gt, inArray, isNotNull, sql } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

export const LATE_EVENT = "tracking.late";
export const VALID_EVENT = "quote.valid_ending";

/**
 * Two things the app must not let pass in silence (founder, 28 Dec 2026), told through the bell when the person opens
 * the app. There is no timer: both are plain date rules, checked on the way in.
 *
 * Late deliveries ("both": a notice, and the red word stays in the list): one notice per project, "3 deliveries are
 * late", which opens the list narrowed to them. It is brought up to date while unread and said again at most once a week.
 *
 * A price about to run out ("Warn a week before, in the bell"): when the quotation whose price a product uses stops
 * being valid within seven days and the product is not ordered yet, once per quotation.
 */
export async function remindDates(tx: Tx, a: { firmId: string; userId: string; admin: boolean }) {
  const L = schema.projectLinks, P = schema.projects, n = schema.notifications, T = schema.projectTeamMembers;
  // Only products that stand in an area are part of the project.
  const placed = sql`exists (select 1 from project_link_zones z where z.project_link_id = "project_links"."id")`;
  const mine = a.admin ? sql`true` : sql`(${P.createdBy} = ${a.userId} or exists (select 1 from ${T} where ${T.projectId} = ${P.id} and ${T.userId} = ${a.userId}))`;

  const late = await tx.select({ projectId: P.id, name: P.name, count: sql<number>`count(*)::int` }).from(L).innerJoin(P, eq(P.id, L.projectId))
    .where(and(eq(P.status, "active"), inArray(L.trackingStatus, ["ordered", "in_production", "in_transit", "issue"]), inArray(L.linkStatus, ["dump", "active", "approved"]),
      sql`coalesce(${L.deliveryDate}, ${L.orderDate} + ${L.leadTimeDays}) < current_date`, placed, mine))
    .groupBy(P.id, P.name);
  if (late.length) {
    const seen = await tx.select({ id: n.id, projectId: n.projectId, readAt: n.readAt }).from(n)
      .where(and(eq(n.recipientUserId, a.userId), eq(n.eventKey, LATE_EVENT), gt(n.createdAt, sql`now() - interval '7 days'`)));
    for (const p of late) {
      const title = p.count === 1 ? `1 delivery is late on ${p.name}` : `${p.count} deliveries are late on ${p.name}`;
      const body = "Their estimated day has passed and they are not marked delivered. Open the list to see which.";
      const was = seen.filter((x) => x.projectId === p.projectId);
      const open = was.find((x) => x.readAt == null);
      if (open) await tx.update(n).set({ title, body }).where(eq(n.id, open.id));
      else if (!was.length) await tx.insert(n).values({ firmId: a.firmId, recipientUserId: a.userId, projectId: p.projectId, eventKey: LATE_EVENT, title, body, actionUrl: `/app/projects/${p.projectId}/board?view=list&show=late` });
    }
  }

  const q = schema.quotes, ql = schema.quoteLines, S = schema.suppliers;
  const ending = await tx.select({ quoteId: q.id, projectId: P.id, name: P.name, supplier: S.name, until: q.validUntil, count: sql<number>`count(*)::int` })
    .from(L).innerJoin(ql, eq(ql.id, L.activeQuoteLineId)).innerJoin(q, eq(q.id, ql.quoteId)).innerJoin(S, eq(S.id, q.supplierId)).innerJoin(P, eq(P.id, L.projectId))
    .where(and(eq(P.status, "active"), eq(L.trackingStatus, "not_ordered"), inArray(L.linkStatus, ["dump", "active", "approved"]), isNotNull(q.validUntil),
      sql`${q.validUntil} >= current_date and ${q.validUntil} <= current_date + 7`, placed, mine))
    .groupBy(q.id, P.id, P.name, S.name, q.validUntil);
  if (ending.length) {
    const urls = ending.map((e) => `/app/projects/${e.projectId}/quotes/${e.quoteId}`);
    const told = await tx.select({ url: n.actionUrl }).from(n).where(and(eq(n.recipientUserId, a.userId), eq(n.eventKey, VALID_EVENT), inArray(n.actionUrl, urls)));
    for (const e of ending) {
      const url = `/app/projects/${e.projectId}/quotes/${e.quoteId}`;
      if (told.some((t) => t.url === url)) continue;
      const day = new Date(`${e.until}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
      await tx.insert(n).values({
        firmId: a.firmId, recipientUserId: a.userId, projectId: e.projectId, eventKey: VALID_EVENT, actionUrl: url,
        title: `The price from ${e.supplier} is valid until ${day}`,
        body: `${e.count} ${e.count === 1 ? "product" : "products"} on ${e.name} ${e.count === 1 ? "uses" : "use"} it and ${e.count === 1 ? "is" : "are"} not ordered yet.`,
      });
    }
  }
}
