import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, isNull, like, or, sql, ne } from "drizzle-orm";
import { schema, systemDb, withTenantContext } from "@/db";
import { leadText, onQuoteInUse } from "./boq";
import { sha256 } from "./crypto";
import { firmUrl } from "./hosts";
import { clientPrice, parseMoney, type Formula } from "./money";
import { FINISHES, LINE_CHECKS, QUOTE_CHECKS, parseLeadTime, type CheckFields, type Finish, type QuoteDraft, type SupplierItem } from "./quote-labels";
import { quoteFileLabel } from "./quote-files";
import type { QuoteReading } from "./quote-reading";
import type { requireSession } from "./session";
import { requestNo } from "./request-name";

export * from "./quote-labels";

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];
type Session = Awaited<ReturnType<typeof requireSession>>;

/** randomToken(32): 43 URL-safe characters. Only its SHA-256 is stored (spec 2.5.1, OD-13). */
export const RFQ_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const RFQ_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const rfqUrl = (firmSlug: string, token: string) => firmUrl(firmSlug, `/supplier-rfq/${token}`);

/** Spec 4.5: [PRJ-XXX] Request for Quotation — {rfq_number}. */
export const rfqSubject = (projectCode: string, rfqNumber: string) => `[${projectCode}] Request for quotation ${requestNo(rfqNumber)}`;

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

/** The studio has confirmed a quote itself, which ends the supplier's answering. One that filled in by itself does not. */
export const confirmedByHand = (rfqId: string) =>
  and(eq(schema.quotes.rfqId, rfqId), eq(schema.quotes.status, "confirmed"), isNotNull(schema.quotes.confirmedBy));

/** The supplier's own answer on their page, while they can still change it: waiting for review, or filled in by itself. */
export const openAnswer = (rfqId: string, supplierId: string) => and(
  eq(schema.quotes.rfqId, rfqId), eq(schema.quotes.supplierId, supplierId), eq(schema.quotes.sourceChannel, "supplier_portal"),
  or(eq(schema.quotes.status, "draft_ai_review"), and(eq(schema.quotes.status, "confirmed"), isNull(schema.quotes.confirmedBy))),
);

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
    const own = await tx.select({ id: q.id, status: q.status, confirmedBy: q.confirmedBy, number: q.quoteNumber, validUntil: q.validUntil, notes: q.notes, file: q.sourceBlobUrl, updatedAt: q.updatedAt })
      .from(q).where(and(eq(q.rfqId, r.id), eq(q.supplierId, r.supplierId), eq(q.sourceChannel, "supplier_portal"), ne(q.status, "superseded"))).orderBy(desc(q.updatedAt)).limit(1);
    const [confirmed] = await tx.select({ id: q.id }).from(q).where(confirmedByHand(r.id)).limit(1);
    const last = own[0] ?? null;
    let draft: QuoteDraft | null = null;
    if (last) {
      const l = schema.quoteLines;
      const lines = await tx.select({ linkId: l.projectLinkId, price: l.unitTradePrice, currency: l.currency, lead: l.leadTimeText, finish: l.finishStatus, note: l.finishNotes })
        .from(l).where(eq(l.quoteId, last.id));
      const byLink = await tx.select({ id: i.id, linkId: i.projectLinkId }).from(i).where(eq(i.rfqId, r.id));
      draft = {
        currency: lines[0]?.currency ?? p?.currency ?? f.currency, reference: last.number === r.number ? "" : last.number,
        validUntil: last.validUntil ?? "", notes: last.notes ?? "", fileName: last.file ? quoteFileLabel(last.file) : null,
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
      /** The supplier's answer that is still open to changes; their file goes in its folder. */
      draftQuoteId: last && (last.status === "draft_ai_review" || (last.status === "confirmed" && !last.confirmedBy)) ? last.id : null,
    };
  });
}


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
  if (reference.length > 60) return { error: "Keep the quotation reference under 60 characters.", field: "reference" };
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
  if (!lines.length && !unpriced.length) return { error: "Add a price for at least one product, or a note saying why you cannot supply it.", field: items[0] ? `price:${items[0].id}` : undefined };
  return { data: { currency, reference: reference || null, validUntil: validUntil || null, notes: notes || null, lines, unpriced } };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The quote's own id (its file's folder) and the address of a file the browser stored for it, if any. */
