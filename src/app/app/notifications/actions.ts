"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { ruleJoin, unreadCount, visibleTo } from "@/lib/notifications";
import { requireSession } from "@/lib/session";

/** Marks every notification of the person as read. */
export async function markAllRead(form: FormData) {
  const s = await requireSession();
  const n = schema.notifications;
  await withTenantContext(s.firm.id, (tx) => tx.update(n).set({ readAt: new Date() })
    .where(and(eq(n.recipientUserId, s.user.id), isNull(n.readAt))));
  redirect(`/app/notifications${form.get("show") === "all" ? "?show=all" : ""}`);
}

export type Bubble = { id: string; title: string; body: string; project: string | null; at: string };

/** The newest unread notifications, for the bubbles under the bell. Reading them here marks nothing read. */
export async function peekNotifications(): Promise<{ rows: Bubble[]; unread: number }> {
  const s = await requireSession();
  return withTenantContext(s.firm.id, async (tx) => {
    const n = schema.notifications, p = schema.projects;
    const rows = await tx.select({ id: n.id, title: n.title, body: n.body, createdAt: n.createdAt, code: p.projectCode, name: p.name })
      .from(n).leftJoin(schema.notificationRules, ruleJoin()).leftJoin(p, eq(p.id, n.projectId))
      .where(and(visibleTo(s.user.id), isNull(n.readAt))).orderBy(desc(n.createdAt)).limit(6);
    return {
      rows: rows.map((r) => ({ id: r.id, title: r.title, body: r.body, project: r.code ? `${r.code} · ${r.name}` : null, at: r.createdAt.toISOString() })),
      unread: await unreadCount(tx, s.user.id),
    };
  });
}

/** Puts one notification away (marks it read) without opening it, or all of them when no id is given. */
export async function dismissNotifications(id?: string): Promise<{ rows: Bubble[]; unread: number }> {
  const s = await requireSession();
  if (id !== undefined && !z.string().uuid().safeParse(id).success) return peekNotifications();
  const n = schema.notifications;
  await withTenantContext(s.firm.id, (tx) => tx.update(n).set({ readAt: new Date() })
    .where(and(eq(n.recipientUserId, s.user.id), isNull(n.readAt), id ? eq(n.id, id) : undefined)));
  revalidatePath("/app", "layout");
  return peekNotifications();
}
