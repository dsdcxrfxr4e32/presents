"use server";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { logCard } from "@/lib/cards";
import { randomToken, sha256 } from "@/lib/crypto";
import { sendEmail } from "@/lib/email";
import { StoredFileError, readStoredBytes, sniffQuoteFile } from "@/lib/blob";
import { inboundReplyTo } from "@/lib/inbound-address";
import { QUOTE_FILE_ERRORS } from "@/lib/quote-files";
import { QuoteReadError, READ_MAX_BYTES, readQuotation } from "@/lib/quote-reading";
import { AI_PER_PERSON_HOUR, aiTurn, inMinutes } from "@/lib/ai-limits";
import { QuoteFileRefused, discardQuoteFile, readQuoteUpload, tidyQuoteFolder, type StoredQuoteFile } from "@/lib/quote-storage";
import {
  REQUESTABLE, RFQ_TTL_MS, acceptQuoteLine, checkRecord, confirmQuote, rejectQuoteLines, draftFromReading, localDay, nextRfqNumbers, quoteNotes, readChecks, readQuantity, readQuoteForm,
  readQuoteRefs, rfqSubject, rfqUrl, writeQuoteLines, type QuoteDraft, type QuoteFormError, type QuoteSaveResult,
} from "@/lib/quotes";
import { rfqMail } from "@/lib/rfq-email";
import { requireSession } from "@/lib/session";

const UUID = z.string().uuid();
type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];
type Session = Awaited<ReturnType<typeof requireSession>>;

export type SentRfq = {
  id: string; number: string; supplier: string; email: string | null; link: string; subject: string; message: string;
  emailed: boolean; emailFailed: boolean;
};
export type RfqResult = { ok: false; error: string } | { ok: true; created: SentRfq[] };

