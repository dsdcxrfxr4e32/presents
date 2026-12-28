import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";

/**
 * The supplier's own copy of what they sent (founder, 28 Dec 2026: "with everything he has put inside, made into a
 * PDF ... they still want to keep something as a proof"). One A4 document from the saved answer; it holds only what
 * the supplier typed and the studio's request, never a client, a client price or another supplier.
 */
export type QuoteCopy = {
  studio: string; supplier: string; requestNumber: string; projectCode: string; reference: string | null;
  /** As the supplier should read them, already formatted. */
  submittedOn: string; validUntil: string | null; currency: string; fileName: string | null; notes: string | null;
  lines: Array<{ title: string; sku: string | null; quantity: string; price: string | null; lead: string | null; availability: string | null; note: string | null }>;
};

const font = (file: string) => readFile(join(process.cwd(), "src/app/fonts/pdf", file));
const INK = rgb(0.086, 0.086, 0.086), MUTED = rgb(0.435, 0.392, 0.349), LINE = rgb(0.85, 0.82, 0.77), BAND = rgb(0.937, 0.918, 0.886);
const W = 595.28, H = 841.89, M = 48;

/** Letters the font can't draw would stop the whole document, so they become a question mark. */
const safe = (f: PDFFont, s: string) => { const set = new Set(f.getCharacterSet()); return [...s.replace(/\s+/g, " ")].map((c) => (set.has(c.codePointAt(0)!) ? c : "?")).join(""); };
function wrap(f: PDFFont, text: string, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let line = "";
    for (const word of safe(f, para).split(" ")) {
      let w = word;
      while (f.widthOfTextAtSize(w, size) > width && w.length > 1) { // one very long word
        let n = w.length; while (n > 1 && f.widthOfTextAtSize(w.slice(0, n), size) > width) n--;
        if (line) { out.push(line); line = ""; }
        out.push(w.slice(0, n)); w = w.slice(n);
      }
      const next = line ? `${line} ${w}` : w;
      if (f.widthOfTextAtSize(next, size) > width && line) { out.push(line); line = w; } else line = next;
    }
    out.push(line);
  }
  return out;
}
export const money = (v: string | number, currency: string) => { try { return new Intl.NumberFormat("en-IE", { style: "currency", currency }).format(Number(v)); } catch { return `${Number(v).toFixed(2)} ${currency}`; } };

export async function quoteCopyPdf(d: QuoteCopy): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const [reg, bold] = await Promise.all([doc.embedFont(await font("NotoSans-Regular.ttf"), { subset: true }), doc.embedFont(await font("NotoSans-Bold.ttf"), { subset: true })]);
  doc.setTitle(`Quotation ${d.reference ?? d.requestNumber}`); doc.setAuthor(d.supplier); doc.setCreator("presents.design");
  let page: PDFPage = doc.addPage([W, H]), y = H - M;
  const text = (s: string, x: number, size: number, f = reg, color = INK) => page.drawText(safe(f, s), { x, y, size, font: f, color });
  const right = (s: string, x: number, size: number, f = reg, color = INK) => { const t = safe(f, s); page.drawText(t, { x: x - f.widthOfTextAtSize(t, size), y, size, font: f, color }); };
  const foot = () => { const s = "A copy of the quotation as it was submitted through presents.design"; page.drawText(s, { x: M, y: 28, size: 8, font: reg, color: MUTED }); };
  const room = (need: number, again?: () => void) => { if (y - need < 56) { foot(); page = doc.addPage([W, H]); y = H - M; again?.(); } };

  text(d.studio, M, 11, bold, MUTED); y -= 30;
  text("Quotation submitted", M, 24, bold); y -= 26;
  text(`${d.supplier} to ${d.studio}`, M, 11, reg, MUTED); y -= 26;

  const facts: [string, string | null][] = [
    ["Request", d.requestNumber], ["Project", d.projectCode || null], ["Your reference", d.reference], ["Submitted", d.submittedOn],
    ["Valid until", d.validUntil], ["Currency", d.currency], ["Attached file", d.fileName],
  ];
  for (const [k, v] of facts) { if (!v) continue; text(k, M, 9.5, reg, MUTED); text(v, M + 96, 9.5); y -= 15; }
  y -= 10;

  // Product, quantity, unit price, line total, lead time, availability
  const col = { title: M + 8, qty: 286, price: 348, total: 412, lead: 424, avail: W - M - 8 };
  const head = () => {
    page.drawRectangle({ x: M, y: y - 7, width: W - 2 * M, height: 22, color: BAND });
    text("Product", col.title, 8.5, bold); right("Qty", col.qty, 8.5, bold); right("Unit price", col.price, 8.5, bold); right("Total", col.total, 8.5, bold);
    text("Lead time", col.lead, 8.5, bold); right("Availability", col.avail, 8.5, bold); y -= 24;
  };
  head();
  let sum = 0, priced = 0;
  for (const l of d.lines) {
    const title = wrap(reg, l.title, 9.5, 200), lead = wrap(reg, l.lead ?? "–", 9, 56);
    const note = l.note ? wrap(reg, `Note: ${l.note}`, 8.5, 200) : [];
    const h = Math.max(title.length * 12.5 + (l.sku ? 11 : 0) + note.length * 11, lead.length * 12) + 12;
    room(h, head);
    const top = y;
    for (const t of title) { text(t, col.title, 9.5); y -= 12.5; }
    if (l.sku) { text(l.sku, col.title, 8, reg, MUTED); y -= 11; }
    for (const n of note) { text(n, col.title, 8.5, reg, MUTED); y -= 11; }
    const low = y; y = top;
    right(String(Number(l.quantity)), col.qty, 9.5);
    if (l.price != null) {
      const line = Number(l.price) * Number(l.quantity); sum += line; priced++;
      right(money(l.price, d.currency), col.price, 9.5); right(money(line, d.currency), col.total, 9.5, bold);
    } else right("Not priced", col.total, 9, reg, MUTED);
    right(l.availability ?? "–", col.avail, 9);
    for (const t of lead) { text(t, col.lead, 9); y -= 12; }
    y = Math.min(low, y) - 4;
    page.drawLine({ start: { x: M, y: y + 6 }, end: { x: W - M, y: y + 6 }, thickness: 0.5, color: LINE });
    y -= 8;
  }
  if (priced) { room(30); y -= 4; right(`Total, ${priced} of ${d.lines.length} products priced`, col.price, 9.5, reg, MUTED); right(money(sum, d.currency), col.total, 11, bold); y -= 26; }
  if (d.notes) {
    const lines = wrap(reg, d.notes, 9.5, W - 2 * M);
    room(20 + Math.min(lines.length, 6) * 13);
    text("Notes", M, 9.5, bold); y -= 15;
    for (const n of lines) { room(14); text(n, M, 9.5); y -= 13; }
  }
  foot();
  return doc.save();
}
