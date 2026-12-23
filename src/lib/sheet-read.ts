/**
 * Reads a studio's own sheet in the browser, exactly as it sits on the disk: an Excel workbook (.xlsx) or a CSV
 * file. Nothing is uploaded to be read, so a sheet bloated with pictures and formatting is no problem; only the
 * lines the studio chooses to bring in are sent on, one product at a time.
 *
 * An .xlsx file is a zip of XML parts. This reads the parts a product list needs: the cells of every sheet, the
 * links behind them, and the pictures placed over the rows. It runs in the browser only (DOMParser, DecompressionStream).
 */

export type Cell = {
  /** What the cell shows, as plain text. Empty for an empty cell. */
  text: string;
  /** The cell's number, when it holds one. */
  num: number | null;
  /** The web address behind the cell, when it is a link. */
  link: string | null;
};
export type SheetData = {
  name: string;
  /** Rows as they sit in the file, empty ones included, so a row keeps its number. */
  rows: Cell[][];
  /** The first picture placed on each row (row index, counted from 0), as a path inside the file. */
  pictures: Map<number, string>;
};
export type Workbook = {
  sheets: SheetData[];
  /** The picture at a path from `pictures`, ready to shrink and upload. */
  picture: (path: string) => Promise<Blob | null>;
};

export class SheetError extends Error {}

export const MAX_ROWS = 5000;
const EMPTY: Cell = { text: "", num: null, link: null };
const cell = (text: string, num: number | null = null, link: string | null = null): Cell => ({ text, num, link });

/** For a file picker. */
export const SHEET_ACCEPT = ".xlsx,.xlsm,.csv,.tsv,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const SHEET_EXT = /\.(xlsx|xlsm|csv|tsv|xls|numbers|ods)$/i;
export const isSheetFile = (f: File) => SHEET_EXT.test(f.name)
  || ["text/csv", "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"].includes(f.type);

export async function readSheetFile(file: File): Promise<Workbook> {
  const name = file.name.toLowerCase();
  if (/\.(xls|numbers|ods)$/.test(name)) {
    throw new SheetError(name.endsWith(".xls")
      ? "This is an older Excel file (.xls). Open it in Excel, choose Save As, pick Excel Workbook (.xlsx), and drop that one."
      : "This kind of sheet can't be read yet. Export it as Excel (.xlsx) or CSV and drop that one.");
  }
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  const zipped = head[0] === 0x50 && head[1] === 0x4b;
  if (zipped) return readXlsx(buf);
  if (/\.(xlsx|xlsm)$/.test(name)) throw new SheetError("This Excel file couldn't be opened. If it has a password, remove it and drop the file again.");
  return { sheets: [{ name: file.name.replace(/\.[^.]+$/, ""), rows: readCsv(buf), pictures: new Map() }], picture: async () => null };
}

/* ---------- CSV ---------- */

function decode(buf: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    // Excel on a Greek Windows saves CSV in its own code page.
    return new TextDecoder("windows-1253").decode(buf);
  }
}

export function readCsv(buf: ArrayBuffer): Cell[][] {
  const text = decode(buf).replace(/^\uFEFF/, "");
  const firstLine = text.slice(0, text.search(/\r?\n/) === -1 ? text.length : text.search(/\r?\n/));
  const count = (d: string) => firstLine.split(d).length - 1;
  const delim = [";", "\t", ","].sort((a, b) => count(b) - count(a))[0];
  const rows: Cell[][] = [];
  let row: Cell[] = [], field = "", quoted = false;
  const endField = () => { row.push(textCell(field)); field = ""; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === delim) endField();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endField(); rows.push(row); row = [];
      if (rows.length > MAX_ROWS) break;
    } else field += ch;
  }
  if (field !== "" || row.length) { endField(); rows.push(row); }
  return rows;
}

const URL_RE = /^(https?:\/\/|www\.)[^\s]+$/i;
function textCell(raw: string): Cell {
  const text = raw.replace(/\s+/g, " ").trim();
  return cell(text, null, URL_RE.test(text) ? text : null);
}

/* ---------- the zip ---------- */

type Entry = { method: number; csize: number; local: number };

