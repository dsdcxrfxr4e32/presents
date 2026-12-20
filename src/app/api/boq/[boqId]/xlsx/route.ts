import { NextResponse } from "next/server";
import { alias } from "drizzle-orm/pg-core";
import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { notesFor } from "@/lib/boq";
import { boqWorkbook } from "@/lib/boq-xlsx";
import { getSession } from "@/lib/session";

/** A BOQ version as an Excel file, for team members allowed to export it (spec 4.8.4, permissions 5.2). */
export async function GET(req: Request, { params }: { params: Promise<{ boqId: string }> }) {
  const { boqId } = await params;
  const missing = () => new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  if (!z.string().uuid().safeParse(boqId).success) return missing();
  const s = await getSession();
  if (!s) return missing();
  const perms = await getPermissions(s);
  if (!perms.boq.canExport) return missing();

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const b = schema.boqs, promoter = alias(schema.users, "promoter");
    const [boq] = await tx.select({
      id: b.id, version: b.versionNumber, status: b.status, promotedAt: b.promotedAt, promotedBy: promoter.fullName,
      code: schema.projects.projectCode, name: schema.projects.name, clientName: schema.projects.clientName,
    }).from(b).innerJoin(schema.projects, eq(schema.projects.id, b.projectId)).leftJoin(promoter, eq(promoter.id, b.promotedBy))
      .where(eq(b.id, boqId)).limit(1);
    if (!boq) return null;
    const bl = schema.boqLines;
    const lines = await tx.select().from(bl).where(eq(bl.boqId, boqId)).orderBy(asc(bl.sortOrder), asc(bl.createdAt));
    const linkIds = lines.map((l) => l.projectLinkId);
    const areas = linkIds.length ? await tx.select({ linkId: schema.projectLinkZones.projectLinkId, name: schema.zones.name })
      .from(schema.projectLinkZones).innerJoin(schema.zones, eq(schema.zones.id, schema.projectLinkZones.zoneId))
      .where(inArray(schema.projectLinkZones.projectLinkId, linkIds)).orderBy(asc(schema.zones.sortOrder), asc(schema.zones.name)) : [];
    const notes = await notesFor(tx, lines.map((l) => l.id));
    return { boq, lines, areas, notes };
  });
  if (!data) return missing();

  const { boq, lines, areas, notes } = data;
  const tz = new URL(req.url).searchParams.get("tz") ?? "";
  let timeZone = "UTC";
  try { if (tz) { new Intl.DateTimeFormat("en-GB", { timeZone: tz }); timeZone = tz; } } catch { /* unknown zone: stay on UTC */ }

  const file = await boqWorkbook({
    studio: { name: s.firm.name, phone: s.firm.contactPhone, email: s.firm.contactEmail, website: s.firm.websiteUrl, address: s.firm.officeAddress },
    project: { code: boq.code, name: boq.name, clientName: boq.clientName },
    boq: { version: boq.version, status: boq.status, promotedAt: boq.promotedAt, promotedBy: boq.promotedBy },
    timeZone,
    lines: lines.map((l) => ({
      title: l.productTitle, areas: areas.filter((a) => a.linkId === l.projectLinkId).map((a) => a.name), quantity: l.quantity,
      unitPrice: l.unitPrice, supplier: l.supplierName, quoteNumber: l.quoteNumber, finish: l.finishStatus, finishNotes: l.finishNotes,
      lead: l.leadTimeText, who: l.whoOrders, currency: l.currency, flagged: l.priceChangedFlag,
      notes: notes.filter((n) => n.lineId === l.id).map((n) => ({ author: n.author, body: n.body, at: n.createdAt })),
    })),
  });

  const status = { draft: "draft", final: "final", superseded: "replaced" }[boq.status];
  const name = `${boq.code} BOQ v${boq.version} ${status}.xlsx`;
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
