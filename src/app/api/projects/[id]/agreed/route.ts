import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { PRIVATE_FILE_HEADERS, disposition } from "@/lib/file-response";
import { getSession } from "@/lib/session";

/**
 * Founder, 28 Dec 2026: the List is the one list. This is its download: the products marked "Ready to order", as an
 * Excel file with today's date in its name, to keep or to send. It carries what a client may read and nothing else:
 * no supplier, no supplier price, no studio notes.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const missing = () => new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  if (!z.string().uuid().safeParse(id).success) return missing();
  const s = await getSession();
  if (!s) return missing();
  const perms = await getPermissions(s);
  if (!perms.capture.canView) return missing();

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [p] = await tx.select({ code: schema.projects.projectCode, name: schema.projects.name }).from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
    if (!p) return null;
    const L = schema.projectLinks;
    const lines = await tx.select({ id: L.id, title: L.snapshotTitle, quantity: L.quantity, price: L.snapshotClientPrice, currency: L.currency })
      .from(L).where(and(eq(L.projectId, id), eq(L.linkStatus, "approved"))).orderBy(asc(L.snapshotTitle), asc(L.id));
    const areas = lines.length ? await tx.select({ linkId: schema.projectLinkZones.projectLinkId, name: schema.zones.name, sort: schema.zones.sortOrder })
      .from(schema.projectLinkZones).innerJoin(schema.zones, eq(schema.zones.id, schema.projectLinkZones.zoneId))
      .where(inArray(schema.projectLinkZones.projectLinkId, lines.map((l) => l.id))).orderBy(asc(schema.zones.sortOrder), asc(schema.zones.name)) : [];
    return { p, lines, areas };
  });
  if (!data) return missing();
  const { p, lines, areas } = data;

  const day = /^\d{4}-\d{2}-\d{2}$/.test(new URL(req.url).searchParams.get("day") ?? "") ? new URL(req.url).searchParams.get("day")! : new Date().toISOString().slice(0, 10);
  const said = new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const INK = "FF2D251F", MUTED = "FF6F6459", RULE = "FFD9D0C3", HEAD = "FFF0EBE2";
  const wb = new ExcelJS.Workbook();
  wb.creator = "presents.design";
  const ws = wb.addWorksheet("Agreed products", { pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.columns = [{ width: 24 }, { width: 46 }, { width: 10 }, { width: 14 }, { width: 15 }, { width: 10 }];
  const say = (row: number, value: string, font: Partial<ExcelJS.Font>) => { const c = ws.getCell(row, 1); c.value = value; c.font = { name: "Calibri", size: 10, color: { argb: MUTED }, ...font }; };
  say(1, s.firm.name, { size: 16, bold: true, color: { argb: INK } });
  say(2, `${p.code}   ·   ${p.name}`, { size: 12, bold: true, color: { argb: INK } });
  say(3, `Agreed products, ${said}`, {});
  const head = ws.getRow(5);
  ["Area", "Product", "Quantity", "Unit price", "Total", "Currency"].forEach((h, n) => {
    const c = head.getCell(n + 1);
    c.value = h; c.font = { name: "Calibri", size: 10, bold: true, color: { argb: INK } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEAD } };
    c.alignment = { vertical: "middle", horizontal: n >= 2 && n <= 4 ? "right" : "left" };
    c.border = { bottom: { style: "thin", color: { argb: RULE } } };
  });
  const rows = lines.map((l) => ({ ...l, areas: areas.filter((a) => a.linkId === l.id), sort: areas.find((a) => a.linkId === l.id)?.sort ?? 1e9 }))
    .filter((l) => l.areas.length) // a product outside the areas takes no part in the project
    .sort((a, b) => a.sort - b.sort);
  let r = 6;
  for (const l of rows) {
    const row = ws.getRow(r);
    row.getCell(1).value = l.areas.map((a) => a.name).join(", ");
    row.getCell(2).value = l.title;
    row.getCell(3).value = Number(l.quantity);
    row.getCell(4).value = l.price != null ? Number(l.price) : null;
    row.getCell(5).value = l.price != null ? { formula: `C${r}*D${r}`, result: Math.round(Number(l.quantity) * Number(l.price) * 100) / 100 } : null;
    row.getCell(6).value = l.currency;
    for (let c = 1; c <= 6; c++) {
      const cell = row.getCell(c);
      cell.font = { name: "Calibri", size: 10, color: { argb: INK } };
      cell.alignment = { vertical: "top", horizontal: c >= 3 && c <= 5 ? "right" : "left", wrapText: c <= 2 };
      cell.border = { bottom: { style: "hair", color: { argb: RULE } } };
    }
    row.getCell(4).numFmt = "#,##0.00"; row.getCell(5).numFmt = "#,##0.00";
    r++;
  }
  // One total per currency, never a sum across currencies.
  for (const cur of [...new Set(rows.map((l) => l.currency))]) {
    r++;
    const row = ws.getRow(r);
    row.getCell(2).value = `Total ${cur}`;
    row.getCell(5).value = Math.round(rows.filter((l) => l.currency === cur && l.price != null).reduce((a, l) => a + Number(l.quantity) * Number(l.price), 0) * 100) / 100;
    row.getCell(5).numFmt = "#,##0.00";
    row.getCell(6).value = cur;
    for (const c of [2, 5, 6]) { row.getCell(c).font = { name: "Calibri", size: 10, bold: true, color: { argb: INK } }; row.getCell(c).alignment = { horizontal: c === 5 ? "right" : "left" }; }
  }
  const file = await wb.xlsx.writeBuffer();
  return new NextResponse(new Uint8Array(file as ArrayBuffer), {
    headers: { ...PRIVATE_FILE_HEADERS, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": disposition("attachment", `${p.code} agreed products ${day}.xlsx`) },
  });
}
