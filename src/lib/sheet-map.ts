import { parseMoney } from "./money";
import type { Cell, SheetData } from "./sheet-read";

/**
 * Turns a studio's own sheet into lines of the project's list (founder, 22 Dec 2026: the list needs area, price,
 * link, notes and whether the client approved). The sheet is taken as it is: headings in English or Greek, in any
 * order, with section lines such as "LIVING ROOM" between the products. What can't be read with certainty is
 * brought in anyway and marked to check; nothing gets a score.
 */

export const FIELDS = ["name", "area", "price", "link", "notes", "supplier", "quantity", "client", "cost"] as const;
export type Field = (typeof FIELDS)[number];
export const FIELD_LABEL: Record<Field, string> = {
  name: "Product", area: "Area", price: "Price", link: "Link", notes: "Notes", supplier: "Supplier", quantity: "Quantity",
  client: "Client approved", cost: "Supplier's price",
};
/** The parts of a line that can be marked to check in the list. */
export const CHECKS = ["name", "area", "price", "link", "client", "quantity", "cost"] as const;
export type Check = (typeof CHECKS)[number];

export type Column = {
  index: number;
  /** The heading as written in the sheet, or "Column C" when the sheet has none. */
  heading: string;
  samples: string[];
  field: Field | null;
  /** True when the app chose this from what the column holds, not from a heading it knows. */
  guessed: boolean;
};
export type Mapping = { headerRow: number; columns: Column[] };

export type Line = {
  /** The row in the sheet, counted from 1 as Excel shows it. */
  row: number;
  name: string; area: string | null; price: string | null; roughPct: number | null; link: string | null; notes: string | null;
  supplier: string | null; quantity: string | null; client: "yes" | "no" | null; cost: string | null;
  check: Check[];
};

/** One line's identity on a project's list: its name and its web link. */
export const lineKey = (name: string, link: string | null) => `${name.replace(/\s+/g, " ").trim().toLowerCase()}\n${link ?? ""}`;

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9α-ω]+/g, " ").trim();

/**
 * Headings studios use, in English and Greek, without accents. A phrase matches as whole words; one ending in *
 * matches any word that starts with it. The first list that matches wins, in this order.
 */
const HEADINGS: [Field, string[]][] = [
  ["cost", ["cost", "trade", "net price", "purchase", "wholesale", "supplier price", "supplier s price", "suppliers price", "buy price", "buying price", "τιμη αγορας", "κοστος", "χονδρικη"]],
  ["client", ["approved", "approval", "client", "status", "decision", "ok", "εγκρισ*", "εγκριθηκε", "πελατη*", "κατασταση"]],
  ["link", ["link", "links", "url", "web", "website", "webpage", "source", "hyperlink", "συνδεσμος", "λινκ", "ιστοσελιδα"]],
  ["area", ["area", "room", "zone", "space", "location", "floor", "χωρος", "δωματιο", "περιοχη", "οροφος"]],
  ["supplier", ["supplier", "brand", "vendor", "manufacturer", "maker", "company", "store", "shop", "προμηθευτης", "εταιρεια", "μαρκα", "κατασκευαστης", "καταστημα"]],
  ["quantity", ["qty", "quantity", "pcs", "pieces", "units", "no of", "count", "τεμ", "τεμαχια", "ποσοτητα"]],
  ["notes", ["note", "notes", "comment", "comments", "remark", "remarks", "observations", "σχολια", "παρατηρησεις", "σημειωσεις"]],
  ["price", ["price", "unit price", "rrp", "retail", "τιμη", "τιμη μοναδας", "τιμη πωλησης"]],
  ["name", ["item", "product", "description", "name", "title", "article", "piece", "object", "ειδος", "περιγραφη", "προιον", "ονομα", "αντικειμενο", "τιτλος"]],
];
/** Columns that look like a price but aren't the one to bring in. */
const NOT_A_PRICE = ["total", "subtotal", "amount", "sum", "vat", "tax", "discount", "συνολο", "φπα", "εκπτωση", "αξια"];
const TOTAL_LINE = ["subtotal", "sub total", "grand total", "total", "sum", "συνολο", "γενικο συνολο", "μερικο συνολο"];

/** Whether the plain text holds one of the phrases as whole words. */
function has(text: string, phrases: string[]): boolean {
  const t = ` ${text} `;
  return phrases.some((p) => (p.endsWith("*") ? t.includes(` ${p.slice(0, -1)}`) : t.includes(` ${p} `)));
}
const startsWith = (text: string, phrases: string[]) => phrases.some((p) => text === p || text.startsWith(`${p} `));
const notAPrice = (heading: string) => has(plain(heading), NOT_A_PRICE) && !has(plain(heading), ["unit", "μοναδας"]);

