"use server";
import { redirect } from "next/navigation";
import { and, eq, isNull } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import { requireSession } from "@/lib/session";

/** Marks every notification of the person as read. */
export async function markAllRead(form: FormData) {
  const s = await requireSession();
  const n = schema.notifications;
  await withTenantContext(s.firm.id, (tx) => tx.update(n).set({ readAt: new Date() })
    .where(and(eq(n.recipientUserId, s.user.id), isNull(n.readAt))));
  redirect(`/app/notifications${form.get("show") === "all" ? "?show=all" : ""}`);
}
