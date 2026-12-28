import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import * as cheerio from "cheerio";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { z } from "zod";
import { schema, systemDb, withTenantContext } from "@/db";
import { readStoredBytes, sniffQuoteFile } from "./blob";
import { storageName } from "./document-files";
import { parseInboxAddress } from "./inbound-address";
import { notifyTeam } from "./notifications";
import { QUOTE_FILE_MAX, QUOTE_FILE_TYPES, quoteFileType } from "./quote-files";
import { forwardedSender, isForward, QuoteReadError, READ_MAX_BYTES, READ_MAX_FILES, readQuotation, type ReadFile } from "./quote-reading";
import { aiTurn } from "./ai-limits";
import { checkRecord, inputFromReading, quoteNotes, writeQuoteLines } from "./quotes";
import { resendApiBase as resendBase } from "./resend";
import { storeImage } from "./storage";
import { requestName } from "./request-name";

/**
 * The shared inbox for supplier replies (spec 4.6 channel A, 2.5.5, OD-09). Resend receives mail for the inbox domain
 * and calls our webhook with the message's id. We fetch the message itself from Resend's API, so a forged call can
 * only point at a message Resend really received for us. Routing runs on the owner connection, because the studio
 * isn't known yet; everything after that runs inside the studio's own row security.
 */

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

export type InboundAttachment = {
  url: string; filename: string; mime: string; size?: number;
  /** Listed but not kept: not a PDF, JPEG or PNG, over 25 MB, or past the first five files. */
  skipped?: "type" | "too_big" | "limit";
};
export type ReadErrorCode = "no_prices" | "too_big" | "failed" | "project_closed" | "no_request" | "limit";
export const READ_ERROR_TEXT: Record<ReadErrorCode, string> = {
  no_prices: "The AI found no prices for the requested products in this email or its files.",
  too_big: "The files are too large for the AI to read (over 14 MB together).",
  failed: "The AI couldn't read this email just now.",
  project_closed: "Its project isn't active, so it can't take a new quote.",
  no_request: "Choose the quotation request this reply answers.",
  limit: "The AI readings for this hour were used up, so it waits here for you to read it into a quote.",
};

const BODY_MAX = 100_000;
const MAX_KEPT = 5;
/** A small picture in the email's text is usually a logo or signature. */
const INLINE_LOGO_MAX = 30 * 1024;

/* ---------- is this call really from Resend ---------- */

/** The secret part of the webhook's address. Without it set, the inbox is off and the webhook answers 404. */
export function webhookKeyOk(given: string | null): boolean {
  const key = process.env.INBOUND_WEBHOOK_KEY ?? "";
  if (key.length < 24 || !given) return false;
  const a = Buffer.from(given), b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Resend signs webhooks the Svix way: v1,base64(HMAC-SHA256(secret, "{id}.{timestamp}.{body}")), within 5 minutes. */
export function verifySvix(body: string, h: { id: string | null; timestamp: string | null; signature: string | null }, secret: string, now = Date.now()): boolean {
  if (!h.id || !h.timestamp || !h.signature) return false;
  const ts = Number(h.timestamp);
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > 300) return false;
  const key = Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : secret, "base64");
  const expected = createHmac("sha256", key).update(`${h.id}.${h.timestamp}.${body}`).digest();
  return h.signature.split(" ").some((part) => {
    const [version, sig] = part.split(",");
    if (version !== "v1" || !sig) return false;
    const got = Buffer.from(sig, "base64");
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}

/* ---------- Resend's receiving API ---------- */

export class InboundApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}


