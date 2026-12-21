import "server-only";
import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import { mockAiOn, withModel } from "./ai-models";
import type { Finish } from "./quote-labels";

/**
 * Reads a supplier's quotation (PDF, photo or email text) into the studio's quote form (spec 4.6 channels A and C,
 * 7.4). The model maps the supplier's lines onto the products the studio asked this supplier to price, and flags per
 * field whether a person should check it: plain booleans, never confidence scores. Nothing is saved here.
 */

export type ReadItem = { id: string; title: string; sku: string | null; quantity: string; notes: string | null };
export type ReadFile = { bytes: Uint8Array; mediaType: string };
export type CheckFields = Record<string, string[]>;
export type QuoteReading = {
  currency: string | null; reference: string | null; validUntil: string | null; notes: string | null;
  lines: Record<string, { price: string; lead: string; finish: Finish | ""; note: string }>;
  /** Per requested product (by its id), and "quote" for the quote's own fields: the fields a person should check. */
  check: CheckFields;
  /** Products in the quotation that match none of the requested ones. */
  others: string[];
  model: string;
};

/** Gemini takes at most about 20 MB in one request, and files travel base64-encoded. */
export const READ_MAX_BYTES = 14 * 1024 * 1024;
export const READ_MAX_FILES = 5;

export class QuoteReadError extends Error {
  constructor(readonly code: "too_big" | "failed") { super(code); }
}

const SYSTEM = `You read a supplier's quotation for an interior design studio and fill in the studio's quote form. The studio asked this supplier to price the REQUESTED PRODUCTS. The quotation can be a PDF, a photo or scan, or the text of an email, in any language (often Greek, English or Italian). An email may quote the studio's own request below the supplier's answer: that part is the studio's request, never the supplier's answer.

Use only what the quotation states. Never invent prices, dates or codes. When a value is missing, give null and set its needsHumanCheck to true.

For each requested product that the quotation prices or answers, give one line with the product's number from the REQUESTED PRODUCTS list. Match by product code first, then by name, description and quantity. Leave out requested products the quotation doesn't mention. Put products in the quotation that match none of the requested products in otherLines as short names.

Line fields:
- unitPrice: the price of one unit that the studio pays, as a plain number (1.234,50 becomes 1234.5). When a line shows a list price and a discount or a net price, use the net price after the discount. Use the price before VAT when the quotation shows both. When it gives only a total for several units, divide by the quantity on that line. When one product comes in several options at different prices, use the option that matches the requested product.
- leadTime: the production or delivery time as written, for example "6-8 weeks" or "in stock". When the quotation gives a delivery date instead, write that date.
- availability: "available" when the product is quoted as requested; "conditional" when it is quoted with a change or a condition (another finish or size, a minimum order, part of the quantity, a price still to be confirmed); "unavailable" when the supplier says they can't supply it.
- note: any change or condition, in a few words, in the quotation's language. null when there is none.

Quote fields:
- currency: the ISO 4217 code of the prices (€ is EUR, £ is GBP).
- reference: the supplier's own quotation or offer number.
- validUntil: the date the offer is valid until, as YYYY-MM-DD. When it gives a period such as 30 days, count from the quotation's date.
- notes: terms for the whole quotation (delivery cost, payment terms, whether VAT is included) in at most three short sentences.

needsHumanCheck: true for a field when you inferred, calculated or converted it, when the document is hard to read there, when there were several candidates, or when the quotation contradicts itself. false only when the quotation states the value plainly.`;

const schema = z.object({
  extracted: z.object({
    currency: z.string().nullable().describe("ISO 4217 code, for example EUR"),
    reference: z.string().nullable().describe("The supplier's own quotation number"),
    validUntil: z.string().nullable().describe("YYYY-MM-DD"),
    notes: z.string().nullable().describe("Terms for the whole quotation, at most three short sentences"),
    lines: z.array(z.object({
      product: z.number().int().describe("Number of the requested product, from REQUESTED PRODUCTS"),
      unitPrice: z.number().nullable().describe("Price of one unit the studio pays, as a plain number"),
      leadTime: z.string().nullable().describe('As written, for example "6-8 weeks"'),
      availability: z.enum(["available", "conditional", "unavailable"]).nullable(),
      note: z.string().nullable().describe("A change or condition, in a few words"),
      needsHumanCheck: z.object({ unitPrice: z.boolean(), leadTime: z.boolean(), availability: z.boolean() }),
    })),
    otherLines: z.array(z.string()).describe("Products in the quotation that match none of the requested products"),
  }),
  needsHumanCheck: z.object({ currency: z.boolean(), reference: z.boolean(), validUntil: z.boolean() }),
});
type Raw = z.infer<typeof schema>;

