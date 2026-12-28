import "server-only";
import ExcelJS from "exceljs";
import { WHO_ORDERS } from "./boq";
import { FINISH } from "./quote-labels";

/**
 * The BOQ as an Excel workbook (spec 4.8.4): the studio's header, the 11 columns, strict per-currency subtotals with
 * no grand total across currencies (OD-05), and availability shown as coloured fills (OD-15).
 */

export type XlsxLine = {
  title: string; areas: string[]; quantity: string; unitPrice: string; supplier: string | null; quoteNumber: string | null;
  finish: "green" | "yellow" | "red" | null; finishNotes: string | null; lead: string | null; who: "firm" | "client"; currency: string;
  flagged: boolean; notes: Array<{ author: string; body: string; at: Date }>;
};

export type XlsxInput = {
  studio: { name: string; phone: string | null; email: string | null; website: string | null; address: string | null };
  project: { code: string; name: string; clientName: string | null };
  boq: { version: number; status: "draft" | "final" | "superseded"; promotedAt: Date | null; promotedBy: string | null };
  lines: XlsxLine[];
  timeZone: string;
};

const INK = "FF2D251F", MUTED = "FF8A7F75", RULE = "FFD9D0C3", HEAD_FILL = "FFF0EBE2";
const FILLS = {
  green: { fill: "FFDDE8D3", ink: "FF4E6A3E" },
  yellow: { fill: "FFF5E6C4", ink: "FF8A5F1C" },
  red: { fill: "FFF2D5CC", ink: "FF9A3F2A" },
} as const;
const MONEY = "#,##0.00";
const COLUMNS: Array<{ header: string; width: number; align?: "right" }> = [
  { header: "Product", width: 42 }, { header: "Quantity", width: 9, align: "right" }, { header: "Unit price", width: 13, align: "right" },
  { header: "Total", width: 14, align: "right" }, { header: "Supplier", width: 22 }, { header: "Quotation #", width: 17 },
  { header: "Finishes", width: 13 }, { header: "Lead time", width: 14 }, { header: "Who orders", width: 11 },
  { header: "Currency", width: 9 }, { header: "Notes", width: 50 },
];
const STATUS = { draft: "Draft", final: "Final", superseded: "Replaced" } as const;

const day = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone }).format(d);

/** Rough count of wrapped lines, so rows open tall enough to read without Excel having to re-measure them. */
const wrapped = (text: string, width: number) => text.split("\n").reduce((n, part) => n + Math.max(1, Math.ceil(part.length / (width * 1.1))), 0);