export function readQuoteRefs(form: FormData): { quoteId: string; fileUrl: string | null } | QuoteFormError {
  const quoteId = String(form.get("quoteId") ?? "");
  if (!UUID_RE.test(quoteId)) return { error: "This page is out of date. Reload it and try again." };
  const fileUrl = String(form.get("fileUrl") ?? "").trim();
  return { quoteId: quoteId.toLowerCase(), fileUrl: fileUrl || null };
}

/** The fields still marked for checking, as the form sends them back: only known products and field names. */
export function readChecks(form: FormData, itemIds: string[]): { lines: CheckFields; quote: string[] } {
  let raw: unknown = null;
  try { raw = JSON.parse(String(form.get("checks") ?? "{}")); } catch { raw = null; }
  const lines: CheckFields = {};
  let quote: string[] = [];
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (!Array.isArray(v)) continue;
      const names = v.map(String);
      if (k === "quote") quote = (QUOTE_CHECKS as readonly string[]).filter((f) => names.includes(f));
      else if (itemIds.includes(k)) {
        const keep = (LINE_CHECKS as readonly string[]).filter((f) => names.includes(f));
        if (keep.length) lines[k] = keep;
      }
    }
  }
  return { lines, quote };
}

/** Flags as the database keeps them (spec 2.5.4 ai_needs_check_fields): { price: true, lead: true }. */
export const checkRecord = (fields: string[] | undefined) => Object.fromEntries((fields ?? []).map((f) => [f, true])) as Record<string, boolean>;
export const checkList = (rec: Record<string, boolean> | null | undefined) => Object.entries(rec ?? {}).filter(([, v]) => v).map(([k]) => k);