const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function resendGet(path: string): Promise<unknown> {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new InboundApiError(0, "RESEND_API_KEY is missing");
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${resendBase()}${path}`, { headers: { Authorization: `Bearer ${key}` }, cache: "no-store", signal: AbortSignal.timeout(15_000) });
    // Resend allows a few requests a second per account; sign-in emails share that, so back off rather than insist.
    if ((res.status === 429 || res.status >= 500) && attempt < 2) {
      await sleep(1200 * (attempt + 1));
      continue;
    }
    if (!res.ok) throw new InboundApiError(res.status, `Resend ${path.split("?")[0].replace(/[0-9a-f-]{36}/gi, ":id")}: ${res.status}`);
    return res.json();
  }
}

const str = z.string().nullish();
const ReceivedEmail = z.object({
  id: z.string(),
  from: str, to: z.array(z.string()).nullish(), cc: z.array(z.string()).nullish(), received_for: z.array(z.string()).nullish(),
  subject: str, text: str, html: str, created_at: str,
  headers: z.record(z.string(), z.unknown()).nullish(),
  authentication: z.object({ spf: str, dkim: str, dmarc: str }).partial().nullish(),
});
type ReceivedEmail = z.infer<typeof ReceivedEmail>;
const AttachmentList = z.object({
  data: z.array(z.object({
    id: z.string(), filename: str, size: z.number().nullish(), content_type: str, content_disposition: str, download_url: z.string(),
  })),
});

const fetchReceivedEmail = async (id: string) => ReceivedEmail.parse(await resendGet(`/emails/receiving/${encodeURIComponent(id)}`));
const listAttachments = async (id: string) => AttachmentList.parse(await resendGet(`/emails/receiving/${encodeURIComponent(id)}/attachments?limit=100`)).data;

/* ---------- reading the message ---------- */

export function addressOf(v: string | null | undefined): string | null {
  if (!v) return null;
  const m = /<\s*([^<>\s]+@[^<>\s]+)\s*>/.exec(v) ?? /([^\s<>"',;]+@[^\s<>"',;]+)/.exec(v);
  return m ? m[1].replace(/^mailto:/i, "").toLowerCase() : null;
}

const domainOf = (address: string | null) => address?.split("@")[1]?.toLowerCase() ?? null;
const aligned = (a: string | null, b: string | null) => !!a && !!b && (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`));

function headerValue(headers: ReceivedEmail["headers"], name: string): string {
  if (!headers) return "";
  const entry = Object.entries(headers).find(([k]) => k.toLowerCase() === name);
  const v = entry?.[1];
  return Array.isArray(v) ? v.map(String).join(" ") : v == null ? "" : String(v);
}

/**
 * Whether the From address can be believed. DMARC decides when the sender's domain publishes it; otherwise a passing
 * SPF or DKIM check counts only for the From address's own domain, so a stranger can't pass as one of the suppliers.
 */
export function senderTrusted(e: Pick<ReceivedEmail, "authentication" | "headers">, from: string | null): boolean {
  const v = (x: string | null | undefined) => (x ?? "").toLowerCase();
  const a = e.authentication;
  if (!a || !from) return false;
  if (v(a.dmarc) === "pass") return true;
  if (v(a.dmarc) === "fail") return false;
  const fromDomain = domainOf(from);
  if (v(a.spf) === "pass" && aligned(domainOf(addressOf(headerValue(e.headers, "return-path"))), fromDomain)) return true;
  const d = /(?:^|;)\s*d=([^;\s]+)/i.exec(headerValue(e.headers, "dkim-signature"))?.[1]?.toLowerCase() ?? null;
  return v(a.dkim) === "pass" && aligned(d, fromDomain);
}

/** Out-of-office answers, bounces and other mail no person wrote. */
export function isAutomatic(e: Pick<ReceivedEmail, "headers" | "subject">, from: string | null): boolean {
  const auto = headerValue(e.headers, "auto-submitted").toLowerCase();
  if (auto && auto !== "no") return true;
  if (headerValue(e.headers, "x-autoreply") || headerValue(e.headers, "x-autorespond")) return true;
  if (from && /^(mailer-daemon|postmaster)@/i.test(from)) return true;
  return /^\s*(automatic reply|auto[- ]?reply|out of (the )?office|αυτόματη απάντηση|risposta automatica|réponse automatique|abwesenheitsnotiz|undeliverable|delivery status notification)/i.test(e.subject ?? "");
}

function htmlToText(html: string): string {
  const $ = cheerio.load(html.slice(0, 2_000_000));
  $("script, style, head, title, img").remove();
  $("br").replaceWith("\n");
  $("p, div, tr, li, h1, h2, h3, h4, h5, h6, blockquote, table").each((_, el) => { $(el).append("\n"); });
  $("td, th").each((_, el) => { $(el).append("\t"); });
  return $.root().text();
}

/** The message as plain text. Email HTML is never shown to anyone; it only becomes text when there is no text part. */
export function emailText(e: Pick<ReceivedEmail, "text" | "html">): string | null {
  const raw = e.text?.trim() ? e.text : e.html ? htmlToText(e.html) : "";
  const t = raw.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n{4,}/g, "\n\n\n").trim();
  return t ? t.slice(0, BODY_MAX) : null;
}