const list = (names: string[]) => names.length <= 2 ? names.join(" and ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;

/** What a request's email or copied message says; the same text either way. */
async function mailFor(tx: Tx, s: Session, rfqId: string, token: string) {
  const [r] = await tx.select({
    number: schema.rfqs.rfqNumber, expiresAt: schema.rfqs.uploadTokenExpiresAt, message: schema.rfqs.emailBody, email: schema.rfqs.recipientEmail,
    code: schema.projects.projectCode, supplier: schema.suppliers.name, contactName: schema.suppliers.contactName, supplierEmail: schema.suppliers.contactEmail,
  }).from(schema.rfqs).innerJoin(schema.projects, eq(schema.projects.id, schema.rfqs.projectId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.rfqs.supplierId)).where(eq(schema.rfqs.id, rfqId)).limit(1);
  const i = schema.rfqItems;
  const items = await tx.select({ title: i.snapshotTitle, sku: i.snapshotSkuCode, imageUrl: i.snapshotImageBlobUrl, quantity: i.requestedQuantity })
    .from(i).where(eq(i.rfqId, rfqId)).orderBy(asc(i.snapshotTitle), asc(i.id));
  const link = rfqUrl(s.firm.slug, token);
  const mail = rfqMail({
    studio: { name: s.firm.name, logoUrl: s.firm.logoBlobUrl, phone: s.firm.contactPhone, email: s.firm.contactEmail, website: s.firm.websiteUrl },
    greeting: r.contactName ?? r.supplier, projectCode: r.code, rfqNumber: r.number, link, expiresAt: r.expiresAt, message: r.message, items,
  });
  return { ...mail, link, to: r.supplierEmail ?? r.email, supplier: r.supplier, number: r.number };
}

/** Marks a request sent and records rfq_sent on each of its products (spec 4.5 step 5). */
async function markSent(tx: Tx, s: Session, rfqId: string) {
  const [r] = await tx.update(schema.rfqs).set({ status: "sent", sentAt: new Date(), sentBy: s.user.id, updatedAt: new Date() })
    .where(and(eq(schema.rfqs.id, rfqId), eq(schema.rfqs.status, "draft"))).returning({ number: schema.rfqs.rfqNumber, projectId: schema.rfqs.projectId });
  if (!r) return;
  const items = await tx.select({ cardId: schema.rfqItems.productCardId, linkId: schema.rfqItems.projectLinkId }).from(schema.rfqItems).where(eq(schema.rfqItems.rfqId, rfqId));
  if (items.length) await tx.update(schema.projectLinks).set({ quoteNotNeeded: false, quoteUnavailable: false, quoteUnavailableNote: null }).where(inArray(schema.projectLinks.id, items.map((x) => x.linkId)));
  for (const cardId of new Set(items.map((x) => x.cardId))) await logCard(tx, s, cardId, "rfq_sent", r.projectId, { rfq: r.number });
}

/** Sends the request by email. A failed send leaves it unsent, so the designer can pass the link on themselves. */
async function emailRfq(s: Session, rfqId: string, token: string): Promise<boolean> {
  const mail = await withTenantContext(s.firm.id, (tx) => mailFor(tx, s, rfqId, token));
  if (!mail.to) return false;
  try {
    // Answers go to the request's own inbox address (OD-09) and to the studio, so the studio keeps a copy.
    const studio = s.firm.contactEmail ?? s.user.email;
    await sendEmail({ to: mail.to, subject: mail.subject, text: mail.text, html: mail.html, fromName: s.firm.name, replyTo: inboundReplyTo(rfqId, studio) });
  } catch (e) {
    console.error("rfq email failed", rfqId, e instanceof Error ? e.message : e);
    return false;
  }
  await withTenantContext(s.firm.id, (tx) => markSent(tx, s, rfqId));
  return true;
}

/**
 * Spec 4.5: the chosen products are grouped by supplier and each supplier gets one request with only their products
 * and a private link. The product's own supplier is the default; the designer can send a product to another supplier
 * for this request, and a product without one must be given one first.
 */
export async function createRfqs(projectId: string, _prev: RfqResult | null, form: FormData): Promise<RfqResult> {
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.rfq.canCreate) return { ok: false, error: "You don't have permission to request quotes. Ask your admin." };
  if (!UUID.safeParse(projectId).success) return { ok: false, error: "That project no longer exists." };
  const linkIds = [...new Set(form.getAll("link").map(String))].filter((x) => UUID.safeParse(x).success).slice(0, 300);
  if (!linkIds.length) return { ok: false, error: "Choose at least one product." };
  const wantEmail = form.get("mode") === "auto_email";
  if (wantEmail && !perms.rfq.canSendExternal) return { ok: false, error: "Your admin hasn't let you email suppliers. Choose to send the links yourself." };
  const message = String(form.get("message") ?? "").trim();
  if (message.length > 2000) return { ok: false, error: "Keep the message under 2,000 characters." };

  const made = await withTenantContext(s.firm.id, async (tx): Promise<RfqResult | { ok: true; rows: Array<{ id: string; token: string; email: string | null }> }> => {
    const [p] = await tx.select({ id: schema.projects.id, code: schema.projects.projectCode, status: schema.projects.status })
      .from(schema.projects).where(eq(schema.projects.id, projectId)).for("update").limit(1);
    if (!p) return { ok: false, error: "That project no longer exists." };
    if (p.status === "completed") return { ok: false, error: "This project is completed, so it can't send quotation requests." };

    const L = schema.projectLinks;
    const links = await tx.select({ id: L.id, cardId: L.productCardId, title: L.snapshotTitle, sku: L.snapshotSkuCode, image: L.snapshotImageBlobUrl, qty: L.quantity, supplierId: L.snapshotSupplierId, status: L.linkStatus })
      .from(L).where(and(eq(L.projectId, projectId), inArray(L.id, linkIds)));
    if (links.length !== linkIds.length || links.some((l) => !(REQUESTABLE as readonly string[]).includes(l.status))) {
      return { ok: false, error: "Some of those products are no longer in this project. Reload the page and choose again." };
    }
    const sups = await tx.select({ id: schema.suppliers.id, name: schema.suppliers.name, email: schema.suppliers.contactEmail })
      .from(schema.suppliers).where(isNull(schema.suppliers.deletedAt));

    const groups = new Map<string, Array<(typeof links)[number] & { requested: string }>>();
    const missing: string[] = [], badQty: string[] = [];
    const adopt: Array<{ linkId: string; cardId: string; supplierId: string }> = [];
    for (const l of links) {
      const chosen = String(form.get(`supplier:${l.id}`) ?? "");
      const sup = sups.find((x) => x.id === chosen) ?? (chosen ? undefined : sups.find((x) => x.id === l.supplierId));
      if (!sup) { missing.push(l.title); continue; }
      const requested = readQuantity(String(form.get(`qty:${l.id}`) ?? ""), l.qty);
      if (!requested) { badQty.push(l.title); continue; }
      // A product that had no supplier (or an archived one) takes the one chosen here for good.
      if (!sups.some((x) => x.id === l.supplierId)) adopt.push({ linkId: l.id, cardId: l.cardId, supplierId: sup.id });
      groups.set(sup.id, [...(groups.get(sup.id) ?? []), { ...l, requested }]);
    }
    if (missing.length) return { ok: false, error: `Choose a supplier for ${list(missing)}.` };
    if (badQty.length) return { ok: false, error: `The quantity for ${list(badQty)} should be a number above zero.` };

    for (const a of adopt) {
      await tx.update(L).set({ snapshotSupplierId: a.supplierId, updatedAt: new Date() }).where(eq(L.id, a.linkId));
      const [card] = await tx.update(schema.productCards).set({ supplierId: a.supplierId, updatedAt: new Date() })
        .where(and(eq(schema.productCards.id, a.cardId), isNull(schema.productCards.supplierId))).returning({ id: schema.productCards.id });
      if (card) await logCard(tx, s, card.id, "updated", projectId, { fields: ["supplierId"] });
    }

    const numbers = await nextRfqNumbers(tx, p.code, groups.size);
    const rows: Array<{ id: string; token: string; email: string | null }> = [];
    // Numbered in supplier name order, so the same choice always gives the same numbers.
    const ordered = [...groups.entries()].map(([id, items]) => ({ sup: sups.find((x) => x.id === id)!, items }))
      .sort((a, b) => a.sup.name.localeCompare(b.sup.name));
    let n = 0;
    for (const { sup, items } of ordered) {
      const supplierId = sup.id;
      const token = randomToken(32);
      const number = numbers[n++];
      const [rfq] = await tx.insert(schema.rfqs).values({
        firmId: s.firm.id, projectId, supplierId, rfqNumber: number, sendMode: wantEmail && sup.email ? "auto_email" : "manual_link",
        status: "draft", emailSubject: rfqSubject(p.code, number), emailBody: message || null, recipientEmail: sup.email,
        uploadTokenHash: sha256(token), uploadTokenExpiresAt: new Date(Date.now() + RFQ_TTL_MS), createdBy: s.user.id,
      }).returning({ id: schema.rfqs.id });
      await tx.insert(schema.rfqItems).values(items.map((l) => ({
        firmId: s.firm.id, rfqId: rfq.id, projectLinkId: l.id, productCardId: l.cardId, requestedQuantity: l.requested,
        snapshotTitle: l.title, snapshotSkuCode: l.sku, snapshotImageBlobUrl: l.image,
      })));
      rows.push({ id: rfq.id, token, email: wantEmail ? sup.email : null });
    }
    await tx.update(schema.projects).set({ updatedAt: new Date() }).where(eq(schema.projects.id, projectId));
    return { ok: true, rows };
  });
  if (!made.ok) return made;
  if (!("rows" in made)) return made;

  const created: SentRfq[] = [];
  for (const r of made.rows) {
    const emailed = r.email ? await emailRfq(s, r.id, r.token) : false;
    const mail = await withTenantContext(s.firm.id, (tx) => mailFor(tx, s, r.id, r.token));
    created.push({
      id: r.id, number: mail.number, supplier: mail.supplier, email: mail.to ?? null, link: mail.link, subject: mail.subject, message: mail.text,
      emailed, emailFailed: !!r.email && !emailed,
    });
  }
  return { ok: true, created };
}

