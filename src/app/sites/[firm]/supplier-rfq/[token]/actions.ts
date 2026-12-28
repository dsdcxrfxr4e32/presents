"use server";
import { headers } from "next/headers";
import { after } from "next/server";
import { and, desc, eq, gt, inArray, isNotNull } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import { firmSlugFromHost } from "@/lib/hosts";
import { notifyTeam } from "@/lib/notifications";
import { requestName, requestNo } from "@/lib/request-name";
import { sendSupplierCopy } from "@/lib/quote-copy";
import { QUOTE_FILE_ERRORS } from "@/lib/quote-files";
import { QuoteFileRefused, discardQuoteFile, readQuoteUpload, tidyQuoteFolder, type StoredQuoteFile } from "@/lib/quote-storage";
import {
  RFQ_TOKEN_RE, confirmedByHand, localDay, keepVersion, openAnswer, reopenFilledQuote, quoteNotes, readQuoteForm, readQuoteRefs, resolveRfqToken, rfqState, writeQuoteLines, type QuoteSaveResult,
} from "@/lib/quotes";

/**
 * The supplier's answer on their private page (spec 4.6 channel B, OD-13). The link's token, opened on the studio's
 * own subdomain, is the only credential. Each answer fills in the
 * products' supplier prices by itself, and the supplier can correct it until the studio confirms it or closes the request.
 * Nothing here reads or returns the client, client prices, other suppliers' quotes or the BOQ.
 */

const CLOSED: QuoteSaveResult = { ok: false, error: "This request is closed, so it can't take a new answer. Contact the studio directly.", closed: true };
const FAILED: QuoteSaveResult = { ok: false, error: "That didn't go through. Check your connection and try again." };
const STALE: QuoteSaveResult = { ok: false, error: "This page is out of date. Reload it and send your answer again." };