/** Writes the quote's lines for the request's products, replacing any it had (a draft is edited as a whole). */
export async function writeQuoteLines(
  tx: Tx, firmId: string, quoteId: string, input: QuoteInput, items: Array<{ id: string; linkId: string; cardId: string }>, checks: CheckFields = {},
) {
  await tx.delete(schema.quoteLines).where(eq(schema.quoteLines.quoteId, quoteId));
  const rows = input.lines.flatMap((l) => {
    const it = items.find((x) => x.id === l.itemId);
    return it ? [{
      firmId, quoteId, projectLinkId: it.linkId, productCardId: it.cardId, unitTradePrice: l.price, currency: input.currency,
      leadTimeDays: l.leadDays, leadTimeText: l.lead, finishStatus: l.finish, finishNotes: l.note, aiNeedsCheckFields: checkRecord(checks[it.id]),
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

/* ---------- a quote's prices go onto the products (spec 3.5.1, 4.6 step 4) ---------- */

export type ConfirmOutcome = "confirmed" | "missing" | "not_draft" | "project_locked" | "no_lines";
/** Why a supplier's answer waits for a person instead of filling in by itself. */
export type FillOutcome = Exclude<ConfirmOutcome, "confirmed"> | "filled" | "other_currency" | "ordered";

export const FILL_WAITS: Partial<Record<FillOutcome, string>> = {
  other_currency: "It is in another currency than the project's prices, so it waits for you to accept it.",
  ordered: "One of these products is already ordered, so it waits for you to accept it.",
};

type QuoteActor = { firmId: string; kind: "user"; userId: string; label: string } | { firmId: string; kind: "supplier"; userId: null; label: string };

/** A person confirms a quote. From then on the supplier can't change their answer. */
export const confirmQuote = (tx: Tx, s: Session, quoteId: string): Promise<ConfirmOutcome> =>
  applyQuote(tx, { firmId: s.firm.id, kind: "user", userId: s.user.id, label: s.user.fullName }, quoteId) as Promise<ConfirmOutcome>;

/**
 * Founder, 28 Dec 2026: "you should be able also to partially accept the quotation and just accept any specific item".
 * One product of a quote is accepted and takes its price; the quote's other products keep waiting. When the last one
 * is accepted the quote counts as accepted whole.
 */
export const acceptQuoteLine = (tx: Tx, s: Session, quoteId: string, linkId: string): Promise<ConfirmOutcome> =>
  applyQuote(tx, { firmId: s.firm.id, kind: "user", userId: s.user.id, label: s.user.fullName }, quoteId, linkId) as Promise<ConfirmOutcome>;

/**
 * Founder, 28 Dec 2026: "rejects per item", "reject item or reject offer". One product of a quote, or every product
 * nobody decided yet, is turned down: its price never reaches the project and it stops waiting. When nothing waits
 * any more the quote is closed: accepted if any product of it was accepted, rejected otherwise.
 */
export async function rejectQuoteLines(tx: Tx, s: Session, quoteId: string, onlyLink?: string): Promise<"rejected" | "missing" | "not_draft" | "no_lines"> {
  const q = schema.quotes, l = schema.quoteLines;
  const [quote] = await tx.select({ id: q.id, status: q.status, projectId: q.projectId }).from(q).where(eq(q.id, quoteId)).for("update").limit(1);
  if (!quote) return "missing";
  if (quote.status !== "draft_ai_review") return "not_draft";
  const every = await tx.select({ id: l.id, linkId: l.projectLinkId, acceptedAt: l.acceptedAt, rejectedAt: l.rejectedAt }).from(l).where(eq(l.quoteId, quoteId));
  const waits = every.filter((x) => x.acceptedAt == null && x.rejectedAt == null);
  const lines = waits.filter((x) => !onlyLink || x.linkId === onlyLink);
  if (!lines.length && (onlyLink || every.length)) return "no_lines";
  const now = new Date();
  if (lines.length) await tx.update(l).set({ rejectedAt: now }).where(inArray(l.id, lines.map((x) => x.id)));
  if (lines.length === waits.length) {
    const some = every.some((x) => x.acceptedAt != null);
    await tx.update(q).set(some ? { status: "confirmed", confirmedBy: s.user.id, confirmedAt: now, updatedAt: now } : { status: "rejected", updatedAt: now }).where(eq(q.id, quoteId));
  } else await tx.update(q).set({ updatedAt: now }).where(eq(q.id, quoteId));
  await tx.update(schema.projects).set({ updatedAt: now }).where(eq(schema.projects.id, quote.projectId));
  return "rejected";
}

/**
 * Founder, 24 Dec 2026: when a supplier sends a quotation, the prices fill in by themselves. The quote counts as
 * confirmed with nobody's name on it (`confirmed_by` null), which leaves the supplier free to correct it.
 * A currency other than the one the product's prices are in, or a product already ordered, waits for a person.
 */
export async function fillFromQuote(tx: Tx, firmId: string, quoteId: string): Promise<FillOutcome> {
  const out = await applyQuote(tx, { firmId, kind: "supplier", userId: null, label: "" }, quoteId);
  return out === "confirmed" ? "filled" : out;
}

/** A supplier's answer that filled in by itself opens up again, so their correction can take its place. */
export async function reopenFilledQuote(tx: Tx, quoteId: string) {
  const lines = (await tx.select({ id: schema.quoteLines.id }).from(schema.quoteLines).where(eq(schema.quoteLines.quoteId, quoteId))).map((x) => x.id);
  if (lines.length) {
    await tx.update(schema.projectLinks).set({ activeQuoteLineId: null }).where(inArray(schema.projectLinks.activeQuoteLineId, lines));
    await tx.update(schema.boqLines).set({ pendingQuoteLineId: null }).where(inArray(schema.boqLines.pendingQuoteLineId, lines));
  }
  await tx.update(schema.quotes).set({ status: "draft_ai_review", confirmedAt: null }).where(eq(schema.quotes.id, quoteId));
}

/**
 * Founder, 28 Dec 2026: "I need to have all the version history of all quotations that are received for every
 * product." Before a supplier's changed answer is written over the earlier one, the earlier one is kept as a quote
 * of its own, marked replaced, with the day and hour it was sent. Its lines carry no decision, so it prices nothing.
 */
export async function keepVersion(tx: Tx, quoteId: string) {
  const [old] = await tx.select().from(schema.quotes).where(eq(schema.quotes.id, quoteId)).limit(1);
  if (!old) return;
  const lines = await tx.select().from(schema.quoteLines).where(eq(schema.quoteLines.quoteId, quoteId));
  if (!lines.length) return;
  const [copy] = await tx.insert(schema.quotes).values({
    firmId: old.firmId, projectId: old.projectId, supplierId: old.supplierId, rfqId: old.rfqId, quoteNumber: old.quoteNumber, quoteDate: old.quoteDate,
    validUntil: old.validUntil, sourceChannel: old.sourceChannel, status: "superseded", sourceBlobUrl: old.sourceBlobUrl, notes: old.notes,
    createdBy: old.createdBy, createdAt: old.createdAt, updatedAt: old.updatedAt,
  }).returning({ id: schema.quotes.id });
  await tx.insert(schema.quoteLines).values(lines.map((l) => ({
    firmId: l.firmId, quoteId: copy.id, projectLinkId: l.projectLinkId, productCardId: l.productCardId, unitTradePrice: l.unitTradePrice,
    unitPublicPrice: l.unitPublicPrice, currency: l.currency, leadTimeDays: l.leadTimeDays, leadTimeText: l.leadTimeText, finishStatus: l.finishStatus,
    finishNotes: l.finishNotes, createdAt: l.createdAt,
  })));
}

/**
 * One transaction: the quote becomes confirmed, newest-quote-wins is worked out again for each of its products by
 * (quote_date DESC, confirmed_at DESC), and where this quote wins its price, currency, availability and lead time
 * are written onto the project's product, with the client price worked out again unless it is a custom price. The
 * library card learns the supplier price too. A product already on the BOQ gets the exclamation mark when its client
 * price changes (OD-02), never a new price. When the quote fills in by itself, an approved product keeps its client price.
 */
async function applyQuote(tx: Tx, by: QuoteActor, quoteId: string, onlyLink?: string): Promise<ConfirmOutcome | "other_currency" | "ordered"> {
  const q = schema.quotes;
  const [quote] = await tx.select({
    id: q.id, status: q.status, projectId: q.projectId, number: q.quoteNumber, supplierId: q.supplierId, supplier: schema.suppliers.name, createdBy: schema.projects.createdBy,
  }).from(q).innerJoin(schema.suppliers, eq(schema.suppliers.id, q.supplierId)).innerJoin(schema.projects, eq(schema.projects.id, q.projectId))
    .where(eq(q.id, quoteId)).for("update", { of: q }).limit(1);
  if (!quote) return "missing";
  if (quote.status !== "draft_ai_review") return "not_draft";
  const [p] = await tx.select({ status: schema.projects.status, markup: schema.firms.defaultMarkupPct }).from(schema.projects)
    .innerJoin(schema.firms, eq(schema.firms.id, schema.projects.firmId)).where(eq(schema.projects.id, quote.projectId)).limit(1);
  if (p?.status !== "active") return "project_locked";
  const l = schema.quoteLines, L = schema.projectLinks, C = schema.productCards;
  const every = await tx.select({ id: l.id, linkId: l.projectLinkId, price: l.unitTradePrice, currency: l.currency, acceptedAt: l.acceptedAt, rejectedAt: l.rejectedAt }).from(l).where(eq(l.quoteId, quoteId));
  // The products this acceptance is about: one of them, or all that nobody accepted or rejected yet.
  const waits = every.filter((x) => x.acceptedAt == null && x.rejectedAt == null);
  const lines = waits.filter((x) => !onlyLink || x.linkId === onlyLink);
  if (!lines.length) return "no_lines";
  const whole = lines.length === waits.length;

  const linkIds = [...new Set(lines.map((x) => x.linkId))];
  // Lock the products in a stable order so two confirmations touching the same products can't deadlock.
  const links = await tx.select().from(L).where(inArray(L.id, linkIds)).orderBy(asc(L.id)).for("update");
  const auto = by.kind === "supplier";
  if (auto) {
    if (links.some((k) => k.trackingStatus !== "not_ordered")) return "ordered";
    const priced = (k: (typeof links)[number]) => k.snapshotPublicPrice != null || k.snapshotClientPrice != null || k.snapshotTradePrice != null;
    if (links.some((k) => priced(k) && lines.some((x) => x.linkId === k.id && x.currency !== k.currency))) return "other_currency";
  }

  const now = new Date();
  await tx.update(l).set({ acceptedAt: now }).where(inArray(l.id, lines.map((x) => x.id)));
  if (whole) await tx.update(q).set({ status: "confirmed", confirmedBy: by.userId, confirmedAt: now, updatedAt: now }).where(eq(q.id, quoteId));
  else await tx.update(q).set({ updatedAt: now }).where(eq(q.id, quoteId));
  const label = auto ? quote.supplier : by.label;

  for (const link of links) {
    const [winner] = await tx.select({
      id: l.id, quoteId: l.quoteId, price: l.unitTradePrice, currency: l.currency, finish: l.finishStatus, finishNotes: l.finishNotes,
      leadDays: l.leadTimeDays, leadText: l.leadTimeText, checks: l.aiNeedsCheckFields,
    }).from(l).innerJoin(q, eq(q.id, l.quoteId))
      .where(and(eq(l.projectLinkId, link.id), or(eq(q.status, "confirmed"), isNotNull(l.acceptedAt)), eq(q.projectId, quote.projectId)))
      .orderBy(desc(q.quoteDate), sql`coalesce(${l.acceptedAt}, ${q.confirmedAt}) desc nulls last`, desc(l.createdAt), desc(l.id)).limit(1);
    if (!winner) continue;
    await tx.update(l).set({ isWinningLine: false }).where(and(eq(l.projectLinkId, link.id), eq(l.isWinningLine, true)));
    await tx.update(l).set({ isWinningLine: true }).where(eq(l.id, winner.id));
    const wins = winner.quoteId === quoteId;
    if (wins) {
      let formula = link.pricingFormulaType as Formula, value = link.pricingFormulaValue, price = link.snapshotClientPrice;
      // Founder, 28 Dec 2026 ("Keep approved price, flag the line"): once the client said yes, or the studio marked
      // it ready, a supplier's new price never moves the client price. A higher one leaves what it was on the line,
      // which reads "Supplier price up"; raising the client price is the designer's own step.
      const [flag] = await tx.select({ kind: schema.itemFlags.kind }).from(schema.itemFlags)
        .where(eq(schema.itemFlags.projectLinkId, link.id)).orderBy(desc(schema.itemFlags.createdAt), desc(schema.itemFlags.id)).limit(1);
      const agreed = (link.linkStatus === "approved" || flag?.kind === "client_yes") && price != null;
      const was = agreed && link.snapshotTradePrice != null && Number(winner.price) > Number(link.snapshotTradePrice) ? (link.supplierPriceWas ?? link.snapshotTradePrice) : agreed ? link.supplierPriceWas : null;
      if (!agreed && !link.isCustomPrice) {
        // With no price for the client yet, the studio's usual percentage starts it, as when a price is typed in the list.
        if (price == null && value == null && p.markup != null) { formula = "trade_plus_pct"; value = String(Number(p.markup)); }
        price = clientPrice(formula, value, winner.price, link.snapshotPublicPrice, price) ?? price;
      }
      const checks = link.checkFields.filter((f) => f !== "cost");
      if (auto && winner.checks?.price) checks.push("cost");
      await tx.update(L).set({
        activeQuoteLineId: winner.id, snapshotTradePrice: winner.price, currency: winner.currency, finishStatus: winner.finish,
        finishNotes: winner.finishNotes, leadTimeDays: winner.leadDays, leadTimeText: winner.leadText, snapshotClientPrice: price,
        pricingFormulaType: formula, pricingFormulaValue: value, checkFields: checks, quoteNotNeeded: false, updatedAt: now,
        // Founder, 28 Dec 2026 ("Supplier follows the accepted price"): the line is now this supplier's. The product in the library keeps its own.
        snapshotSupplierId: quote.supplierId, supplierPriceWas: was, quoteUnavailable: false, quoteUnavailableNote: null,
      }).where(eq(L.id, link.id));
      await onQuoteInUse(tx, by.kind === "user" ? by : { firmId: by.firmId, userId: quote.createdBy, label, kind: "supplier" }, quote.projectId, link.id, {
        quoteLineId: winner.id, quoteId, quoteNumber: quote.number, supplierId: quote.supplierId, supplierName: quote.supplier,
        finish: winner.finish, finishNotes: winner.finishNotes, leadText: leadText(winner.leadText, winner.leadDays),
      });
      // The product itself (founder, 24 Dec 2026: "also in the master data"). Its other prices keep their currency.
      const [card] = await tx.select().from(C).where(eq(C.id, link.productCardId)).for("update").limit(1);
      const bare = card && card.publicPrice == null && card.tradePrice == null && card.clientPrice == null;
      if (card && (bare || card.currency === winner.currency)) {
        const forClient = card.isCustomPrice ? card.clientPrice
          : clientPrice(card.pricingFormulaType as Formula, card.pricingFormulaValue, winner.price, card.publicPrice, card.clientPrice) ?? card.clientPrice;
        await tx.update(C).set({
          tradePrice: winner.price, currency: winner.currency, clientPrice: forClient, supplierId: card.supplierId ?? quote.supplierId, updatedAt: now,
        }).where(eq(C.id, card.id));
      }
    }
    const own = lines.find((x) => x.linkId === link.id);
    await tx.insert(schema.cardActivityLogs).values({
      firmId: by.firmId, productCardId: link.productCardId, projectId: quote.projectId, eventType: "quote_received",
      actorType: by.kind, actorUserId: by.userId, actorLabel: label,
      metadata: { quote: quote.number, supplier: quote.supplier, price: own?.price, currency: own?.currency, inUse: wins, ...(auto ? { sent: true } : {}) },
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

/* ---------- a quote the AI read (spec 4.6 channels A and C) ---------- */

/** The quote form's starting values from what the AI read. Every field stays editable before saving. */
export function draftFromReading(r: QuoteReading, items: Array<{ id: string }>, fileUrl: string | null): QuoteDraft {
  return {
    currency: r.currency ?? "", reference: r.reference ?? "", validUntil: r.validUntil ?? "", notes: r.notes ?? "",
    fileName: fileUrl ? quoteFileLabel(fileUrl) : null, fileUrl,
    lines: Object.fromEntries(items.map((it) => [it.id, r.lines[it.id] ?? { price: "", lead: "", finish: "", note: "" }])),
    check: r.check,
  };
}

/** What a read quote saves as, when no person fills in the form (an email reply). Null when nothing was priced. */
export function inputFromReading(r: QuoteReading, items: Array<{ id: string; title: string }>, fallbackCurrency: string): QuoteInput | null {
  const lines: QuoteInput["lines"] = [];
  const unpriced: QuoteInput["unpriced"] = [];
  for (const it of items) {
    const l = r.lines[it.id];
    if (!l) continue;
    if (!l.price) {
      if (l.note || l.finish === "red") unpriced.push({ itemId: it.id, note: l.note || "Can't supply it." });
      continue;
    }
    lines.push({ itemId: it.id, price: l.price, lead: l.lead || null, leadDays: l.lead ? parseLeadTime(l.lead) : null, finish: l.finish || "yellow", note: l.note || null });
  }
  if (!lines.length) return null;
  return { currency: r.currency ?? fallbackCurrency, reference: r.reference, validUntil: r.validUntil, notes: r.notes, lines, unpriced };
}
