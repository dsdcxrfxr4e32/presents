"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { requireSession } from "@/lib/session";
import { TRACKING, TrackingRefused, readDate, updateTracking, type Tracking } from "@/lib/tracking";

/** Changes to one product's order, shipment and delivery (spec 4.9, permissions 5.2 tracking.can_edit). */

const UUID = z.string().uuid();
const NOTE_MAX = 1000;

function back(projectId: string, params: Record<string, string | undefined>, lineId?: string): never {
  const q = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined));
  if (lineId) q.set("line", lineId);
  redirect(`/app/projects/${projectId}/tracking?${q}${lineId ? `#line-${lineId}` : ""}`);
}

export async function saveTracking(projectId: string, linkId: string, form: FormData) {
  if (!UUID.safeParse(projectId).success || !UUID.safeParse(linkId).success) redirect("/app");
  const shown = String(form.get("show") ?? "");
  const status = String(form.get("status") ?? "") as Tracking;
  // The list stays on the status the person was looking at, unless the product just left it.
  const keep = (TRACKING as readonly string[]).includes(shown) && shown === status ? shown : undefined;
  const fail = (error: string, line: string | undefined = linkId) => back(projectId, { show: (TRACKING as readonly string[]).includes(shown) ? shown : undefined, error }, line);

  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.tracking.canEdit) fail("permission");
  if (!TRACKING.includes(status)) fail("status");
  const orderDate = readDate(form.get("orderDate")), shipDate = readDate(form.get("shipDate")), deliveryDate = readDate(form.get("deliveryDate"));
  if (orderDate === undefined || shipDate === undefined || deliveryDate === undefined) fail("date");
  const note = String(form.get("note") ?? "").trim();
  if (note.length > NOTE_MAX) fail("note_long");

  let changed = false;
  try {
    const r = await withTenantContext(s.firm.id, (tx) => updateTracking(tx, { firmId: s.firm.id, userId: s.user.id, label: s.user.fullName }, projectId, linkId, {
      status, orderDate: orderDate ?? null, shipDate: shipDate ?? null, deliveryDate: deliveryDate ?? null, note: note || null,
    }));
    changed = r.changed;
  } catch (e) {
    if (e instanceof TrackingRefused) fail(e.code, e.code === "line_missing" ? undefined : linkId);
    throw e;
  }
  back(projectId, { show: keep, ok: changed ? "saved" : "unchanged" }, linkId);
}
