"use server";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { requireSession } from "@/lib/session";
import { DUE, TrackingRefused, readDate, updateTracking, utcToday } from "@/lib/tracking";

const UUID = z.string().uuid();

/** The studio-wide list again, with the filters the person had. */
function back(form: FormData, params: Record<string, string>): never {
  const q = new URLSearchParams();
  for (const k of ["project", "supplier"]) {
    const v = String(form.get(k) ?? "");
    if (UUID.safeParse(v).success) q.set(k, v);
  }
  const who = String(form.get("who") ?? "");
  if (who === "firm" || who === "client") q.set("who", who);
  const due = String(form.get("due") ?? "");
  if (Object.hasOwn(DUE, due)) q.set("due", due);
  for (const [k, v] of Object.entries(params)) q.set(k, v);
  redirect(`/app/tracking?${q}`);
}

/** "Delivered today" from the in-transit list: the product arrived on the person's own today (spec 4.9.3). */
export async function markDelivered(linkId: string, form: FormData) {
  if (!UUID.safeParse(linkId).success) redirect("/app/tracking");
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.tracking.canEdit) back(form, { error: "permission" });
  const today = readDate(form.get("today")) ?? utcToday();
  try {
    await withTenantContext(s.firm.id, async (tx) => {
      const L = schema.projectLinks;
      const [link] = await tx.select({ projectId: L.projectId, orderDate: L.orderDate, shipDate: L.shipDate, status: L.trackingStatus })
        .from(L).where(eq(L.id, linkId)).limit(1);
      if (!link) throw new TrackingRefused("line_missing");
      if (link.status !== "in_transit") throw new TrackingRefused("not_in_transit");
      await updateTracking(tx, { firmId: s.firm.id, userId: s.user.id, label: s.user.fullName }, link.projectId, linkId, {
        status: "delivered", orderDate: link.orderDate, shipDate: link.shipDate, deliveryDate: today, note: null,
      });
    });
  } catch (e) {
    if (e instanceof TrackingRefused) back(form, { error: e.code });
    throw e;
  }
  back(form, { ok: "delivered" });
}
