import "server-only";
import { after } from "next/server";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import { sendEmail } from "./email";
import { ROOT_DOMAIN } from "./hosts";
import type { Module } from "./permissions";

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

/**
 * Team notifications (spec 2.6.9, admin rules 5.3.4). Each event goes to the project's team (OD-08) and to the person
 * who made the presentation or request it is about, but never to the person who made the change. The studio's admin
 * decides per event whether it shows in the app, goes by email, or both.
 */

export type NotifyModule = Extract<Module, "presentations" | "quotes" | "rfq" | "boq" | "tracking">;

/** Every event the app sends, in the order the settings page lists them. */
export const NOTIFICATION_EVENTS: Array<{ module: NotifyModule; key: string; label: string }> = [
  { module: "presentations", key: "presentation.item_approved", label: "A client says yes to a product" },
  { module: "presentations", key: "presentation.item_rejected", label: "A client says no to a product" },
  { module: "presentations", key: "presentation.item_cleared", label: "A client takes back an answer" },
  { module: "presentations", key: "presentation.client_commented", label: "A client leaves a note" },
  { module: "presentations", key: "presentation.submitted", label: "A client sends their answers" },
  { module: "quotes", key: "quote.arrived", label: "A supplier sends a quote" },
  { module: "quotes", key: "quote.price_changed", label: "A newer quote changes a price on the final list" },
  { module: "boq", key: "boq.promoted_final", label: "A BOQ becomes final" },
  { module: "tracking", key: "tracking.item_shipped", label: "A product ships" },
];

export const eventLabel = (key: string) => NOTIFICATION_EVENTS.find((e) => e.key === key)?.label ?? null;

/** Where a notification may send the reader: only inside the workspace. */
export const safeActionUrl = (url: string) => (url.startsWith("/app/") && !url.startsWith("/app//") ? url : "/app/notifications");

