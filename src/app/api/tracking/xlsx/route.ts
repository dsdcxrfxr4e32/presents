import { NextResponse } from "next/server";
import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { WHO_ORDERS } from "@/lib/boq";
import { getSession } from "@/lib/session";
import {
  DUE, TRACKING_LABEL, filterTransit, inTransit, isLate, trackedProducts, trackingNotes, utcToday, type Due,
} from "@/lib/tracking";
import { trackingWorkbook, type TrackXlsxRow } from "@/lib/tracking-xlsx";

const UUID = z.string().uuid();

/**
 * Tracking as an Excel file, for team members allowed to export it (spec 5.2): `view=project&project=…` gives one
 * project's full list; otherwise the in-transit list across active projects, with the same filters as the page.
 */
export async function GET(req: Request) {
  const missing = () => new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const s = await getSession();
  if (!s) return missing();
  const perms = await getPermissions(s);
  if (!perms.tracking.canExport) return missing();

  const sp = new URL(req.url).searchParams;
  const tz = sp.get("tz") ?? "";
  let timeZone = "UTC";
  try { if (tz) { new Intl.DateTimeFormat("en-GB", { timeZone: tz }); timeZone = tz; } } catch { /* unknown zone: stay on UTC */ }
  const exported = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone }).format(new Date());
  // The calendar day where the reader is, so "date passed" in the file matches what they see.
  const today = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).format(new Date()) || utcToday();
  const project = sp.get("project") ?? "";

  if (sp.get("view") === "project") {
    if (!UUID.safeParse(project).success) return missing();
    const data = await withTenantContext(s.firm.id, async (tx) => {
      const [p] = await tx.select({ code: schema.projects.projectCode, name: schema.projects.name, clientName: schema.projects.clientName })
        .from(schema.projects).where(eq(schema.projects.id, project)).limit(1);
      if (!p) return null;
      const { rows, onBoq } = await trackedProducts(tx, project);
      const ids = rows.map((r) => r.id);
      const areas = ids.length ? await tx.select({ linkId: schema.projectLinkZones.projectLinkId, name: schema.zones.name })
        .from(schema.projectLinkZones).innerJoin(schema.zones, eq(schema.zones.id, schema.projectLinkZones.zoneId))
        .where(inArray(schema.projectLinkZones.projectLinkId, ids)).orderBy(asc(schema.zones.sortOrder), asc(schema.zones.name)) : [];
      return { p, rows, onBoq, areas, notes: await trackingNotes(tx, ids) };
    });
    if (!data) return missing();
    const rows: TrackXlsxRow[] = data.rows.map((r) => ({
      project: null, title: r.title, areas: data.areas.filter((a) => a.linkId === r.id).map((a) => a.name), supplier: r.supplierName,
      who: WHO_ORDERS[r.whoOrders], quantity: r.quantity, status: r.status, statusLabel: TRACKING_LABEL[r.status],
      orderDate: r.orderDate, shipDate: r.shipDate, deliveryDate: r.deliveryDate, late: isLate(r.status, r.deliveryDate, today),
      note: data.notes.get(r.id)?.note ?? null,
    }));
    const file = await trackingWorkbook({
      studio: s.firm.name, heading: `Tracking · ${data.p.code} · ${data.p.name}`, sub: data.p.clientName, exported, view: "project", rows,
    });
    return send(file, `${data.p.code} Tracking.xlsx`);
  }

  const f = {
    project: UUID.safeParse(project).success ? project : undefined,
    supplier: UUID.safeParse(sp.get("supplier")).success ? sp.get("supplier")! : undefined,
    who: sp.get("who") === "firm" || sp.get("who") === "client" ? (sp.get("who") as "firm" | "client") : undefined,
    due: Object.hasOwn(DUE, sp.get("due") ?? "") ? (sp.get("due") as Due) : undefined,
  };
  const { list, notes } = await withTenantContext(s.firm.id, async (tx) => {
    const list = filterTransit(await inTransit(tx), f, today);
    return { list, notes: await trackingNotes(tx, list.map((r) => r.id)) };
  });
  const rows: TrackXlsxRow[] = list.map((r) => ({
    project: `${r.projectCode} · ${r.projectName}`, title: r.title, areas: [], supplier: r.supplierName, who: WHO_ORDERS[r.whoOrders],
    quantity: r.quantity, status: r.status, statusLabel: TRACKING_LABEL[r.status], orderDate: r.orderDate, shipDate: r.shipDate,
    deliveryDate: r.deliveryDate, late: isLate(r.status, r.deliveryDate, today), note: notes.get(r.id)?.note ?? null,
  }));
  const sub = [f.due ? DUE[f.due] : null, f.who ? `${WHO_ORDERS[f.who]} orders` : null, f.project && list[0] ? list[0].projectCode : null,
    f.supplier && list[0] ? list[0].supplierName : null].filter(Boolean).join(" · ") || null;
  const file = await trackingWorkbook({ studio: s.firm.name, heading: "In transit", sub, exported, view: "transit", rows });
  return send(file, `In transit ${today}.xlsx`);
}

function send(file: Buffer, name: string) {
  const ascii = name.replace(/[^\w .-]/g, "_");
  return new NextResponse(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