function fieldOfHeading(heading: string): Field | null {
  const h = plain(heading);
  if (!h || notAPrice(heading)) return null;
  // "Client price" is a price, "Supplier" alone is a supplier, "Supplier price" is a cost.
  if (has(h, ["client", "selling", "sale", "πωλησης", "πελατη*"]) && has(h, ["price", "τιμη"])) return "price";
  for (const [f, phrases] of HEADINGS) if (has(h, phrases)) return f;
  return null;
}

const colName = (i: number) => { let s = ""; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const filled = (r: Cell[] | undefined) => (r ?? []).filter((c) => c.text).length;
const looksLikeMoney = (c: Cell) => c.num != null || /^[€$£]?\s*\d[\d.,\s]*\s*(€|eur|usd|gbp|\$|£)?$/i.test(c.text);

/** Reads the sheet's headings and decides what each column holds. */
export function mapSheet(sheet: SheetData): Mapping {
  const rows = sheet.rows;
  // The heading row is the one, near the top, where the most cells are headings we know.
  let headerRow = -1, best = 1;
  for (let r = 0; r < Math.min(rows.length, 25); r++) {
    const known = (rows[r] ?? []).filter((c) => c.text && c.num == null && fieldOfHeading(c.text)).length;
    if (known > best) { best = known; headerRow = r; }
  }
  const width = Math.max(0, ...rows.slice(0, 400).map((r) => r.length));
  const body = rows.slice(headerRow + 1).filter((r) => filled(r) > 1).slice(0, 200);
  const columns: Column[] = [];
  const taken = new Set<Field>();
  for (let i = 0; i < width; i++) {
    const cells = body.map((r) => r[i]).filter((c): c is Cell => Boolean(c?.text));
    if (!cells.length) continue;
    const heading = headerRow >= 0 ? rows[headerRow][i]?.text ?? "" : "";
    let field = heading ? fieldOfHeading(heading) : null;
    if (field && taken.has(field)) field = null;
    if (field) taken.add(field);
    columns.push({ index: i, heading: heading || `Column ${colName(i)}`, samples: [...new Set(cells.map((c) => c.text))].slice(0, 3), field, guessed: false });
  }
  // What no heading said, the columns' own contents can: a column of web addresses, of numbers, of words.
  const share = (col: Column, test: (c: Cell) => boolean) => {
    const cells = body.map((r) => r[col.index]).filter((c): c is Cell => Boolean(c?.text));
    return cells.length ? cells.filter(test).length / cells.length : 0;
  };
  const free = () => columns.filter((c) => !c.field && !notAPrice(c.heading));
  const guess = (field: Field, pick: (cols: Column[]) => Column | undefined) => {
    if (taken.has(field)) return;
    const col = pick(free());
    if (col) { col.field = field; col.guessed = true; taken.add(field); }
  };
  guess("link", (cols) => cols.find((c) => share(c, (x) => Boolean(x.link)) >= 0.5));
  guess("name", (cols) => cols.filter((c) => share(c, (x) => x.num == null && !x.link && x.text.length > 2) >= 0.7)
    .sort((a, b) => share(b, (x) => x.text.length > 12) - share(a, (x) => x.text.length > 12))[0]);
  if (headerRow < 0) guess("price", (cols) => cols.filter((c) => share(c, looksLikeMoney) >= 0.7).pop());
  return { headerRow, columns };
}

const YES = /^(y|yes|ok|okay|approved?|accepted|confirmed|true|x|v|ναι|εγκριθηκε|εγκρινεται|εγκριση|οκ)$/;
const NO = /^(n|no|rejected|declined|false|οχι|απορριφθηκε|απορριπτεται)$/;

/** A price cell as studios write it: a number, "€1.250,00", "~900", "900 ±15%". */
function readPrice(c: Cell | undefined): { price: string | null; roughPct: number | null; unread: string | null } {
  // An empty cell, or the dash a sheet puts where there is no price yet, is no price and nothing to check.
  if (!c?.text || /^[-–—.\s]+$/.test(c.text)) return { price: null, roughPct: null, unread: null };
  if (c.num != null) return c.num >= 0 && c.num < 1e12 ? { price: c.num.toFixed(2), roughPct: null, unread: null } : { price: null, roughPct: null, unread: c.text };
  const pm = c.text.match(/^(.*?)\s*(?:±|\+\s*-|\+\/-)\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*%?$/);
  const about = /^(~|≈|c\.|ca\.?|approx\.?|about|περιπου)\s*/i;
  const body = (pm ? pm[1] : c.text).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(about, "").replace(/\/\s*(pc|piece|unit|τεμ)\.?$/i, "").trim();
  try {
    const price = parseMoney(body);
    if (!price) return { price: null, roughPct: null, unread: c.text };
    const pct = pm ? Number(pm[2].replace(",", ".")) : about.test(c.text.normalize("NFD").replace(/[\u0300-\u036f]/g, "")) ? 10 : null;
    return { price, roughPct: pct != null && pct > 0 && pct <= 100 ? pct : null, unread: null };
  } catch {
    return { price: null, roughPct: null, unread: c.text };
  }
}

/** Every product line of the sheet under this mapping, with what to check on each. */
export function linesOf(sheet: SheetData, mapping: Mapping): { lines: Line[]; skipped: number; areasFromSections: boolean } {
  const at = (f: Field) => mapping.columns.find((c) => c.field === f);
  const col = Object.fromEntries(FIELDS.map((f) => [f, at(f)])) as Record<Field, Column | undefined>;
  const guessed = (f: Field) => Boolean(col[f]?.guessed);
  const lines: Line[] = [];
  let section: string | null = null, skipped = 0, areasFromSections = false;
  if (!col.name) return { lines, skipped, areasFromSections };

  for (let r = mapping.headerRow + 1; r < sheet.rows.length; r++) {
    const row = sheet.rows[r] ?? [];
    const cells = row.filter((c) => c.text);
    if (!cells.length) continue;
    const get = (f: Field) => (col[f] ? row[col[f].index] : undefined);
    const name = (get("name")?.text ?? "").slice(0, 200);
    const first = cells[0].text;
    if (startsWith(plain(first), TOTAL_LINE) || startsWith(plain(name), TOTAL_LINE)) { skipped++; continue; }
    // A line with one cell of words and nothing else. In a sheet with no area column it is a section heading, the area
    // of the lines under it, as long as fuller lines follow it. Otherwise it is a product that has only its name so far.
    if (cells.length === 1 && cells[0].num == null && !cells[0].link) {
      const next = sheet.rows.slice(r + 1).find((x) => x?.some((c) => c.text));
      const heading = !col.area && Boolean(next) && next!.filter((c) => c.text).length > 1;
      if (heading) { section = first.slice(0, 80); areasFromSections = true; continue; }
      if (!name) { skipped++; continue; }
    }
    if (!name) { skipped++; continue; }

    const check = new Set<Check>();
    const notes: string[] = [];
    const say = (text: string | undefined) => { if (text) notes.push(text); };
    say(get("notes")?.text);
    if (guessed("name")) check.add("name");

    let area = (get("area")?.text ?? "").slice(0, 80) || null;
    if (!area && section) area = section;
    if (area && (guessed("area") || /[,;/&+]|\band\b|\bκαι\b/i.test(area))) check.add("area");

    const p = readPrice(get("price"));
    if (p.unread) { check.add("price"); say(`Price in the sheet: ${p.unread}`); }
    else if (p.price && (guessed("price") || p.price === "0.00")) check.add("price");
    const price = p.price === "0.00" ? null : p.price;

    const c = readPrice(get("cost"));
    if (c.unread) { check.add("cost"); say(`Supplier's price in the sheet: ${c.unread}`); }

    const linkCell = get("link");
    const link = linkCell?.link ?? row.find((x) => x.link)?.link ?? null;
    if (linkCell?.text && !linkCell.link) { check.add("link"); say(`Link in the sheet: ${linkCell.text}`); }
    else if (link && (guessed("link") || !linkCell?.link) && col.link) check.add("link");

    const q = get("quantity");
    let quantity: string | null = null;
    if (q?.text) {
      const n = q.num ?? Number(q.text.replace(",", ".").replace(/[^\d.]/g, ""));
      if (Number.isFinite(n) && n > 0 && n < 1e7) quantity = n.toFixed(2);
      else { check.add("quantity"); say(`Quantity in the sheet: ${q.text}`); }
    }

    const mark = get("client")?.text ?? "";
    const said = plain(mark);
    let client: "yes" | "no" | null = null;
    if (/^[✓✔☑]+$/.test(mark)) client = "yes";
    else if (/^[✗✘☒]+$/.test(mark)) client = "no";
    else if (said) {
      if (YES.test(said)) client = "yes";
      else if (NO.test(said)) client = "no";
      else { check.add("client"); say(`Client in the sheet: ${get("client")!.text}`); }
    }

    lines.push({
      row: r + 1, name, area, price, roughPct: price ? p.roughPct : null, link: link && link.length <= 2000 ? (/^https?:\/\//i.test(link) ? link : `https://${link}`) : null,
      notes: notes.join("\n").slice(0, 2000) || null, supplier: (get("supplier")?.text ?? "").slice(0, 120) || null, quantity, client,
      cost: c.price && c.price !== "0.00" ? c.price : null, check: [...check],
    });
  }
  return { lines, skipped, areasFromSections };
}
