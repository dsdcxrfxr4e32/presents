import "server-only";
import { and, asc, desc, eq, inArray, like } from "drizzle-orm";
import { schema, systemDb, withTenantContext } from "@/db";
import { leadText, onQuoteInUse } from "./boq";
import { logCard } from "./cards";
import { sha256 } from "./crypto";
import { firmUrl } from "./hosts";
import { clientPrice, parseMoney, type Formula } from "./money";
import { FINISHES, QUOTE_FILE_MAX, parseLeadTime, type Finish, type QuoteDraft, type SupplierItem } from "./quote-labels";
import type { requireSession } from "./session";

export * from "./quote-labels";

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];
type Session = Awaited<ReturnType<typeof requireSession>>;

/** randomToken(32): 43 URL-safe characters. Only its SHA-256 is stored (spec 2.5.1, OD-13). */
export const RFQ_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const RFQ_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const rfqUrl = (firmSlug: string, token: string) => firmUrl(firmSlug, `/supplier-rfq/${token}`);

/** Spec 4.5: [PRJ-XXX] Request for Quotation — {rfq_number}. */
export const rfqSubject = (projectCode: string, rfqNumber: string) => `[${projectCode}] Request for Quotation — ${rfqNumber}`;

/** RFQ-PRJ001-004: the project code without punctuation, then a running number per project. */
export async function nextRfqNumbers(tx: Tx, projectCode: string, n: number): Promise<string[]> {
  const prefix = `RFQ-${projectCode.replace(/[^A-Za-z0-9]/g, "").toUpperCase() || "P"}`;
  const rows = await tx.select({ n: schema.rfqs.rfqNumber }).from(schema.rfqs).where(like(schema.rfqs.rfqNumber, `${prefix}-%`));
  let max = 0;
  for (const r of rows) {
    const tail = r.n.slice(prefix.length + 1);
    if (/^\d+$/.test(tail)) max = Math.max(max, Number(tail));
  }
  return Array.from({ length: n }, (_, i) => `${prefix}-${String(max + i + 1).padStart(3, "0")}`);
}

export type RfqToken = {
  id: string; firmId: string; projectId: string; supplierId: string; createdBy: string;
  number: string; status: (typeof schema.rfqStatus.enumValues)[number]; expiresAt: Date; firmSlug: string;
};

/**
 * Pre-tenant lookup for the supplier's page (spec 5.6): the token is the only credential, and its studio must be
 * the subdomain it was opened on.
 */
export async function resolveRfqToken(token: string, hostSlug: string | null): Promise<RfqToken | null> {
  if (!hostSlug || !RFQ_TOKEN_RE.test(token)) return null;
  const r = schema.rfqs;
  const [row] = await systemDb().select({
    id: r.id, firmId: r.firmId, projectId: r.projectId, supplierId: r.supplierId, createdBy: r.createdBy,
    number: r.rfqNumber, status: r.status, expiresAt: r.uploadTokenExpiresAt, firmSlug: schema.firms.slug,
  }).from(r).innerJoin(schema.firms, eq(schema.firms.id, r.firmId))
    .where(eq(r.uploadTokenHash, sha256(token))).limit(1);
  return row && row.firmSlug === hostSlug ? row : null;
}

export type RfqState = "open" | "expired" | "closed" | "confirmed";

/** OD-13: the supplier can answer and change the answer until the studio confirms it, the request closes or the link expires. */
export function rfqState(a: { status: string; expiresAt: Date; projectStatus: string; confirmed: boolean }, now = new Date()): RfqState {
  if (a.confirmed) return "confirmed";
  if (a.status === "closed" || a.projectStatus !== "active") return "closed";
  if (a.expiresAt.getTime() <= now.getTime()) return "expired";
  return "open";
}


/**
 * Everything the supplier's page shows, read in the studio's tenant context. Spec 5.6 allowlist: studio branding,
 * the supplier's own name, the request's products and the supplier's own answer. Never the client, the project name,
 * client prices, other suppliers' quotes or the BOQ.
 */
