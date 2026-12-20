"use server";
import { redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import { NOTIFICATION_EVENTS } from "@/lib/notifications";
import { requireAdmin } from "@/lib/session";

/** Saves which events show in the app and which go by email (admin only, spec 5.3.4). */
export async function saveRules(form: FormData) {
  const { user, firm } = await requireAdmin();
  const r = schema.notificationRules;
  await withTenantContext(firm.id, (tx) => tx.insert(r).values(NOTIFICATION_EVENTS.map((e) => ({
    firmId: firm.id, module: e.module, eventKey: e.key, updatedBy: user.id,
    notifyInApp: form.get(`app:${e.key}`) === "on", notifyEmail: form.get(`email:${e.key}`) === "on",
  }))).onConflictDoUpdate({
    target: [r.firmId, r.module, r.eventKey],
    set: { notifyInApp: sql`excluded.notify_in_app`, notifyEmail: sql`excluded.notify_email`, updatedBy: sql`excluded.updated_by` },
  }));
  redirect("/app/settings/notifications?ok=saved");
}