/* ---------- one request ---------- */

async function rfqEditor(form: FormData) {
  const s = await requireSession();
  const perms = await getPermissions(s);
  const projectId = String(form.get("projectId") ?? ""), rfqId = String(form.get("rfqId") ?? "");
  if (!UUID.safeParse(projectId).success || !UUID.safeParse(rfqId).success) redirect("/app");
  return { s, perms, projectId, rfqId, back: `/app/projects/${projectId}/quotes/requests/${rfqId}` };
}

/** Manual mode (spec 4.5): the designer sent the link from their own email, then marks the request sent. */
export async function markRfqSent(form: FormData) {
  const { s, perms, rfqId, back } = await rfqEditor(form);
  if (!perms.rfq.canEdit && !perms.rfq.canCreate) redirect(`${back}?error=permission`);
  await withTenantContext(s.firm.id, (tx) => markSent(tx, s, rfqId));
  redirect(`${back}?ok=sent`);
}

/** Closing stops the supplier's page from taking answers; reopening lets it take them again. */
export async function setRfqClosed(form: FormData) {
  const { s, perms, projectId, rfqId, back } = await rfqEditor(form);
  if (!perms.rfq.canEdit) redirect(`${back}?error=permission`);
  const close = form.get("close") === "1";
  const outcome = await withTenantContext(s.firm.id, async (tx) => {
    const [r] = await tx.select({ status: schema.rfqs.status, sentAt: schema.rfqs.sentAt, answered: schema.quotes.id })
      .from(schema.rfqs).leftJoin(schema.quotes, eq(schema.quotes.rfqId, schema.rfqs.id))
      .where(and(eq(schema.rfqs.id, rfqId), eq(schema.rfqs.projectId, projectId))).limit(1);
    if (!r) return "missing";
    const status = close ? "closed" : r.answered ? "replied" : r.sentAt ? "sent" : "draft";
    await tx.update(schema.rfqs).set({ status, updatedAt: new Date() }).where(eq(schema.rfqs.id, rfqId));
    return close ? "closed" : "reopened";
  });
  redirect(outcome === "missing" ? `/app/projects/${projectId}/quotes` : `${back}?ok=${outcome}`);
}

