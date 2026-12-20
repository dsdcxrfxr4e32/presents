import "server-only";
import ExcelJS from "exceljs";
import type { Tracking } from "./tracking";

/** Tracking as an Excel workbook (spec 5.2 tracking.can_export): one project's list, or what is in transit. */

export type TrackXlsxRow = {
  project: string | null; title: string; areas: string[]; supplier: string | null; who: string; quantity: string;
  status: Tracking; statusLabel: string; orderDate: string | null; shipDate: string | null; deliveryDate: string | null; late: boolean; note: string | null;
};

export type TrackXlsxInput = { studio: string; heading: string; sub: string | null; exported: string; view: "project" | "transit"; rows: TrackXlsxRow[] };

const INK = "FF2D251F", MUTED = "FF8A7F75", RULE = "FFD9D0C3", HEAD_FILL = "FFF0EBE2", LATE = "FF9A3F2A";
const FILLS: Partial<Record<Tracking, { fill: string; ink: string }>> = {
  ordered: { fill: "FFF5E6C4", ink: "FF8A5F1C" }, in_production: { fill: "FFF5E6C4", ink: "FF8A5F1C" }, in_transit: { fill: "FFF5E6C4", ink: "FF8A5F1C" },
  delivered: { fill: "FFDDE8D3", ink: "FF4E6A3E" }, issue: { fill: "FFF2D5CC", ink: "FF9A3F2A" },
};
const DATE = "d mmm yyyy";

type Col = { header: string; width: number; value: (r: TrackXlsxRow) => ExcelJS.CellValue; date?: boolean; align?: "right"; kind?: "status" | "delivery" };

const asDate = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00Z`) : null);

const PROJECT_COLS: Col[] = [
  { header: "Product", width: 40, value: (r) => r.title }, { header: "Areas", width: 22, value: (r) => r.areas.join(", ") || null },
  { header: "Supplier", width: 22, value: (r) => r.supplier }, { header: "Who orders", width: 11, value: (r) => r.who },
  { header: "Quantity", width: 9, value: (r) => Number(r.quantity), align: "right" }, { header: "Status", width: 14, value: (r) => r.statusLabel, kind: "status" },
  { header: "Ordered", width: 13, value: (r) => asDate(r.orderDate), date: true }, { header: "Shipped", width: 13, value: (r) => asDate(r.shipDate), date: true },
  { header: "Delivery", width: 13, value: (r) => asDate(r.deliveryDate), date: true, kind: "delivery" }, { header: "Latest note", width: 48, value: (r) => r.note },
];
const TRANSIT_COLS: Col[] = [
  { header: "Project", width: 30, value: (r) => r.project }, { header: "Product", width: 38, value: (r) => r.title },
  { header: "Supplier", width: 22, value: (r) => r.supplier }, { header: "Who orders", width: 11, value: (r) => r.who },
  { header: "Quantity", width: 9, value: (r) => Number(r.quantity), align: "right" }, { header: "Shipped", width: 13, value: (r) => asDate(r.shipDate), date: true },
  { header: "Expected delivery", width: 17, value: (r) => asDate(r.deliveryDate), date: true, kind: "delivery" }, { header: "Latest note", width: 48, value: (r) => r.note },
];

export async function trackingWorkbook(i: TrackXlsxInput): Promise<Buffer> {
  const cols = i.view === "project" ? PROJECT_COLS : TRANSIT_COLS;
  const wb = new ExcelJS.Workbook();
  wb.creator = "presents.design";
  wb.created = new Date();
  const ws = wb.addWorksheet(i.view === "project" ? "Tracking" : "In transit", {
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 } },
    headerFooter: { oddFooter: "&L&8&K8A7F75Page &P of &N" },
  });
  ws.columns = cols.map((c) => ({ width: c.width }));

  const line = (row: number, value: string, font: Partial<ExcelJS.Font>) => {
    const cell = ws.getCell(row, 1);
    cell.value = value;
    cell.font = { name: "Calibri", size: 10, color: { argb: MUTED }, ...font };
  };
  line(1, i.studio, { size: 16, bold: true, color: { argb: INK } });
  line(2, i.heading, { size: 12, bold: true, color: { argb: INK } });
  if (i.sub) line(3, i.sub, {});
  line(4, `Exported ${i.exported}`, {});

  const head = 6;
  cols.forEach((c, n) => {
    const cell = ws.getCell(head, n + 1);
    cell.value = c.header;
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: INK } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEAD_FILL } };
    cell.border = { bottom: { style: "thin", color: { argb: RULE } } };
    cell.alignment = { vertical: "middle", horizontal: c.align ?? "left" };
  });
  ws.getRow(head).height = 20;

  i.rows.forEach((r, n) => {
    const row = ws.getRow(head + 1 + n);
    cols.forEach((c, k) => {
      const cell = row.getCell(k + 1);
      cell.value = c.value(r);
      cell.font = { name: "Calibri", size: 10, color: { argb: INK } };
      cell.alignment = { vertical: "top", horizontal: c.align ?? "left", wrapText: !c.date };
      cell.border = { bottom: { style: "hair", color: { argb: RULE } } };
      if (c.date) cell.numFmt = DATE;
      if (c.kind === "status" && FILLS[r.status]) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: FILLS[r.status]!.fill } };
        cell.font = { name: "Calibri", size: 10, color: { argb: FILLS[r.status]!.ink } };
      }
      if (c.kind === "delivery" && r.late) {
        cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: LATE } };
        cell.note = "The expected delivery date has passed.";
      }
    });
    const longest = Math.max(1, ...cols.map((c) => {
      const v = c.value(r);
      return typeof v === "string" ? Math.ceil(v.length / (c.width * 1.1)) : 1;
    }));
    row.height = Math.max(18, 14 * longest + 4);
  });

  ws.views = [{ state: "frozen", ySplit: head }];
  if (i.rows.length) ws.autoFilter = { from: { row: head, column: 1 }, to: { row: head + i.rows.length, column: cols.length } };
  ws.pageSetup.printTitlesRow = `${head}:${head}`;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