/** OD-09 subject fallback: [PRJ-XXX] names the project, and the request's own number names the request. */
/** The subject as it reads since 28 Dec 2026: "[PRJ-001] Request for quotation 003" names request RFQ-PRJ001-003. */
function fromWords(s: string) {
  const code = /\[([A-Za-z0-9][A-Za-z0-9-]{0,30})\]/.exec(s)?.[1];
  const n = /\bquotation\s+(\d{1,6})\b/i.exec(s)?.[1];
  return code && n ? `RFQ-${code.replace(/[^A-Za-z0-9]/g, "").toUpperCase()}-${n.padStart(3, "0")}` : null;
}

export function subjectRefs(subject: string | null | undefined) {
  const s = subject ?? "";
  return {
    code: /\[([A-Za-z0-9][A-Za-z0-9-]{0,30})\]/.exec(s)?.[1]?.toUpperCase() ?? null,
    number: /\b(RFQ-[A-Za-z0-9]+-\d{1,6})\b/i.exec(s)?.[1]?.toUpperCase() ?? fromWords(s),
  };
}

const FREEMAIL = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.gr", "yahoo.it", "yahoo.co.uk", "hotmail.com", "hotmail.gr", "hotmail.it", "outlook.com",
  "outlook.com.gr", "live.com", "msn.com", "icloud.com", "me.com", "mac.com", "aol.com", "mail.com", "gmx.com", "gmx.de", "gmx.net", "proton.me",
  "protonmail.com", "zoho.com", "yandex.com", "libero.it", "virgilio.it", "tiscali.it", "alice.it", "otenet.gr", "hol.gr", "forthnet.gr",
  "in.gr", "cosmotemail.gr", "windowslive.com", "web.de", "orange.fr", "free.fr", "wanadoo.fr",
]);

/** The studio's supplier with this address; failing that, the only supplier on that company domain. */
async function supplierByEmail(tx: Tx, email: string): Promise<string | null> {
  const s = schema.suppliers;
  const exact = await tx.select({ id: s.id }).from(s).where(and(eq(s.contactEmail, email), isNull(s.deletedAt))).limit(2);
  if (exact.length) return exact.length === 1 ? exact[0].id : null;
  const domain = domainOf(email);
  if (!domain || FREEMAIL.has(domain)) return null;
  const byDomain = await tx.select({ id: s.id }).from(s)
    .where(and(isNull(s.deletedAt), sql`lower(split_part(${s.contactEmail}::text, '@', 2)) = ${domain}`)).limit(2);
  return byDomain.length === 1 ? byDomain[0].id : null;
}

type Route = {
  firmId: string | null; projectId: string | null; supplierId: string | null; rfqId: string | null;
  status: "matched" | "unmatched_needs_triage" | "ignored";
};

/**
 * OD-09 matching. The request's own reply address (rfq+{id}@inbound...) is the strongest sign, because only the
 * supplier got it. A studio's address ({slug}@inbound...), or a supplier of exactly one studio writing, tells the
 * studio; within it the subject's project code and request number, and the sender, point at the request.
 * Anything less certain goes to the studio's Inbox Triage, and mail no studio can be found for is kept for no one.
 */