export type LinkResult = { ok: false; error: string } | { ok: true; link: string; subject: string; message: string; emailed: boolean; emailFailed: boolean; to: string | null };

/**
 * Only the token's hash is stored, so a lost link can't be shown again. A new link replaces it (the old one stops
 * working) and opens for another 30 days; it can go to the supplier by email at once.
 */
export async function newRfqLink(projectId: string, rfqId: string, _prev: LinkResult | null, form: FormData): Promise<LinkResult> {
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.rfq.canEdit && !perms.rfq.canCreate) return { ok: false, error: "You don't have permission to change quotation requests. Ask your admin." };
  const wantEmail = form.get("email") === "1";
  if (wantEmail && !perms.rfq.canSendExternal) return { ok: false, error: "Your admin hasn't let you email suppliers." };
  if (!UUID.safeParse(projectId).success || !UUID.safeParse(rfqId).success) return { ok: false, error: "That request no longer exists." };
  const token = randomToken(32);
  const ok = await withTenantContext(s.firm.id, async (tx) => {
    const [r] = await tx.update(schema.rfqs).set({ uploadTokenHash: sha256(token), uploadTokenExpiresAt: new Date(Date.now() + RFQ_TTL_MS), updatedAt: new Date() })
      .where(and(eq(schema.rfqs.id, rfqId), eq(schema.rfqs.projectId, projectId))).returning({ id: schema.rfqs.id });
    return !!r;
  });
  if (!ok) return { ok: false, error: "That request no longer exists." };
  const emailed = wantEmail ? await emailRfq(s, rfqId, token) : false;
  const mail = await withTenantContext(s.firm.id, (tx) => mailFor(tx, s, rfqId, token));
  return { ok: true, link: mail.link, subject: mail.subject, message: mail.text, emailed, emailFailed: wantEmail && !emailed, to: mail.to ?? null };
}