export async function boqWorkbook(i: XlsxInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "presents.design";
  wb.created = new Date();
  const ws = wb.addWorksheet("Agreed products", {
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 } },
    headerFooter: { oddFooter: "&L&8&K8A7F75Page &P of &N" },
  });
  ws.columns = COLUMNS.map((c) => ({ width: c.width }));

  const text = (row: number, value: string, opts: Partial<ExcelJS.Font> = {}) => {
    const cell = ws.getCell(row, 1);
    cell.value = value;
    cell.font = { name: "Calibri", size: 10, color: { argb: MUTED }, ...opts };
  };
  text(1, i.studio.name, { size: 16, bold: true, color: { argb: INK } });
  const contact = [i.studio.phone, i.studio.email, i.studio.website].filter(Boolean).join("   ·   ");
  if (contact) text(2, contact);
  if (i.studio.address) text(3, i.studio.address);
  text(5, `Bill of quantities   ·   ${i.project.code}   ·   ${i.project.name}`, { size: 12, bold: true, color: { argb: INK } });
  if (i.project.clientName) text(6, `Client: ${i.project.clientName}`);
  const when = i.boq.promotedAt
    ? `promoted ${day(i.boq.promotedAt, i.timeZone)}${i.boq.promotedBy ? ` by ${i.boq.promotedBy}` : ""}`
    : `exported ${day(new Date(), i.timeZone)}`;
  text(7, `Version ${i.boq.version}, ${STATUS[i.boq.status]}   ·   ${when}`);

  const HEAD = 9;
  const head = ws.getRow(HEAD);
  COLUMNS.forEach((c, n) => {
    const cell = head.getCell(n + 1);
    cell.value = c.header;
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: INK } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEAD_FILL } };
    cell.alignment = { vertical: "middle", horizontal: c.align ?? "left" };
    cell.border = { bottom: { style: "thin", color: { argb: RULE } } };
  });
  head.height = 20;

  const first = HEAD + 1;
  i.lines.forEach((l, n) => {
    const r = first + n;
    const row = ws.getRow(r);
    const priced = Number(l.unitPrice) !== 0;
    const notes = [
      l.flagged ? "Price to check: a newer quotation changed it." : null,
      priced ? null : "No price yet.",
      l.finishNotes ? `Supplier: ${l.finishNotes}` : null,
      ...l.notes.map((x) => `${day(x.at, i.timeZone)}, ${x.author}: ${x.body}`),
    ].filter(Boolean).join("\n");
    row.getCell(1).value = l.areas.length
      ? { richText: [{ text: l.title, font: { name: "Calibri", size: 10, color: { argb: INK } } }, { text: `\n${l.areas.join(", ")}`, font: { name: "Calibri", size: 9, color: { argb: MUTED } } }] }
      : l.title;
    row.getCell(2).value = Number(l.quantity);
    row.getCell(3).value = priced ? Number(l.unitPrice) : null;
    row.getCell(4).value = { formula: `B${r}*C${r}`, result: Math.round(Number(l.quantity) * Number(l.unitPrice) * 100) / 100 };
    row.getCell(5).value = l.supplier ?? "";
    row.getCell(6).value = l.quoteNumber ?? "";
    row.getCell(7).value = l.finish ? FINISH[l.finish].label : "";
    row.getCell(8).value = l.lead ?? "";
    row.getCell(9).value = WHO_ORDERS[l.who];
    row.getCell(10).value = l.currency;
    row.getCell(11).value = notes;
    for (let c = 1; c <= COLUMNS.length; c++) {
      const cell = row.getCell(c);
      if (c !== 1 || !l.areas.length) cell.font = { name: "Calibri", size: 10, color: { argb: INK } };
      cell.alignment = { vertical: "top", horizontal: COLUMNS[c - 1].align ?? "left", wrapText: c === 1 || c === 5 || c === 8 || c === 11 };
      cell.border = { bottom: { style: "hair", color: { argb: RULE } } };
    }
    row.getCell(3).numFmt = MONEY;
    row.getCell(4).numFmt = MONEY;
    if (l.finish) {
      const f = FILLS[l.finish];
      row.getCell(7).fill = { type: "pattern", pattern: "solid", fgColor: { argb: f.fill } };
      row.getCell(7).font = { name: "Calibri", size: 10, bold: true, color: { argb: f.ink } };
    }
    if (l.flagged) row.getCell(3).font = { name: "Calibri", size: 10, bold: true, color: { argb: FILLS.yellow.ink } };
    const lines = Math.max(
      wrapped(l.title, COLUMNS[0].width) + (l.areas.length ? 1 : 0),
      notes ? wrapped(notes, COLUMNS[10].width) : 1,
      wrapped(l.supplier ?? "", COLUMNS[4].width),
    );
    row.height = Math.max(18, lines * 13 + 5);
  });

  // Strict per-currency subtotals (OD-05), as formulas so they follow any edit made in Excel.
  const last = first + Math.max(i.lines.length, 1) - 1;
  const currencies = [...new Set(i.lines.map((l) => l.currency))].sort();
  currencies.forEach((cur, n) => {
    const r = last + 2 + n;
    const total = i.lines.filter((l) => l.currency === cur).reduce((t, l) => t + Math.round(Number(l.quantity) * Number(l.unitPrice) * 100), 0) / 100;
    const row = ws.getRow(r);
    row.getCell(3).value = `Total in ${cur}`;
    row.getCell(3).alignment = { horizontal: "right" };
    row.getCell(4).value = { formula: `SUMIF(J${first}:J${last},"${cur}",D${first}:D${last})`, result: total };
    row.getCell(4).numFmt = MONEY;
    row.getCell(10).value = cur;
    for (const c of [3, 4, 10]) row.getCell(c).font = { name: "Calibri", size: 10, bold: true, color: { argb: INK } };
    row.getCell(4).border = { top: { style: "thin", color: { argb: INK } } };
  });

  ws.views = [{ state: "frozen", xSplit: 1, ySplit: HEAD, topLeftCell: `B${first}`, activeCell: `A${first}` }];
  ws.autoFilter = { from: { row: HEAD, column: 1 }, to: { row: HEAD, column: COLUMNS.length } };
  ws.pageSetup.printTitlesRow = `${HEAD}:${HEAD}`;

  return Buffer.from(await wb.xlsx.writeBuffer());
}