export async function loadSupplierView(r: RfqToken) {
  return withTenantContext(r.firmId, async (tx) => {
    const [f] = await tx.select({
      name: schema.firms.name, logoUrl: schema.firms.logoBlobUrl, color: schema.firms.brandPrimaryColor, phone: schema.firms.contactPhone,
      email: schema.firms.contactEmail, website: schema.firms.websiteUrl, address: schema.firms.officeAddress, currency: schema.firms.defaultCurrency,
    }).from(schema.firms).where(eq(schema.firms.id, r.firmId)).limit(1);
    const [sup] = await tx.select({ name: schema.suppliers.name, contactName: schema.suppliers.contactName })
      .from(schema.suppliers).where(eq(schema.suppliers.id, r.supplierId)).limit(1);
    const [p] = await tx.select({ code: schema.projects.projectCode, status: schema.projects.status, currency: schema.projects.defaultCurrency })
      .from(schema.projects).where(eq(schema.projects.id, r.projectId)).limit(1);
    const [rfq] = await tx.select({ createdAt: schema.rfqs.createdAt, sentAt: schema.rfqs.sentAt, message: schema.rfqs.emailBody })
      .from(schema.rfqs).where(eq(schema.rfqs.id, r.id)).limit(1);
    const i = schema.rfqItems;
    const items: SupplierItem[] = await tx.select({ id: i.id, title: i.snapshotTitle, sku: i.snapshotSkuCode, imageUrl: i.snapshotImageBlobUrl, quantity: i.requestedQuantity, notes: i.notes })
      .from(i).where(eq(i.rfqId, r.id)).orderBy(asc(i.snapshotTitle), asc(i.id));
    const q = schema.quotes;
    const own = await tx.select({ id: q.id, status: q.status, number: q.quoteNumber, validUntil: q.validUntil, notes: q.notes, file: q.sourceBlobUrl, updatedAt: q.updatedAt })
      .from(q).where(and(eq(q.rfqId, r.id), eq(q.supplierId, r.supplierId), eq(q.sourceChannel, "supplier_portal"))).orderBy(desc(q.updatedAt)).limit(1);
    const [confirmed] = await tx.select({ id: q.id }).from(q).where(and(eq(q.rfqId, r.id), eq(q.status, "confirmed"))).limit(1);
    const last = own[0] ?? null;
    let draft: QuoteDraft | null = null;
    if (last) {
      const l = schema.quoteLines;
      const lines = await tx.select({ linkId: l.projectLinkId, price: l.unitTradePrice, currency: l.currency, lead: l.leadTimeText, finish: l.finishStatus, note: l.finishNotes })
        .from(l).where(eq(l.quoteId, last.id));
      const byLink = await tx.select({ id: i.id, linkId: i.projectLinkId }).from(i).where(eq(i.rfqId, r.id));
      draft = {
        currency: lines[0]?.currency ?? p?.currency ?? f.currency, reference: last.number === r.number ? "" : last.number,
        validUntil: last.validUntil ?? "", notes: last.notes ?? "", fileName: last.file ? fileLabel(last.file) : null,
        lines: Object.fromEntries(byLink.map((it) => {
          const line = lines.find((x) => x.linkId === it.linkId);
          return [it.id, { price: line?.price ?? "", lead: line?.lead ?? "", finish: line?.finish ?? "", note: line?.note ?? "" }];
        })),
      };
    }
    const state = rfqState({ status: r.status, expiresAt: r.expiresAt, projectStatus: p?.status ?? "completed", confirmed: !!confirmed });
    return {
      studio: f, supplier: sup, projectCode: p?.code ?? "", currency: p?.currency ?? f.currency, items, draft, state,
      requestedAt: (rfq?.sentAt ?? rfq?.createdAt ?? new Date()).toISOString(), message: rfq?.message ?? null,
      answeredAt: last?.updatedAt.toISOString() ?? null, lastStatus: last?.status ?? null,
    };
  });
}

/** "…/quote-a1b2.pdf" -> "quote.pdf"; the stored name carries a random suffix. */
export const fileLabel = (url: string) => (url.toLowerCase().split("?")[0].endsWith(".pdf") ? "quote.pdf" : "quote image");

/* ---------- reading a quote form (supplier page and team entry share it) ---------- */

export type QuoteInput = {
  currency: string; reference: string | null; validUntil: string | null; notes: string | null;
  lines: Array<{ itemId: string; price: string; lead: string | null; leadDays: number | null; finish: Finish; note: string | null }>;
  unpriced: Array<{ itemId: string; note: string }>;
};
export type QuoteFormError = { error: string; field?: string };

const CURRENCIES = (() => {
  try { return new Set(Intl.supportedValuesOf("currency")); } catch { return null; }
})();