export type RemindResult = { ok: false; error: string } | { ok: true; emailed: boolean; supplier: string; to: string | null; text: string };

/**
 * Founder, 28 Dec 2026 ("Count the days, offer 'Remind'"): the same request goes to a silent supplier again, with a
 * fresh link that is open for another 30 days. With no email address on file, or when the send fails, the words come
 * back for her to paste into her own email or message. presents never chases by itself.
 */
export async function remindSupplier(projectId: string, rfqId: string): Promise<RemindResult> {
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.rfq.canEdit && !perms.rfq.canCreate) return { ok: false, error: "You don't have permission to remind suppliers. Ask your studio admin." };
  if (!UUID.safeParse(projectId).success || !UUID.safeParse(rfqId).success) return { ok: false, error: "That request no longer exists." };
  const token = randomToken(32);
  const ok = await withTenantContext(s.firm.id, async (tx) => {
    const [r] = await tx.update(schema.rfqs).set({ uploadTokenHash: sha256(token), uploadTokenExpiresAt: new Date(Date.now() + RFQ_TTL_MS), remindedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(schema.rfqs.id, rfqId), eq(schema.rfqs.projectId, projectId), eq(schema.rfqs.status, "sent"))).returning({ id: schema.rfqs.id });
    return !!r;
  });
  if (!ok) return { ok: false, error: "That request is answered or closed, so there is nothing to remind." };
  const mail = await withTenantContext(s.firm.id, (tx) => mailFor(tx, s, rfqId, token));
  const text = `A reminder of our request below.\n\n${mail.text}`;
  let emailed = false;
  if (mail.to && perms.rfq.canSendExternal) {
    try {
      const studio = s.firm.contactEmail ?? s.user.email;
      await sendEmail({ to: mail.to, subject: `Reminder: ${mail.subject}`, text, html: mail.html.replace("<body", "<body data-reminder"), fromName: s.firm.name, replyTo: inboundReplyTo(rfqId, studio) });
      emailed = true;
    } catch (e) { console.error("rfq reminder failed", rfqId, e instanceof Error ? e.message : e); }
  }
  return { ok: true, emailed, supplier: mail.supplier, to: mail.to ?? null, text };
}

/* ---------- quotes ---------- */

async function quoteItems(tx: Tx, rfqId: string) {
  const i = schema.rfqItems;
  return tx.select({ id: i.id, linkId: i.projectLinkId, cardId: i.productCardId, title: i.snapshotTitle }).from(i).where(eq(i.rfqId, rfqId));
}

/** Checks a file the browser stored for this quote. A refused file is removed and the person is told why. */
async function checkedFile(firmId: string, projectId: string, quoteId: string, fileUrl: string | null): Promise<StoredQuoteFile | null | QuoteFormError> {
  if (!fileUrl) return null;
  try {
    return await readQuoteUpload(fileUrl, firmId, projectId, quoteId);
  } catch (e) {
    if (e instanceof QuoteFileRefused) return { error: QUOTE_FILE_ERRORS[e.code === "file" ? "failed" : e.code], field: "file" };
    throw e;
  }
}

/**
 * Channel C (spec 4.6): a supplier answered by email or phone, and the designer types their quote in, or lets the AI
 * read their file first (readTheirQuote) and checks what it filled in. Either way it is saved as a quote to review.
 */