export async function routeInbound(e: { from: string | null; recipients: string[]; subject: string | null; text: string | null; trusted: boolean; automatic: boolean }): Promise<Route> {
  const db = systemDb();
  const none: Route = { firmId: null, projectId: null, supplierId: null, rfqId: null, status: "unmatched_needs_triage" };
  const targets = e.recipients.map(parseInboxAddress);
  const rfqIds = targets.flatMap((t) => (t && "rfqId" in t ? [t.rfqId] : []));
  const slugs = targets.flatMap((t) => (t && "slug" in t ? [t.slug] : []));

  let rfq: { id: string; firmId: string; projectId: string; supplierId: string } | null = null;
  if (rfqIds.length) {
    const r = schema.rfqs;
    const rows = await db.select({ id: r.id, firmId: r.firmId, projectId: r.projectId, supplierId: r.supplierId }).from(r).where(inArray(r.id, rfqIds));
    rfq = rfqIds.map((id) => rows.find((x) => x.id === id)).find(Boolean) ?? null;
  }
  let firmId = rfq?.firmId ?? null;
  if (!firmId && slugs.length) {
    const rows = await db.select({ id: schema.firms.id, slug: schema.firms.slug }).from(schema.firms).where(inArray(schema.firms.slug, slugs));
    firmId = slugs.map((s) => rows.find((x) => x.slug === s)?.id).find(Boolean) ?? null;
  }
  if (!firmId && e.from && e.trusted) {
    const s = schema.suppliers;
    const rows = await db.selectDistinct({ firmId: s.firmId }).from(s).where(and(eq(s.contactEmail, e.from), isNull(s.deletedAt)));
    if (rows.length === 1) firmId = rows[0].firmId;
  }
  if (!firmId) return none;
  const studio = firmId;

  return withTenantContext(studio, async (tx): Promise<Route> => {
    const base: Route = { ...none, firmId: studio, ...(rfq ? { projectId: rfq.projectId, supplierId: rfq.supplierId, rfqId: rfq.id } : {}) };
    if (e.automatic) return { ...base, status: "ignored" };
    // A studio member answering in the thread copies the inbox too: that is their own message, not a quote.
    const member = e.from ? (await tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, e.from)).limit(1)).length > 0 : false;
    const forwarded = member && isForward(e.subject, e.text);
    if (member && !forwarded) return { ...base, status: "ignored" };
    if (member && !e.trusted) return base;
    if (rfq) return { ...base, status: "matched" };

    // Who wrote the quote: the sender, or for a studio member's forward the sender inside it.
    const who = forwarded ? forwardedSender(e.text ?? "") : e.trusted ? e.from : null;
    const supplierId = who ? await supplierByEmail(tx, who) : null;
    const { code, number } = subjectRefs(e.subject);
    const r = schema.rfqs;
    const [byNumber] = number
      ? await tx.select({ id: r.id, projectId: r.projectId, supplierId: r.supplierId }).from(r).where(eq(r.rfqNumber, number)).limit(1) : [];
    if (byNumber && (forwarded || byNumber.supplierId === supplierId)) {
      return { firmId: studio, projectId: byNumber.projectId, supplierId: byNumber.supplierId, rfqId: byNumber.id, status: "matched" };
    }
    const [project] = !byNumber && code
      ? await tx.select({ id: schema.projects.id }).from(schema.projects).where(eq(schema.projects.projectCode, code)).limit(1) : [];
    const projectId = byNumber?.projectId ?? project?.id ?? null;
    if (projectId && supplierId) {
      const open = await tx.select({ id: r.id }).from(r).where(and(eq(r.projectId, projectId), eq(r.supplierId, supplierId))).orderBy(desc(r.createdAt)).limit(2);
      if (open.length === 1) return { firmId: studio, projectId, supplierId, rfqId: open[0].id, status: "matched" };
    }
    return { firmId: studio, projectId, supplierId, rfqId: byNumber?.id ?? null, status: "unmatched_needs_triage" };
  });
}

/* ---------- receiving ---------- */

export type ReceiveOutcome =
  | { kind: "duplicate" }
  | { kind: "gone" }
  | { kind: "retry" }
  | { kind: "stored"; id: string; firmId: string | null; status: Route["status"] };

/** Fetches the message Resend received, works out where it belongs and stores it once. Quick: the files come after. */
export async function receiveInboundEmail(providerId: string): Promise<ReceiveOutcome> {
  const db = systemDb();
  const ie = schema.inboundEmails;
  const [seen] = await db.select({ id: ie.id }).from(ie).where(eq(ie.providerMessageId, providerId)).limit(1);
  if (seen) return { kind: "duplicate" };
  let email: ReceivedEmail;
  try {
    email = await fetchReceivedEmail(providerId);
  } catch (e) {
    // Not a message Resend holds for us (made up, or deleted): nothing to keep, and asking again won't change that.
    if (e instanceof InboundApiError && [400, 404, 422].includes(e.status)) return { kind: "gone" };
    console.error("[inbound] could not fetch the message", e instanceof Error ? e.message : e);
    return { kind: "retry" };
  }
  const from = addressOf(email.from);
  const recipients = [...new Set([...(email.to ?? []), ...(email.cc ?? []), ...(email.received_for ?? [])].map(addressOf).filter((a): a is string => !!a))];
  const text = emailText(email);
  const route = await routeInbound({
    from, recipients, subject: email.subject ?? null, text, trusted: senderTrusted(email, from), automatic: isAutomatic(email, from),
  });
  const ours = recipients.find((a) => parseInboxAddress(a)) ?? recipients[0] ?? "";
  const received = email.created_at && !Number.isNaN(Date.parse(email.created_at)) ? new Date(email.created_at) : new Date();
  const [row] = await db.insert(ie).values({
    id: uuidv7(), firmId: route.firmId, projectId: route.projectId, supplierId: route.supplierId, rfqId: route.rfqId,
    providerMessageId: providerId, fromEmail: from ?? "", toEmail: ours, subject: (email.subject ?? "").trim().slice(0, 500) || "(no subject)",
    // Mail no studio can be found for keeps only its envelope.
    bodyText: route.firmId ? text : null, attachmentBlobUrls: [], matchStatus: route.status,
    handledAt: route.status === "ignored" ? new Date() : null, receivedAt: received,
  }).onConflictDoNothing({ target: ie.providerMessageId }).returning({ id: ie.id });
  if (!row) return { kind: "duplicate" };
  return { kind: "stored", id: row.id, firmId: route.firmId, status: route.status };
}