function zipEntries(buf: ArrayBuffer): Map<string, Entry> {
  const v = new DataView(buf);
  let i = buf.byteLength - 22;
  const min = Math.max(0, buf.byteLength - 22 - 65535);
  for (; i >= min; i--) if (v.getUint32(i, true) === 0x06054b50) break;
  if (i < min) throw new SheetError("This Excel file couldn't be opened. Save it again from Excel and drop the new file.");
  const total = v.getUint16(i + 10, true);
  let off = v.getUint32(i + 16, true);
  if (total === 0xffff || off === 0xffffffff) throw new SheetError("This file is too large to read here. Save only the project's sheet as its own file and drop that one.");
  const utf8 = new TextDecoder();
  const out = new Map<string, Entry>();
  for (let n = 0; n < total && off + 46 <= buf.byteLength; n++) {
    if (v.getUint32(off, true) !== 0x02014b50) break;
    const nlen = v.getUint16(off + 28, true), elen = v.getUint16(off + 30, true), clen = v.getUint16(off + 32, true);
    out.set(utf8.decode(new Uint8Array(buf, off + 46, nlen)), { method: v.getUint16(off + 10, true), csize: v.getUint32(off + 20, true), local: v.getUint32(off + 42, true) });
    off += 46 + nlen + elen + clen;
  }
  return out;
}

async function unzip(buf: ArrayBuffer, e: Entry): Promise<Uint8Array<ArrayBuffer>> {
  const v = new DataView(buf);
  const start = e.local + 30 + v.getUint16(e.local + 26, true) + v.getUint16(e.local + 28, true);
  const data = new Uint8Array(buf, start, e.csize);
  if (e.method === 0) return data;
  if (e.method !== 8) throw new SheetError("This Excel file is packed in a way that can't be read here. Save it again from Excel and drop the new file.");
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/* ---------- the workbook ---------- */

const dirOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
/** "xl/worksheets/sheet1.xml" + "../drawings/drawing1.xml" is "xl/drawings/drawing1.xml". */
function resolve(from: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = dirOf(from).split("/").filter(Boolean);
  for (const p of target.split("/")) { if (p === "..") parts.pop(); else if (p !== ".") parts.push(p); }
  return parts.join("/");
}
const relsOf = (path: string) => `${dirOf(path)}_rels/${path.slice(path.lastIndexOf("/") + 1)}.rels`;
const kids = (el: Element | Document, name: string) => Array.from(el.getElementsByTagNameNS("*", name));

/** "C" is 2, "AA" is 26. */
function colOf(ref: string): number {
  let n = 0;
  for (const ch of ref) { const c = ch.charCodeAt(0); if (c < 65 || c > 90) break; n = n * 26 + (c - 64); }
  return n - 1;
}

/** A number as a person reads it in a cell: no trailing noise from how files store fractions. */
const numText = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 1e6) / 1e6));

const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", bmp: "image/bmp" };