export async function enterQuote(projectId: string, rfqId: string, form: FormData): Promise<QuoteSaveResult> {
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.quotes.canCreate) return { ok: false, error: "You don't have permission to add quotes. Ask your admin." };
  if (!UUID.safeParse(projectId).success || !UUID.safeParse(rfqId).success) return { ok: false, error: "That request no longer exists." };
  const refs = readQuoteRefs(form);
  if ("error" in refs) return { ok: false, ...refs };
  const items = await withTenantContext(s.firm.id, (tx) => quoteItems(tx, rfqId));
  const read = readQuoteForm(form, items);
  if ("error" in read) return { ok: false, ...read };
  const checks = readChecks(form, items.map((i) => i.id));
  const file = await checkedFile(s.firm.id, projectId, refs.quoteId, refs.fileUrl);
  if (file && "error" in file) return { ok: false, ...file };
  const fromAi = form.get("read") === "1";
  const id = await withTenantContext(s.firm.id, async (tx) => {
    const [r] = await tx.select({ number: schema.rfqs.rfqNumber, supplierId: schema.rfqs.supplierId, status: schema.rfqs.status, projectStatus: schema.projects.status })
      .from(schema.rfqs).innerJoin(schema.projects, eq(schema.projects.id, schema.rfqs.projectId))
      .where(and(eq(schema.rfqs.id, rfqId), eq(schema.rfqs.projectId, projectId))).limit(1);
    if (!r) return { error: "That request no longer exists." };
    if (r.projectStatus !== "active") return { error: "Quotations can only be added while the project is active." };
    const [taken] = await tx.select({ id: schema.quotes.id }).from(schema.quotes).where(eq(schema.quotes.id, refs.quoteId)).limit(1);
    if (taken) return { error: "This quotation is saved already. Open it from the Quotations tab." };
    const [q] = await tx.insert(schema.quotes).values({
      id: refs.quoteId, firmId: s.firm.id, projectId, supplierId: r.supplierId, rfqId, quoteNumber: read.data.reference ?? r.number,
      quoteDate: localDay(String(form.get("localDate") ?? "")), validUntil: read.data.validUntil, sourceChannel: fromAi ? "direct_upload" : "manual_entry",
      status: "draft_ai_review", sourceBlobUrl: file?.url ?? null, notes: quoteNotes(read.data, items), createdBy: s.user.id,
      aiNeedsCheckFields: fromAi ? checkRecord(checks.quote) : {},
    }).returning({ id: schema.quotes.id });
    await writeQuoteLines(tx, s.firm.id, q.id, read.data, items, fromAi ? checks.lines : {});
    if (r.status !== "closed") await tx.update(schema.rfqs).set({ status: "replied", updatedAt: new Date() }).where(eq(schema.rfqs.id, rfqId));
    return { id: q.id };
  });
  if ("error" in id) return { ok: false, error: id.error ?? "That didn't save." };
  const saved = id.id, keep = file?.url ?? null;
  after(() => tidyQuoteFolder(s.firm.id, projectId, saved, keep));
  redirect(`/app/projects/${projectId}/quotes/${saved}?ok=entered`);
}

/** A quote waiting for review can be corrected before it is confirmed. A new file replaces the old one. */
export async function updateQuote(projectId: string, quoteId: string, form: FormData): Promise<QuoteSaveResult> {
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.quotes.canEdit) return { ok: false, error: "You don't have permission to change quotes. Ask your admin." };
  if (!UUID.safeParse(projectId).success || !UUID.safeParse(quoteId).success) return { ok: false, error: "That quotation no longer exists." };
  const head = await withTenantContext(s.firm.id, async (tx) => {
    const [q] = await tx.select({ rfqId: schema.quotes.rfqId, status: schema.quotes.status, file: schema.quotes.sourceBlobUrl })
      .from(schema.quotes).where(and(eq(schema.quotes.id, quoteId), eq(schema.quotes.projectId, projectId))).limit(1);
    return q && q.rfqId ? { ...q, rfqId: q.rfqId, items: await quoteItems(tx, q.rfqId) } : null;
  });
  if (!head) return { ok: false, error: "That quotation no longer exists." };
  if (head.status !== "draft_ai_review") return { ok: false, error: "Only a quotation waiting for review can be changed." };
  const read = readQuoteForm(form, head.items);
  if ("error" in read) return { ok: false, ...read };
  const checks = readChecks(form, head.items.map((i) => i.id));
  const fileUrl = String(form.get("fileUrl") ?? "").trim() || null;
  const file = await checkedFile(s.firm.id, projectId, quoteId, fileUrl);
  if (file && "error" in file) return { ok: false, ...file };
  const done = await withTenantContext(s.firm.id, async (tx) => {
    const [q] = await tx.update(schema.quotes).set({
      quoteNumber: read.data.reference ?? undefined, validUntil: read.data.validUntil, notes: quoteNotes(read.data, head.items),
      ...(file ? { sourceBlobUrl: file.url } : {}), aiNeedsCheckFields: checkRecord(checks.quote), updatedAt: new Date(),
    }).where(and(eq(schema.quotes.id, quoteId), eq(schema.quotes.status, "draft_ai_review"))).returning({ id: schema.quotes.id });
    if (!q) return false;
    await writeQuoteLines(tx, s.firm.id, quoteId, read.data, head.items, checks.lines);
    return true;
  });
  if (!done) return { ok: false, error: "Only a quotation waiting for review can be changed." };
  if (file && head.file && head.file !== file.url) await discardQuoteFile(head.file, s.firm.id);
  const keep = file?.url ?? head.file;
  after(() => tidyQuoteFolder(s.firm.id, projectId, quoteId, keep));
  redirect(`/app/projects/${projectId}/quotes/${quoteId}?ok=saved`);
}