export function readQuoteForm(form: FormData, items: Array<{ id: string; title: string }>): { data: QuoteInput } | QuoteFormError {
  const get = (k: string) => String(form.get(k) ?? "").trim();
  const currency = get("currency").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency) || (CURRENCIES && !CURRENCIES.has(currency))) {
    return { error: "Use a three-letter currency code, such as EUR, USD or GBP.", field: "currency" };
  }
  const reference = get("reference");
  if (reference.length > 60) return { error: "Keep the quote reference under 60 characters.", field: "reference" };
  const validUntil = get("validUntil");
  if (validUntil && (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil) || Number.isNaN(Date.parse(`${validUntil}T00:00:00Z`)))) {
    return { error: "That date doesn't look right.", field: "validUntil" };
  }
  const notes = get("notes");
  if (notes.length > 2000) return { error: "Keep the notes under 2,000 characters.", field: "notes" };

  const lines: QuoteInput["lines"] = [];
  const unpriced: QuoteInput["unpriced"] = [];
  for (const it of items) {
    const rawPrice = get(`price:${it.id}`), lead = get(`lead:${it.id}`), note = get(`note:${it.id}`);
    const finish = get(`finish:${it.id}`);
    if (lead.length > 80) return { error: `Keep the lead time for ${it.title} under 80 characters.`, field: `lead:${it.id}` };
    if (note.length > 500) return { error: `Keep the note for ${it.title} under 500 characters.`, field: `note:${it.id}` };
    let price: string | null;
    try { price = parseMoney(rawPrice); } catch { return { error: `The price for ${it.title} doesn't look like an amount.`, field: `price:${it.id}` }; }
    if (price == null) {
      if (note) unpriced.push({ itemId: it.id, note });
      continue;
    }
    if (!(FINISHES as readonly string[]).includes(finish)) {
      return { error: `Choose whether ${it.title} is available, conditional or unavailable.`, field: `finish:${it.id}` };
    }
    lines.push({ itemId: it.id, price, lead: lead || null, leadDays: lead ? parseLeadTime(lead) : null, finish: finish as Finish, note: note || null });
  }
  if (!lines.length) return { error: "Add a price for at least one product.", field: items[0] ? `price:${items[0].id}` : undefined };
  return { data: { currency, reference: reference || null, validUntil: validUntil || null, notes: notes || null, lines, unpriced } };
}

/** The optional file with the quote: a PDF, JPEG or PNG, recognised by its first bytes rather than its name. */
export async function readQuoteFile(form: FormData): Promise<{ bytes: Uint8Array; ext: "pdf" | "jpg" | "png"; type: string } | null | QuoteFormError> {
  const f = form.get("file");
  if (!(f instanceof File) || f.size === 0) return null;
  if (f.size > QUOTE_FILE_MAX) return { error: "The file is larger than 4 MB. Send a smaller PDF or photo.", field: "file" };
  const bytes = new Uint8Array(await f.arrayBuffer());
  const head = Array.from(bytes.slice(0, 8));
  if (head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46) return { bytes, ext: "pdf", type: "application/pdf" };
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { bytes, ext: "jpg", type: "image/jpeg" };
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return { bytes, ext: "png", type: "image/png" };
  return { error: "Attach a PDF, JPEG or PNG file.", field: "file" };
}

/** Writes the quote's lines for the request's products, replacing any it had (a draft is edited as a whole). */
export async function writeQuoteLines(tx: Tx, firmId: string, quoteId: string, input: QuoteInput, items: Array<{ id: string; linkId: string; cardId: string }>) {
  await tx.delete(schema.quoteLines).where(eq(schema.quoteLines.quoteId, quoteId));
  const rows = input.lines.flatMap((l) => {
    const it = items.find((x) => x.id === l.itemId);
    return it ? [{
      firmId, quoteId, projectLinkId: it.linkId, productCardId: it.cardId, unitTradePrice: l.price, currency: input.currency,
      leadTimeDays: l.leadDays, leadTimeText: l.lead, finishStatus: l.finish, finishNotes: l.note,
    }] : [];
  });
  if (rows.length) await tx.insert(schema.quoteLines).values(rows);
}

/** Notes for products left without a price go into the quote's notes, so the team sees why. */
export function quoteNotes(input: QuoteInput, items: Array<{ id: string; title: string }>) {
  const extra = input.unpriced.map((u) => `${items.find((i) => i.id === u.itemId)?.title ?? "Product"}: ${u.note}`);
  const all = [input.notes, extra.length ? `Not priced:\n${extra.join("\n")}` : null].filter(Boolean).join("\n\n");
  return all || null;
}

/* ---------- confirming a quote (spec 3.5.1, 4.6 step 4) ---------- */

export type ConfirmOutcome = "confirmed" | "missing" | "not_draft" | "project_locked" | "no_lines";

/**
 * One transaction: the quote becomes confirmed, newest-quote-wins is worked out again for each of its products by
 * (quote_date DESC, confirmed_at DESC), and where this quote wins its price, currency, availability and lead time
 * are written onto the project's product, with the client price worked out again unless it is a custom price.
 * A product already on the BOQ gets the exclamation mark when its client price changes (OD-02), never a new price.
 */