/** Stores the message's PDFs and pictures (OD-13: up to 25 MB, the first five) and returns the ones the AI can read. */
async function keepAttachments(firmId: string, emailId: string, providerId: string): Promise<ReadFile[]> {
  const list = await listAttachments(providerId);
  const candidates = list
    .filter((a) => !(/^inline/i.test(a.content_disposition ?? "") && (a.content_type ?? "").startsWith("image/") && (a.size ?? 0) < INLINE_LOGO_MAX))
    .map((a) => ({ ...a, name: (a.filename ?? "").replace(/[\r\n\\/]/g, " ").trim().slice(0, 200) || "attachment" }))
    .map((a) => ({ ...a, type: quoteFileType({ type: (a.content_type ?? "").toLowerCase().split(";")[0].trim(), name: a.name }) ?? quoteFileType({ type: "", name: a.name }) }))
    .sort((a, b) => Number(b.type === "application/pdf") - Number(a.type === "application/pdf"));
  const kept: InboundAttachment[] = [];
  const files: ReadFile[] = [];
  let readBytes = 0;
  let count = 0;
  for (const a of candidates) {
    const skip = (why: InboundAttachment["skipped"]) => kept.push({ url: "", filename: a.name, mime: a.content_type ?? "", size: a.size ?? undefined, skipped: why });
    if (!a.type) { skip("type"); continue; }
    if ((a.size ?? 0) > QUOTE_FILE_MAX) { skip("too_big"); continue; }
    if (count >= MAX_KEPT) { skip("limit"); continue; }
    const bytes = await download(a.download_url);
    if (bytes === "too_big") { skip("too_big"); continue; }
    const type = bytes ? sniffQuoteFile(bytes) : null;
    if (!bytes || !type) { skip("type"); continue; }
    const url = await storeImage(`firms/${firmId}/inbound/${emailId}/${storageName(a.name)}`, bytes, type);
    kept.push({ url, filename: a.name, mime: type, size: bytes.byteLength });
    count++;
    if (files.length < READ_MAX_FILES && readBytes + bytes.byteLength <= READ_MAX_BYTES) {
      files.push({ bytes, mediaType: type });
      readBytes += bytes.byteLength;
    }
  }
  await withTenantContext(firmId, (tx) => tx.update(schema.inboundEmails).set({ attachmentBlobUrls: kept }).where(eq(schema.inboundEmails.id, emailId)));
  return files;
}

async function download(url: string): Promise<Uint8Array | "too_big" | null> {
  const local = process.env.VERCEL !== "1" && /^http:\/\/(localhost|127\.0\.0\.1):\d+\//.test(url) && url.startsWith(resendBase());
  if (!/^https:\/\//.test(url) && !local) return null;
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(60_000) });
  if (!res.ok || !res.body) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > QUOTE_FILE_MAX) {
      await reader.cancel();
      return "too_big";
    }
    chunks.push(value);
  }
  if (!size) return null;
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