export async function submitSupplierQuote(token: string, form: FormData): Promise<QuoteSaveResult> {
  if (typeof token !== "string" || !RFQ_TOKEN_RE.test(token)) return CLOSED;
  const host = firmSlugFromHost((await headers()).get("host"));
  const r = await resolveRfqToken(token, host);
  if (!r) return CLOSED;

  const items = await withTenantContext(r.firmId, (tx) => tx.select({
    id: schema.rfqItems.id, linkId: schema.rfqItems.projectLinkId, cardId: schema.rfqItems.productCardId, title: schema.rfqItems.snapshotTitle,
  }).from(schema.rfqItems).where(eq(schema.rfqItems.rfqId, r.id)));
  const refs = readQuoteRefs(form);
  if ("error" in refs) return { ok: false, ...refs };
  const read = readQuoteForm(form, items);
  if ("error" in read) return { ok: false, ...read };
  // Their file went straight to storage from the browser, into this answer's own folder (spec 7.3, OD-13).
  let file: StoredQuoteFile | null = null;
  if (refs.fileUrl) {
    try {
      file = await readQuoteUpload(refs.fileUrl, r.firmId, r.projectId, refs.quoteId);
    } catch (e) {
      if (e instanceof QuoteFileRefused) return { ok: false, error: QUOTE_FILE_ERRORS[e.code === "file" ? "failed" : e.code], field: "file" };
      console.error("supplier quote file check failed", r.id, e instanceof Error ? e.message : e);
      return FAILED;
    }
  }
  const stored = file?.url ?? null;

  try {
    const out = await withTenantContext(r.firmId, async (tx): Promise<QuoteSaveResult & { replaced?: string | null; changed?: boolean; saved?: { id: string; file: string | null; older: string | null } }> => {
      // Re-read the request under a lock: the studio may have closed it or confirmed a quote meanwhile.
      const [rfq] = await tx.select({ status: schema.rfqs.status, expiresAt: schema.rfqs.uploadTokenExpiresAt, number: schema.rfqs.rfqNumber })
        .from(schema.rfqs).where(eq(schema.rfqs.id, r.id)).for("update").limit(1);
      const [p] = await tx.select({ status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.id, r.projectId)).limit(1);
      const q = schema.quotes;
      const [confirmed] = await tx.select({ id: q.id }).from(q).where(confirmedByHand(r.id)).limit(1);
      if (!rfq || rfqState({ status: rfq.status, expiresAt: rfq.expiresAt, projectStatus: p?.status ?? "completed", confirmed: !!confirmed }) !== "open") return CLOSED;

      const [draft] = await tx.select({ id: q.id, status: q.status, file: q.sourceBlobUrl, updatedAt: q.updatedAt }).from(q)
        .where(openAnswer(r.id, r.supplierId)).orderBy(desc(q.updatedAt)).for("update").limit(1);
      if (draft && draft.updatedAt.getTime() > Date.now() - 3000) return { ok: false, error: "Your answer was just saved. Wait a moment before sending it again." };
      // The page names the answer it changes. Another window may have sent one meanwhile, or the studio declined it.
      if (draft ? draft.id !== refs.quoteId : (await tx.select({ id: q.id }).from(q).where(eq(q.id, refs.quoteId)).limit(1)).length > 0) return STALE;

      const values = {
        quoteNumber: read.data.reference ?? rfq.number, quoteDate: localDay(String(form.get("localDate") ?? "")), validUntil: read.data.validUntil,
        notes: quoteNotes(read.data, items), updatedAt: new Date(),
      };
      let quoteId: string;
      if (draft) {
        // Its lines are written anew, so products that took a price from it let go of the line first; the changed
        // answer waits for a person again.
        // The earlier answer stays as a quote of its own, marked replaced (founder, 28 Dec 2026: every version is kept).
        await keepVersion(tx, draft.id);
        await reopenFilledQuote(tx, draft.id);
        await tx.update(q).set({ ...values, ...(stored ? { sourceBlobUrl: stored } : {}) }).where(eq(q.id, draft.id));
        quoteId = draft.id;
      } else {
        const [row] = await tx.insert(q).values({
          id: refs.quoteId, firmId: r.firmId, projectId: r.projectId, supplierId: r.supplierId, rfqId: r.id, sourceChannel: "supplier_portal",
          status: "draft_ai_review", sourceBlobUrl: stored, createdBy: null, ...values,
        }).returning({ id: q.id });
        quoteId = row.id;
      }
      await writeQuoteLines(tx, r.firmId, quoteId, read.data, items);
      // Founder, 28 Dec 2026 (red pill "Not available"): a product the supplier cannot supply says so on its line,
      // with their own words, instead of waiting as "Pending". This is information; the designer decides what follows.
      const L = schema.projectLinks;
      const gone = [
        ...read.data.unpriced.map((u) => ({ itemId: u.itemId, note: u.note })),
        ...read.data.lines.filter((x) => x.finish === "red").map((x) => ({ itemId: x.itemId, note: x.note })),
      ];
      const goneLinks = gone.flatMap((g) => { const it = items.find((x) => x.id === g.itemId); return it ? [{ linkId: it.linkId, note: g.note }] : []; });
      const back = items.map((x) => x.linkId).filter((id) => !goneLinks.some((g) => g.linkId === id));
      if (back.length) await tx.update(L).set({ quoteUnavailable: false, quoteUnavailableNote: null }).where(and(inArray(L.id, back), eq(L.quoteUnavailable, true), isNotNull(L.quoteUnavailableNote)));
      for (const g of goneLinks) await tx.update(L).set({ quoteUnavailable: true, quoteUnavailableNote: (g.note ?? "").slice(0, 500) || "The supplier marked it unavailable.", quoteNotNeeded: false, updatedAt: new Date() }).where(eq(L.id, g.linkId));
      // Founder, 28 Dec 2026 ("Review, then one click", over his 24 Dec "fill in by themselves"): the quote waits in
      // the list with its prices until a person accepts it.
      await tx.update(schema.rfqs).set({ status: "replied", updatedAt: new Date() }).where(eq(schema.rfqs.id, r.id));

      // The team hears about a new answer at once, and about changes to it at most every ten minutes.
      const actionUrl = `/app/projects/${r.projectId}/quotes/${quoteId}`;
      const n = schema.notifications;
      const [recent] = await tx.select({ id: n.id }).from(n)
        .where(and(eq(n.actionUrl, actionUrl), gt(n.createdAt, new Date(Date.now() - 10 * 60_000)))).limit(1);
      if (!recent) {
        const [sup] = await tx.select({ name: schema.suppliers.name }).from(schema.suppliers).where(eq(schema.suppliers.id, r.supplierId)).limit(1);
        await notifyTeam(tx, {
          module: "quotes", firmId: r.firmId, projectId: r.projectId, createdBy: r.createdBy, eventKey: "quote.arrived", actionUrl,
          title: draft ? `${sup?.name ?? "A supplier"} changed their quotation` : `Quotation from ${sup?.name ?? "a supplier"}`,
          body: `${requestName(rfq.number)}: ${read.data.lines.length} of ${items.length} products priced. It waits in the list for you to accept it.`,
        });
      }
      return {
        ok: true, savedAt: new Date().toISOString(), replaced: null,
        // The file of an earlier answer stays with that answer.
        saved: { id: quoteId, file: stored ?? draft?.file ?? null, older: draft?.file ?? null }, changed: !!draft,
      };
    });
    if (out.ok && out.replaced) await discardQuoteFile(out.replaced, r.firmId);
    if (out.ok && out.saved) {
      const { id, file: keep, older } = out.saved;
      after(async () => {
        const kept = await withTenantContext(r.firmId, (tx) => tx.select({ file: schema.quotes.sourceBlobUrl }).from(schema.quotes).where(eq(schema.quotes.rfqId, r.id)));
        await tidyQuoteFolder(r.firmId, r.projectId, id, [keep, older, ...kept.map((k) => k.file)]);
      });
      // Their proof (founder, 28 Dec 2026): a confirmation with everything they entered as a PDF.
      // It goes only to the address the request was emailed to (his pick, "Only the address on file").
      const changed = out.changed === true;
      after(() => sendSupplierCopy(r, changed));
    }
    if (!out.ok) {
      // A closed request takes no more answers, so its file goes too. Otherwise the page can send it again.
      if (stored && out.closed) await discardQuoteFile(stored, r.firmId);
      return out;
    }
    return { ok: true, savedAt: out.savedAt };
  } catch (e) {
    console.error("supplier quote failed", r.id, e instanceof Error ? e.message : e);
    return FAILED;
  }
}