export type ReadResult =
  | { ok: true; draft: QuoteDraft; filled: number; total: number; others: string[] }
  | { ok: false; error: string; fileUrl: string | null };

/**
 * Spec 4.6 channel C with AI: the designer uploads the supplier's PDF or photo and the AI fills in the quote form,
 * marking what to check. Nothing is saved until the designer saves the form; the file stays attached either way.
 */
export async function readTheirQuote(projectId: string, rfqId: string, quoteId: string, fileUrl: string): Promise<ReadResult> {
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.quotes.canCreate) return { ok: false, error: "You don't have permission to add quotes. Ask your admin.", fileUrl: null };
  if (![projectId, rfqId, quoteId].every((x) => UUID.safeParse(x).success)) return { ok: false, error: "That request no longer exists.", fileUrl: null };
  const file = await checkedFile(s.firm.id, projectId, quoteId, fileUrl);
  if (!file) return { ok: false, error: QUOTE_FILE_ERRORS.failed, fileUrl: null };
  if ("error" in file) return { ok: false, error: file.error, fileUrl: null };
  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [r] = await tx.select({ supplier: schema.suppliers.name, status: schema.projects.status, currency: schema.projects.defaultCurrency })
      .from(schema.rfqs).innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.rfqs.supplierId)).innerJoin(schema.projects, eq(schema.projects.id, schema.rfqs.projectId))
      .where(and(eq(schema.rfqs.id, rfqId), eq(schema.rfqs.projectId, projectId))).limit(1);
    if (!r) return null;
    const i = schema.rfqItems;
    const items = await tx.select({ id: i.id, title: i.snapshotTitle, sku: i.snapshotSkuCode, quantity: i.requestedQuantity, notes: i.notes })
      .from(i).where(eq(i.rfqId, rfqId)).orderBy(asc(i.snapshotTitle), asc(i.id));
    return { ...r, items };
  });
  if (!data) return { ok: false, error: "That request no longer exists.", fileUrl: null };
  if (data.status !== "active") return { ok: false, error: "Quotations can only be added while the project is active.", fileUrl: null };
  const keep = (error: string): ReadResult => ({ ok: false, error: `${error} The file stays attached, so you can type the prices in below.`, fileUrl: file.url });
  if (file.size > READ_MAX_BYTES) return keep("This file is too large for the AI to read (over 14 MB).");
  try {
    const bytes = await readStoredBytes(file.url, READ_MAX_BYTES);
    const type = sniffQuoteFile(bytes);
    if (!type) {
      await discardQuoteFile(file.url, s.firm.id);
      return { ok: false, error: QUOTE_FILE_ERRORS.type, fileUrl: null };
    }
    const wait = await aiTurn(s.firm.id, s.user.id, "quote_file");
    if (wait != null) return keep(`You have reached the limit of ${AI_PER_PERSON_HOUR} AI readings an hour, so the AI can read it ${inMinutes(wait)}.`);
    const reading = await readQuotation({
      files: [{ bytes, mediaType: type }], items: data.items, supplierName: data.supplier, defaultCurrency: data.currency ?? s.firm.defaultCurrency, hint: file.url,
    });
    const filled = Object.values(reading.lines).filter((l) => l.price).length;
    if (!filled) return keep("The AI found no prices for these products in the file.");
    return { ok: true, draft: draftFromReading(reading, data.items, file.url), filled, total: data.items.length, others: reading.others };
  } catch (e) {
    if (e instanceof QuoteReadError && e.code === "too_big") return keep("This file is too large for the AI to read (over 14 MB).");
    console.error("quote reading failed", rfqId, e instanceof StoredFileError ? `file: ${e.message}` : e instanceof Error ? e.message : e);
    return keep("The AI couldn't read the file just now. Try again in a minute.");
  }
}