export async function notifyTeam(tx: Tx, a: {
  firmId: string; projectId: string; createdBy: string; eventKey: string; title: string; body: string; actionUrl: string;
  module?: NotifyModule;
  /** The team member whose change this is. They know already, so they are left out. */
  actorId?: string;
  /**
   * Founder, 28 Dec 2026 ("One notice per client link"): while a person has an unread notice of this kind for the
   * same place, that notice is brought up to date instead of a new one being added. Give the start of the event key
   * the notices share, such as "presentation.".
   */
  oneFor?: string;
}) {
  const [rule] = await tx.select({ inApp: schema.notificationRules.notifyInApp, email: schema.notificationRules.notifyEmail })
    .from(schema.notificationRules)
    .where(and(eq(schema.notificationRules.module, a.module ?? "presentations"), eq(schema.notificationRules.eventKey, a.eventKey))).limit(1);
  const inApp = rule ? rule.inApp : true;
  const email = rule ? rule.email : false;
  if (!inApp && !email) return;
  const team = await tx.select({ id: schema.projectTeamMembers.userId }).from(schema.projectTeamMembers)
    .where(eq(schema.projectTeamMembers.projectId, a.projectId));
  // Founder, 28 Dec 2026 ("The owner hears everything"): the studio's admins hear about every project, on its team or not.
  const admins = await tx.select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.role, "admin"), eq(schema.users.status, "active")));
  const ids = [...new Set([...team.map((m) => m.id), a.createdBy, ...admins.map((u) => u.id)])].filter((id) => id !== a.actorId);
  if (!ids.length) return;
  const people = await tx.select({ id: schema.users.id }).from(schema.users)
    .where(and(inArray(schema.users.id, ids), eq(schema.users.status, "active")));
  if (!people.length) return;
  let fresh = people;
  if (a.oneFor && inApp) {
    const n = schema.notifications;
    const open = await tx.select({ id: n.id, who: n.recipientUserId }).from(n)
      .where(and(inArray(n.recipientUserId, people.map((u) => u.id)), eq(n.actionUrl, a.actionUrl), isNull(n.readAt), sql`${n.eventKey} like ${a.oneFor + "%"}`));
    if (open.length) {
      await tx.update(n).set({ eventKey: a.eventKey, title: a.title, body: a.body, createdAt: new Date() }).where(inArray(n.id, open.map((x) => x.id)));
      fresh = people.filter((u) => !open.some((x) => x.who === u.id));
    }
  }
  if (!fresh.length) return;
  // An email-only event is stored as already read, so it never waits in the app.
  const rows = await tx.insert(schema.notifications).values(fresh.map((u) => ({
    firmId: a.firmId, recipientUserId: u.id, projectId: a.projectId, eventKey: a.eventKey, title: a.title, body: a.body,
    actionUrl: a.actionUrl, readAt: inApp ? null : new Date(),
  }))).returning({ id: schema.notifications.id });
  // Mail goes out once the change is saved and the person has their answer, never inside the transaction.
  if (email) after(() => emailNotifications(a.firmId, rows.map((r) => r.id)));
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Sends the notifications that are still unsent by email, one message per person. Failures are logged, not retried. */
export async function emailNotifications(firmId: string, ids: string[]) {
  if (!ids.length) return;
  const n = schema.notifications;
  const list = await withTenantContext(firmId, async (tx) => {
    const [firm] = await tx.select({ name: schema.firms.name }).from(schema.firms).where(eq(schema.firms.id, firmId)).limit(1);
    const rows = await tx.select({
      id: n.id, title: n.title, body: n.body, url: n.actionUrl, event: n.eventKey, to: schema.users.email, status: schema.users.status,
      code: schema.projects.projectCode, project: schema.projects.name,
    }).from(n).innerJoin(schema.users, eq(schema.users.id, n.recipientUserId)).leftJoin(schema.projects, eq(schema.projects.id, n.projectId))
      .where(and(inArray(n.id, ids), isNull(n.emailSentAt)));
    return { studio: firm?.name ?? "Your studio", rows: rows.filter((r) => r.status === "active") };
  });
  for (const r of list.rows) {
    const link = `https://${ROOT_DOMAIN}${safeActionUrl(r.url)}`;
    const why = eventLabel(r.event);
    const footer = `You get this email because ${list.studio} turned on email for ${why ? `"${why.toLowerCase()}"` : "this event"}. An admin can change it in Settings, Notifications.`;
    // A studio runs many projects at once, so the subject and the message both say which one this is.
    const where = r.code ? `${r.code} · ${r.project}` : null;
    try {
      await sendEmail({
        to: r.to, fromName: list.studio, subject: r.code ? `${r.code}: ${r.title}` : r.title,
        text: `${r.title}\n${where ? `${where}\n` : ""}\n${r.body}\n\nOpen it: ${link}\n\n${footer}`,
        html: `<!doctype html><html><body style="margin:0;background:#f4efe7;font-family:Helvetica,Arial,sans-serif;color:#2d251f">
<div style="max-width:520px;margin:0 auto;padding:32px 20px">
<p style="font-size:12px;letter-spacing:.14em;color:#8a7f75;margin:0 0 16px">${esc(list.studio.toUpperCase())}</p>
<div style="background:#fbf9f5;border:1px solid #e6ded2;border-radius:18px;padding:24px">
<p style="font-size:17px;font-weight:600;margin:0 0 4px">${esc(r.title)}</p>
${where ? `<p style="font-size:12px;color:#8a7f75;margin:0 0 12px">${esc(where)}</p>` : ""}
<p style="font-size:14px;line-height:1.5;color:#5a4f46;margin:0 0 20px">${esc(r.body)}</p>
<a href="${esc(link)}" style="display:inline-block;background:#2d251f;color:#fff;text-decoration:none;font-size:14px;padding:11px 18px;border-radius:10px">Open in presents.design</a>
</div>
<p style="font-size:12px;line-height:1.5;color:#8a7f75;margin:16px 4px 0">${esc(footer)}</p>
</div></body></html>`,
      });
      await withTenantContext(firmId, (tx) => tx.update(n).set({ emailSentAt: new Date() }).where(eq(n.id, r.id)));
    } catch (e) {
      console.error("[notifications] email failed", r.id, e instanceof Error ? e.message : e);
    }
  }
}

/** What the reader sees in the app: their own notifications, without events the studio shows by email only. */
export function visibleTo(userId: string) {
  const n = schema.notifications, rule = schema.notificationRules;
  return and(eq(n.recipientUserId, userId), or(isNull(rule.id), eq(rule.notifyInApp, true)));
}

export const ruleJoin = () => eq(schema.notificationRules.eventKey, schema.notifications.eventKey);

export async function unreadCount(tx: Tx, userId: string) {
  const n = schema.notifications;
  const [row] = await tx.select({ c: sql<number>`count(*)::int` }).from(n).leftJoin(schema.notificationRules, ruleJoin())
    .where(and(visibleTo(userId), isNull(n.readAt)));
  return row?.c ?? 0;
}