const FINISH_OF = { available: "green", conditional: "yellow", unavailable: "red" } as const;
const CURRENCIES = (() => {
  try { return new Set(Intl.supportedValuesOf("currency")); } catch { return null; }
})();
const clip = (v: string | null | undefined, n: number) => (v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/**
 * Cuts the quoted history off a reply, so the studio's own request below it isn't read as the supplier's answer.
 * Covers the usual English, Greek and Italian reply headers and "> " quoting.
 */
export function stripQuotedReply(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (/^(on\b.+\bwrote:|στις\b.+έγραψε:|il giorno\b.+ha scritto:|le\b.+a écrit\s?:)$/i.test(l)) break;
    if (/^-{2,}\s*(original message|forwarded message|αρχικό μήνυμα|messaggio originale)\s*-{2,}$/i.test(l)) break;
    if (/^_{8,}$/.test(l) && /^(from|από|da):/i.test(lines[i + 1]?.trim() ?? "")) break;
    if (/^(from|από|da):\s.+/i.test(l) && /^(sent|στάλθηκε|inviato|date|ημερομηνία):\s/i.test(lines[i + 1]?.trim() ?? "")) break;
    if (l.startsWith(">")) continue;
    out.push(lines[i]);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

const FORWARD_LINE = /^-{2,}\s*(forwarded message|προωθημένο μήνυμα|messaggio inoltrato|message transféré)\s*-{2,}$/i;
const HEADER_LINE = /^(from|to|cc|date|sent|subject|από|προς|κοιν|ημερομηνία|στάλθηκε|θέμα|da|a|data|inviato|oggetto)\s*:/i;

/** True when an email forwards another one: a forward prefix in the subject, or a forward header in the text. */
export function isForward(subject: string | null | undefined, text: string | null | undefined): boolean {
  if (/^\s*(re:\s*)*(fwd?|fw|προώθηση|πρθ|i|inoltra|tr)\s*:/i.test(subject ?? "")) return true;
  return (text ?? "").split(/\r?\n/).some((l) => FORWARD_LINE.test(l.trim()));
}

/**
 * The forwarded message inside a forward: what follows the first forward header, without that header's From, Date,
 * Subject and To lines. The note above it is the forwarder's own. Text without a forward header comes back as it is.
 */
export function forwardedText(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let start = -1;
  for (let i = 0; i < lines.length && start < 0; i++) {
    const l = lines[i].trim();
    if (FORWARD_LINE.test(l)) start = i + 1;
    else if (/^_{8,}$/.test(l) && /^(from|από|da):/i.test(lines[i + 1]?.trim() ?? "")) start = i + 1;
    else if (/^(from|από|da):\s.+/i.test(l) && /^(sent|στάλθηκε|inviato|date|ημερομηνία|data):\s/i.test(lines[i + 1]?.trim() ?? "")) start = i;
  }
  if (start < 0) return text;
  let i = start;
  while (i < lines.length && (HEADER_LINE.test(lines[i].trim()) || !lines[i].trim())) i++;
  return lines.slice(i).join("\n");
}

/** The sender of the forwarded message, from the forward header's From line. */
export function forwardedSender(text: string): string | null {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const at = lines.findIndex((l, i) => FORWARD_LINE.test(l.trim()) || (/^_{8,}$/.test(l.trim()) && /^(from|από|da):/i.test(lines[i + 1]?.trim() ?? "")));
  const from = lines.slice(at + 1, at + 8).find((l) => /^(from|από|da)\s*:/i.test(l.trim()))
    ?? lines.find((l, i) => /^(from|από|da):\s.+/i.test(l.trim()) && /^(sent|στάλθηκε|inviato|date|ημερομηνία|data):\s/i.test(lines[i + 1]?.trim() ?? ""));
  const m = from ? /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/.exec(from) : null;
  return m ? m[1].toLowerCase() : null;
}

function prompt(items: ReadItem[], a: { supplierName: string; defaultCurrency: string; emailSubject?: string | null; emailText?: string | null; forwarded?: boolean }) {
  const list = items.map((it, n) => [
    `${n + 1}. ${it.title}`, `code: ${it.sku || "none"}`, `quantity: ${Number(it.quantity)}`, it.notes ? `note: ${clip(it.notes, 200)}` : "",
  ].filter(Boolean).join(" | ")).join("\n");
  const parts = [
    `SUPPLIER: ${a.supplierName}`,
    `STUDIO'S USUAL CURRENCY: ${a.defaultCurrency}`,
    `REQUESTED PRODUCTS:\n${list}`,
  ];
  if (a.emailSubject) parts.push(`EMAIL SUBJECT: ${clip(a.emailSubject, 300)}`);
  // A forward from the studio carries the supplier's message below the studio's own note.
  const text = a.emailText ? stripQuotedReply(a.forwarded ? forwardedText(a.emailText) : a.emailText).slice(0, 20_000) : "";
  if (text) parts.push(`EMAIL TEXT:\n${text}`);
  return parts.join("\n\n");
}

/** Turns the model's answer into the form's values, keeping only what fits the request. */
export function toReading(raw: Raw, items: ReadItem[], defaultCurrency: string, model: string): QuoteReading {
  const x = raw.extracted;
  const check: CheckFields = {};
  const flag = (key: string, field: string) => {
    const list = (check[key] ??= []);
    if (!list.includes(field)) list.push(field);
  };

  const currency = clip(x.currency, 3).toUpperCase();
  const goodCurrency = /^[A-Z]{3}$/.test(currency) && (!CURRENCIES || CURRENCIES.has(currency));
  if (!goodCurrency || raw.needsHumanCheck.currency) flag("quote", "currency");
  const reference = clip(x.reference, 60) || null;
  if (reference && raw.needsHumanCheck.reference) flag("quote", "reference");
  const vu = clip(x.validUntil, 10);
  const validUntil = /^\d{4}-\d{2}-\d{2}$/.test(vu) && !Number.isNaN(Date.parse(`${vu}T00:00:00Z`)) ? vu : null;
  if ((x.validUntil && !validUntil) || (validUntil && raw.needsHumanCheck.validUntil)) flag("quote", "validUntil");

  const lines: QuoteReading["lines"] = {};
  for (const l of x.lines) {
    const it = Number.isInteger(l.product) ? items[l.product - 1] : undefined;
    if (!it || lines[it.id]) continue;
    const price = l.unitPrice != null && Number.isFinite(l.unitPrice) && l.unitPrice >= 0 && l.unitPrice < 1e11 ? l.unitPrice.toFixed(2) : "";
    const finish: Finish | "" = l.availability ? FINISH_OF[l.availability] : price ? "yellow" : "";
    const note = (l.note ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
    if (!price && !note && finish !== "red") continue;
    lines[it.id] = { price, lead: clip(l.leadTime, 80), finish, note };
    if (price && l.needsHumanCheck.unitPrice) flag(it.id, "price");
    if (!price && finish !== "red") flag(it.id, "price");
    if (l.leadTime && l.needsHumanCheck.leadTime) flag(it.id, "lead");
    if (!l.availability || l.needsHumanCheck.availability) flag(it.id, "finish");
  }
  return {
    currency: goodCurrency ? currency : defaultCurrency, reference, validUntil,
    notes: (x.notes ?? "").trim().slice(0, 2000) || null, lines, check,
    others: x.otherLines.map((o) => clip(o, 120)).filter(Boolean).slice(0, 10), model,
  };
}

/** Local development only (CAPTURE_MOCK_AI=1): a fixed answer, so the steps around the model can be tested. */
async function mockModel(items: ReadItem[], hint: string): Promise<LanguageModel> {
  const { MockLanguageModelV4 } = await import("ai/test");
  if (/MOCK-FAIL/.test(hint)) throw new QuoteReadError("failed");
  const none = /MOCK-NO-PRICES/i.test(hint);
  const answer: Raw = {
    extracted: {
      currency: null, reference: "Q-MOCK-1", validUntil: null, notes: "Delivery to Athens included.",
      lines: none ? [] : items.map((_, i) => {
        const last = i === items.length - 1 && items.length > 1;
        return {
          product: i + 1, unitPrice: 100 * (i + 1) + 0.5, leadTime: "6-8 weeks", availability: last ? "conditional" as const : "available" as const,
          note: last ? "Only in natural oak" : null, needsHumanCheck: { unitPrice: last, leadTime: false, availability: false },
        };
      }),
      otherLines: none ? [] : ["Delivery and assembly"],
    },
    needsHumanCheck: { currency: true, reference: false, validUntil: false },
  };
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: JSON.stringify(answer) }],
      finishReason: { unified: "stop", raw: undefined },
      usage: { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } },
      warnings: [],
    }),
  });
}

export async function readQuotation(a: {
  files: ReadFile[]; items: ReadItem[]; supplierName: string; defaultCurrency: string;
  emailSubject?: string | null; emailText?: string | null; forwarded?: boolean; hint?: string;
}): Promise<QuoteReading> {
  if (!a.items.length) throw new QuoteReadError("failed");
  const files = a.files.slice(0, READ_MAX_FILES);
  if (files.reduce((n, f) => n + f.bytes.byteLength, 0) > READ_MAX_BYTES) throw new QuoteReadError("too_big");
  const run = async (model: LanguageModel | string) => {
    const res = await generateText({
      model,
      system: SYSTEM,
      messages: [{
        role: "user",
        content: [
          { type: "text", text: prompt(a.items, a) },
          ...files.map((f) => ({ type: "file" as const, mediaType: f.mediaType, data: f.bytes })),
        ],
      }],
      output: Output.object({ schema }),
      abortSignal: AbortSignal.timeout(120_000),
    });
    return toReading(res.output, a.items, a.defaultCurrency, res.finalStep.response.modelId);
  };
  if (mockAiOn()) return run(await mockModel(a.items, `${a.hint ?? ""} ${a.emailText ?? ""}`));
  return withModel(run);
}