/** After the webhook has answered: keep the files, and read a reply that names its request into a quote. */
export async function processInboundEmail(emailId: string, firmId: string) {
  try {
    const [row] = await withTenantContext(firmId, (tx) => tx.select({ providerId: schema.inboundEmails.providerMessageId, status: schema.inboundEmails.matchStatus })
      .from(schema.inboundEmails).where(eq(schema.inboundEmails.id, emailId)).limit(1));
    if (!row || row.status === "ignored") return;
    const files = await keepAttachments(firmId, emailId, row.providerId);
    if (row.status === "matched") await readEmailIntoQuote(firmId, emailId, { files, automatic: true });
  } catch (e) {
    console.error("[inbound] processing failed", emailId, e instanceof Error ? e.message : e);
    await withTenantContext(firmId, (tx) => tx.update(schema.inboundEmails).set({ readError: "failed" })
      .where(and(eq(schema.inboundEmails.id, emailId), eq(schema.inboundEmails.matchStatus, "matched")))).catch(() => {});
  }
}

/* ---------- reading a reply into a quote ---------- */

export type ReadOutcome = { ok: true; quoteId: string; projectId: string } | { ok: false; code: ReadErrorCode };

/**
 * Spec 4.6 channel A: the AI reads the reply's files and text against the request's products, and the quote
 * (source email_ai) fills in the products' supplier prices, or waits for a person when it can't safely. Used right after the email arrives,
 * and from the Inbox Triage once a person has said which request it answers.
 */