const CONFIRM_ERRORS = { missing: "missing", not_draft: "decided", project_locked: "locked", no_lines: "empty" } as const;

/** Spec 4.6 step 4: someone with quotes approval confirms, and the prices flow onto the project's products. */
export async function confirmQuoteAction(form: FormData) {
  const s = await requireSession();
  const perms = await getPermissions(s);
  const projectId = String(form.get("projectId") ?? ""), quoteId = String(form.get("quoteId") ?? "");
  if (!UUID.safeParse(projectId).success || !UUID.safeParse(quoteId).success) redirect("/app");
  const back = `/app/projects/${projectId}/quotes/${quoteId}`;
  if (!perms.quotes.canApprove) redirect(`${back}?error=permission`);
  const outcome = await withTenantContext(s.firm.id, (tx) => confirmQuote(tx, s, quoteId));
  redirect(outcome === "confirmed" ? `${back}?ok=confirmed` : `${back}?error=${CONFIRM_ERRORS[outcome]}`);
}

/** Founder, 28 Dec 2026: one product of a quotation can be accepted from the quotation's own page too. */
export async function acceptLineAction(form: FormData) {
  const s = await requireSession();
  const perms = await getPermissions(s);
  const projectId = String(form.get("projectId") ?? ""), quoteId = String(form.get("quoteId") ?? ""), linkId = String(form.get("linkId") ?? "");
  if (![projectId, quoteId, linkId].every((v) => UUID.safeParse(v).success)) redirect("/app");
  const back = `/app/projects/${projectId}/quotes/${quoteId}`;
  if (!perms.quotes.canApprove) redirect(`${back}?error=permission`);
  const outcome = await withTenantContext(s.firm.id, (tx) => acceptQuoteLine(tx, s, quoteId, linkId));
  redirect(outcome === "confirmed" ? `${back}?ok=one` : `${back}?error=${CONFIRM_ERRORS[outcome]}`);
}

/** Rejects one product of the offer (with linkId) or everything nobody decided yet (founder, 28 Dec 2026). */
export async function declineQuoteAction(form: FormData) {
  const s = await requireSession();
  const perms = await getPermissions(s);
  const projectId = String(form.get("projectId") ?? ""), quoteId = String(form.get("quoteId") ?? ""), linkId = String(form.get("linkId") ?? "");
  if (!UUID.safeParse(projectId).success || !UUID.safeParse(quoteId).success || (linkId && !UUID.safeParse(linkId).success)) redirect("/app");
  const back = `/app/projects/${projectId}/quotes/${quoteId}`;
  if (!perms.quotes.canApprove) redirect(`${back}?error=permission`);
  const out = await withTenantContext(s.firm.id, async (tx) => {
    const [q] = await tx.select({ id: schema.quotes.id }).from(schema.quotes).where(and(eq(schema.quotes.id, quoteId), eq(schema.quotes.projectId, projectId))).limit(1);
    return q ? rejectQuoteLines(tx, s, quoteId, linkId || undefined) : "missing" as const;
  });
  redirect(out === "rejected" ? `${back}?ok=${linkId ? "one_no" : "declined"}` : `${back}?error=${out === "missing" ? "missing" : out === "not_draft" ? "decided" : "empty"}`);
}