export async function confirmQuote(tx: Tx, s: Session, quoteId: string): Promise<ConfirmOutcome> {
  const q = schema.quotes;
  const [quote] = await tx.select({ id: q.id, status: q.status, projectId: q.projectId, number: q.quoteNumber, supplierId: q.supplierId, supplier: schema.suppliers.name })
    .from(q).innerJoin(schema.suppliers, eq(schema.suppliers.id, q.supplierId)).where(eq(q.id, quoteId)).for("update", { of: q }).limit(1);
  if (!quote) return "missing";
  if (quote.status !== "draft_ai_review") return "not_draft";
  const [p] = await tx.select({ status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.id, quote.projectId)).limit(1);
  if (p?.status !== "active") return "project_locked";
  const l = schema.quoteLines;
  const lines = await tx.select({ id: l.id, linkId: l.projectLinkId, price: l.unitTradePrice, currency: l.currency }).from(l).where(eq(l.quoteId, quoteId));
  if (!lines.length) return "no_lines";

  const now = new Date();
  await tx.update(q).set({ status: "confirmed", confirmedBy: s.user.id, confirmedAt: now, updatedAt: now }).where(eq(q.id, quoteId));

  const linkIds = [...new Set(lines.map((x) => x.linkId))];
  // Lock the products in a stable order so two confirmations touching the same products can't deadlock.
  const links = await tx.select().from(schema.projectLinks).where(inArray(schema.projectLinks.id, linkIds))
    .orderBy(asc(schema.projectLinks.id)).for("update");
  for (const link of links) {
    const [winner] = await tx.select({
      id: l.id, quoteId: l.quoteId, price: l.unitTradePrice, currency: l.currency, finish: l.finishStatus, finishNotes: l.finishNotes,
      leadDays: l.leadTimeDays, leadText: l.leadTimeText,
    }).from(l).innerJoin(q, eq(q.id, l.quoteId))
      .where(and(eq(l.projectLinkId, link.id), eq(q.status, "confirmed"), eq(q.projectId, quote.projectId)))
      .orderBy(desc(q.quoteDate), desc(q.confirmedAt), desc(l.createdAt), desc(l.id)).limit(1);
    if (!winner) continue;
    await tx.update(l).set({ isWinningLine: false }).where(and(eq(l.projectLinkId, link.id), eq(l.isWinningLine, true)));
    await tx.update(l).set({ isWinningLine: true }).where(eq(l.id, winner.id));
    const wins = winner.quoteId === quoteId;
    if (wins) {
      const price = link.isCustomPrice
        ? link.snapshotClientPrice
        : clientPrice(link.pricingFormulaType as Formula, link.pricingFormulaValue, winner.price, link.snapshotPublicPrice, link.snapshotClientPrice) ?? link.snapshotClientPrice;
      await tx.update(schema.projectLinks).set({
        activeQuoteLineId: winner.id, snapshotTradePrice: winner.price, currency: winner.currency, finishStatus: winner.finish,
        finishNotes: winner.finishNotes, leadTimeDays: winner.leadDays, leadTimeText: winner.leadText, snapshotClientPrice: price, updatedAt: now,
      }).where(eq(schema.projectLinks.id, link.id));
      await onQuoteInUse(tx, { firmId: s.firm.id, userId: s.user.id, label: s.user.fullName, kind: "user" }, quote.projectId, link.id, {
        quoteLineId: winner.id, quoteId, quoteNumber: quote.number, supplierId: quote.supplierId, supplierName: quote.supplier,
        finish: winner.finish, finishNotes: winner.finishNotes, leadText: leadText(winner.leadText, winner.leadDays),
      });
    }
    const own = lines.find((x) => x.linkId === link.id);
    await logCard(tx, s, link.productCardId, "quote_received", quote.projectId, {
      quote: quote.number, supplier: quote.supplier, price: own?.price, currency: own?.currency, inUse: wins,
    });
  }
  await tx.update(schema.projects).set({ updatedAt: now }).where(eq(schema.projects.id, quote.projectId));
  return "confirmed";
}

/** The supplier's or designer's own calendar day, as long as it is within a day of the server's (quote_date). */
export function localDay(local: string | null | undefined): string {
  const utc = new Date().toISOString().slice(0, 10);
  if (!local || !/^\d{4}-\d{2}-\d{2}$/.test(local)) return utc;
  return Math.abs(Date.parse(`${local}T00:00:00Z`) - Date.parse(`${utc}T00:00:00Z`)) <= 86_400_000 ? local : utc;
}

/** A requested quantity as typed: a positive number with up to two decimals. */
export function readQuantity(raw: string, fallback: string): string | null {
  const v = raw.trim().replace(",", ".");
  if (!v) return fallback;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(v) || Number(v) <= 0) return null;
  return Number(v).toFixed(2);
}