export async function readEmailIntoQuote(firmId: string, emailId: string, opts: { files?: ReadFile[]; automatic?: boolean; by?: string } = {}): Promise<ReadOutcome> {
  const ie = schema.inboundEmails;
  const data = await withTenantContext(firmId, async (tx) => {
    const [m] = await tx.select({
      rfqId: ie.rfqId, subject: ie.subject, text: ie.bodyText, from: ie.fromEmail, files: ie.attachmentBlobUrls, status: ie.matchStatus,
    }).from(ie).where(eq(ie.id, emailId)).limit(1);
    if (!m) return null;
    if (!m.rfqId) return { m, r: null };
    const r = schema.rfqs, p = schema.projects;
    const [rfq] = await tx.select({
      id: r.id, number: r.rfqNumber, status: r.status, projectId: r.projectId, supplierId: r.supplierId, createdBy: r.createdBy,
      supplier: schema.suppliers.name, projectStatus: p.status, currency: p.defaultCurrency, firmCurrency: schema.firms.defaultCurrency,
    }).from(r).innerJoin(schema.suppliers, eq(schema.suppliers.id, r.supplierId)).innerJoin(p, eq(p.id, r.projectId))
      .innerJoin(schema.firms, eq(schema.firms.id, r.firmId)).where(eq(r.id, m.rfqId)).limit(1);
    if (!rfq) return { m, r: null };
    const i = schema.rfqItems;
    const items = await tx.select({ id: i.id, linkId: i.projectLinkId, cardId: i.productCardId, title: i.snapshotTitle, sku: i.snapshotSkuCode, quantity: i.requestedQuantity, notes: i.notes })
      .from(i).where(eq(i.rfqId, rfq.id)).orderBy(asc(i.snapshotTitle), asc(i.id));
    const member = (await tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, m.from)).limit(1)).length > 0;
    return { m, r: { ...rfq, items, member } };
  });
  if (!data) return { ok: false, code: "failed" };
  const { m, r } = data;
  if (m.status === "processed") {
    const [q] = await withTenantContext(firmId, (tx) => tx.select({ id: schema.quotes.id, projectId: schema.quotes.projectId }).from(schema.quotes).where(eq(schema.quotes.inboundEmailId, emailId)).limit(1));
    if (q) return { ok: true, quoteId: q.id, projectId: q.projectId };
  }
  const fail = async (code: ReadErrorCode): Promise<ReadOutcome> => {
    await withTenantContext(firmId, async (tx) => {
      const [row] = await tx.update(ie).set({ readError: code }).where(and(eq(ie.id, emailId), inArray(ie.matchStatus, ["matched", "unmatched_needs_triage"])))
        .returning({ id: ie.id });
      // The team hears that a supplier answered even when the AI couldn't make a quote of it.
      if (row && opts.automatic && r && code !== "project_closed") {
        await notifyTeam(tx, {
          module: "quotes", firmId, projectId: r.projectId, createdBy: r.createdBy, eventKey: "quote.arrived", actionUrl: `/app/inbox/${emailId}`,
          title: `${r.supplier} replied by email`, body: `${r.number}: ${READ_ERROR_TEXT[code]} Open it in the Inbox Triage.`,
        });
      }
    });
    return { ok: false, code };
  };
  if (!r) return fail("no_request");
  if (r.projectStatus !== "active") return fail("project_closed");
  if (!r.items.length) return fail("failed");

  let files = opts.files;
  if (!files) {
    files = [];
    let total = 0;
    for (const f of m.files) {
      if (!f.url || f.skipped || !(QUOTE_FILE_TYPES as readonly string[]).includes(f.mime) || files.length >= READ_MAX_FILES) continue;
      if (total + (f.size ?? 0) > READ_MAX_BYTES) continue;
      const bytes = await readStoredBytes(f.url, READ_MAX_BYTES - total).catch(() => null);
      const type = bytes ? sniffQuoteFile(bytes) : null;
      if (!bytes || !type) continue;
      files.push({ bytes, mediaType: type });
      total += bytes.byteLength;
    }
  }
  const readable = m.files.filter((f) => f.url && !f.skipped);
  if (!files.length && readable.length && !(m.text ?? "").trim()) return fail("too_big");
  if (!files.length && !(m.text ?? "").trim()) return fail("no_prices");

  // Spec 7.5: a person's own hourly limit, or the studio's for replies read as they arrive.
  if (await aiTurn(firmId, opts.by ?? null, "quote_email") != null) return fail("limit");
  let reading;
  try {
    reading = await readQuotation({
      files, items: r.items, supplierName: r.supplier, defaultCurrency: r.currency ?? r.firmCurrency ?? "EUR",
      emailSubject: m.subject, emailText: m.text, forwarded: r.member && isForward(m.subject, m.text), hint: m.subject,
    });
  } catch (e) {
    if (e instanceof QuoteReadError && e.code === "too_big") return fail("too_big");
    console.error("[inbound] reading failed", emailId, e instanceof Error ? e.message : e);
    return fail("failed");
  }
  const input = inputFromReading(reading, r.items, r.currency ?? r.firmCurrency ?? "EUR");
  if (!input) return fail("no_prices");
  const fileUrl = readable.find((f) => f.mime === "application/pdf")?.url ?? readable[0]?.url ?? null;

  const out = await withTenantContext(firmId, async (tx): Promise<ReadOutcome> => {
    // Once only, even when a person asks again while the first reading is still running.
    const [row] = await tx.select({ status: ie.matchStatus }).from(ie).where(eq(ie.id, emailId)).for("update").limit(1);
    const [done] = await tx.select({ id: schema.quotes.id, projectId: schema.quotes.projectId }).from(schema.quotes).where(eq(schema.quotes.inboundEmailId, emailId)).limit(1);
    if (done) return { ok: true, quoteId: done.id, projectId: done.projectId };
    if (!row || row.status === "ignored" || row.status === "processed") return { ok: false, code: "failed" };
    const q = schema.quotes;
    const [quote] = await tx.insert(q).values({
      id: uuidv7(), firmId, projectId: r.projectId, supplierId: r.supplierId, rfqId: r.id, sourceChannel: "email_ai", status: "draft_ai_review",
      quoteNumber: input.reference ?? r.number, quoteDate: new Date().toISOString().slice(0, 10), validUntil: input.validUntil,
      notes: quoteNotes(input, r.items), sourceBlobUrl: fileUrl, inboundEmailId: emailId,
      aiNeedsCheckFields: checkRecord(reading.check.quote), createdBy: opts.by ?? null,
    }).returning({ id: q.id });
    await writeQuoteLines(tx, firmId, quote.id, input, r.items, reading.check);
    // Founder, 28 Dec 2026: a quote waits in the list until a person accepts it.
    await tx.update(schema.rfqs).set({ status: "replied", updatedAt: new Date() }).where(and(eq(schema.rfqs.id, r.id), inArray(schema.rfqs.status, ["draft", "sent"])));
    await tx.update(ie).set({
      matchStatus: "processed", readError: null, projectId: r.projectId, supplierId: r.supplierId, handledBy: opts.by ?? null, handledAt: new Date(),
    }).where(eq(ie.id, emailId));
    await notifyTeam(tx, {
      module: "quotes", firmId, projectId: r.projectId, createdBy: r.createdBy, eventKey: "quote.arrived", actionUrl: `/app/projects/${r.projectId}/quotes/${quote.id}`,
      title: `Quotation from ${r.supplier} by email`, body: `${requestName(r.number)}: ${input.lines.length} of ${r.items.length} products priced. It waits in the list for you to accept it.`,
      actorId: opts.by,
    });
    return { ok: true, quoteId: quote.id, projectId: r.projectId };
  });
  return out;
}