async function readXlsx(buf: ArrayBuffer): Promise<Workbook> {
  const entries = zipEntries(buf);
  const utf8 = new TextDecoder();
  const xml = async (path: string): Promise<Document | null> => {
    const e = entries.get(path);
    if (!e) return null;
    const doc = new DOMParser().parseFromString(utf8.decode(await unzip(buf, e)), "application/xml");
    return doc.getElementsByTagName("parsererror").length ? null : doc;
  };
  const rels = async (path: string) => {
    const doc = await xml(relsOf(path));
    const map = new Map<string, { target: string; type: string; external: boolean }>();
    for (const r of doc ? kids(doc, "Relationship") : []) {
      const external = r.getAttribute("TargetMode") === "External";
      const target = r.getAttribute("Target") ?? "";
      map.set(r.getAttribute("Id") ?? "", { target: external ? target : resolve(path, target), type: r.getAttribute("Type") ?? "", external });
    }
    return map;
  };

  const book = await xml("xl/workbook.xml");
  if (!book) throw new SheetError("This file isn't an Excel workbook we can read. Save it as Excel (.xlsx) or CSV and drop that one.");
  const bookRels = await rels("xl/workbook.xml");

  const sharedDoc = await xml("xl/sharedStrings.xml");
  const shared = sharedDoc ? kids(sharedDoc, "si").map((si) => kids(si, "t").filter((t) => t.parentElement?.localName !== "rPh").map((t) => t.textContent ?? "").join("")) : [];

  const sheets: SheetData[] = [];
  for (const s of kids(book, "sheet")) {
    const rel = bookRels.get(s.getAttribute("r:id") ?? s.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ?? "");
    if (!rel || !/worksheet$/.test(rel.type)) continue;
    const doc = await xml(rel.target);
    if (!doc) continue;
    const sheetRels = await rels(rel.target);

    const links = new Map<string, string>();
    for (const h of kids(doc, "hyperlink")) {
      const to = sheetRels.get(h.getAttribute("r:id") ?? "");
      const ref = (h.getAttribute("ref") ?? "").split(":")[0];
      if (to?.external && /^https?:\/\//i.test(to.target) && ref) links.set(ref, to.target);
    }

    const rows: Cell[][] = [];
    for (const r of kids(doc, "row")) {
      const at = Number(r.getAttribute("r")) - 1;
      if (!(at >= 0) || at >= MAX_ROWS) continue;
      const out: Cell[] = [];
      for (const c of kids(r, "c")) {
        const ref = c.getAttribute("r") ?? "";
        const col = colOf(ref);
        if (col < 0 || col > 200) continue;
        const t = c.getAttribute("t");
        const v = kids(c, "v")[0]?.textContent ?? "";
        const f = kids(c, "f")[0]?.textContent ?? "";
        let text = "", num: number | null = null;
        if (t === "s") text = shared[Number(v)] ?? "";
        else if (t === "inlineStr") text = kids(c, "t").map((x) => x.textContent ?? "").join("");
        else if (t === "str") text = v;
        else if (t === "b") text = v === "1" ? "TRUE" : "FALSE";
        else if (t === "e") text = "";
        else if (v !== "" && Number.isFinite(Number(v))) { num = Number(v); text = numText(num); }
        else text = v;
        text = text.replace(/\s+/g, " ").trim();
        // =HYPERLINK("https://…", "name") keeps its address in the formula.
        const formula = /^\s*HYPERLINK\(\s*"([^"]+)"/i.exec(f)?.[1];
        const link = links.get(ref) ?? (formula && /^https?:\/\//i.test(formula) ? formula : URL_RE.test(text) ? text : null);
        while (out.length < col) out.push(EMPTY);
        out[col] = cell(text, num, link);
      }
      while (rows.length < at) rows.push([]);
      rows[at] = out;
    }

    // Pictures placed over the sheet: each belongs to the row its top-left corner sits on.
    const pictures = new Map<number, string>();
    for (const [, d] of sheetRels) {
      if (!/\/drawing$/.test(d.type)) continue;
      const drawing = await xml(d.target);
      if (!drawing) continue;
      const media = await rels(d.target);
      for (const anchor of [...kids(drawing, "twoCellAnchor"), ...kids(drawing, "oneCellAnchor")]) {
        const from = kids(anchor, "from")[0];
        const row = Number(from ? kids(from, "row")[0]?.textContent : NaN);
        const blip = kids(anchor, "blip")[0];
        const id = blip?.getAttribute("r:embed") ?? "";
        const path = media.get(id)?.target;
        const ext = path?.split(".").pop()?.toLowerCase() ?? "";
        if (Number.isFinite(row) && path && IMAGE_TYPES[ext] && entries.has(path) && !pictures.has(row)) pictures.set(row, path);
      }
    }

    if (rows.some((r) => r.some((c) => c.text))) sheets.push({ name: s.getAttribute("name") ?? `Sheet ${sheets.length + 1}`, rows, pictures });
  }
  if (!sheets.length) throw new SheetError("This workbook has no lines to bring in. Check that the project's list is in it.");

  return {
    sheets,
    picture: async (path) => {
      const e = entries.get(path);
      const type = IMAGE_TYPES[path.split(".").pop()?.toLowerCase() ?? ""];
      if (!e || !type) return null;
      try { return new Blob([await unzip(buf, e)], { type }); } catch { return null; }
    },
  };
}
