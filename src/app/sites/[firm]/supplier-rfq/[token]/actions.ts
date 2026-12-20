"use server";
import { headers } from "next/headers";
import { and, desc, eq, gt } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import { firmSlugFromHost } from "@/lib/hosts";
import { notifyTeam } from "@/lib/presentations";
import {
  RFQ_TOKEN_RE, localDay, quoteNotes, readQuoteFile, readQuoteForm, resolveRfqToken, rfqState, writeQuoteLines, type QuoteSaveResult,
} from "@/lib/quotes";
import { removeStored, storeImage } from "@/lib/storage";

/**
 * The supplier's answer on their private page (spec 4.6 channel B, OD-13). The link's token, opened on the studio's
 * own subdomain, is the only credential. Each answer replaces the supplier's draft until the studio confirms it.
 * Nothing here reads or returns the client, client prices, other suppliers' quotes or the BOQ.
 */

const CLOSED: QuoteSaveResult = { ok: false, error: "This request is closed, so it can't take a new answer. Contact the studio directly.", closed: true };
const FAILED: QuoteSaveResult = { ok: false, error: "That didn't go through. Check your connection and try again." };

export async function submitSupplierQuote(token: string, form: FormData): Promise<QuoteSaveResult> {
  if (typeof token !== "string" || !RFQ_TOKEN_RE.test(token)) return CLOSED;
  const host = firmSlugFromHost((await headers()).get("host"));
  const r = await resolveRfqToken(token, host);
  if (!r) return CLOSED;

  const items = await withTenantContext(r.firmId, (tx) => tx.select({
    id: schema.rfqItems.id, linkId: schema.rfqItems.projectLinkId, cardId: schema.rfqItems.productCardId, title: schema.rfqItems.snapshotTitle,
  }).from(schema.rfqItems).where(eq(schema.rfqItems.rfqId, r.id)));
  const read = readQuoteForm(form, items);
  if ("error" in read) return { ok: false, ...read };
  const file = await readQuoteFile(form);
  if (file && "error" in file) return { ok: false, ...file };

  try {
    const stored = file ? await storeImage(`firms/${r.firmId}/quotes/${r.id}/quote.${file.ext}`, file.bytes, file.type) : null;
    const out = await withTenantContext(r.firmId, async (tx): Promise<QuoteSaveResult & { replaced?: string | null }> => {
      // Re-read the request under a lock: the studio may have closed it or confirmed a quote meanwhile.
      const [rfq] = await tx.select({ status: schema.rfqs.status, expiresAt: schema.rfqs.uploadTokenExpiresAt, number: schema.rfqs.rfqNumber })
        .from(schema.rfqs).where(eq(schema.rfqs.id, r.id)).for("update").limit(1);
      const [p] = await tx.select({ status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.id, r.projectId)).limit(1);
      const q = schema.quotes;
      const [confirmed] = await tx.select({ id: q.id }).from(q).where(and(eq(q.rfqId, r.id), eq(q.status, "confirmed"))).limit(1);
      if (!rfq || rfqState({ status: rfq.status, expiresAt: rfq.expiresAt, projectStatus: p?.status ?? "completed", confirmed: !!confirmed }) !== "open") return CLOSED;

      const [draft] = await tx.select({ id: q.id, file: q.sourceBlobUrl, updatedAt: q.updatedAt }).from(q)
        .where(and(eq(q.rfqId, r.id), eq(q.supplierId, r.supplierId), eq(q.sourceChannel, "supplier_portal"), eq(q.status, "draft_ai_review")))
        .orderBy(desc(q.updatedAt)).limit(1);
      if (draft && draft.updatedAt.getTime() > Date.now() - 3000) return { ok: false, error: "Your answer was just saved. Wait a moment before sending it again." };

      const values = {
        quoteNumber: read.data.reference ?? rfq.number, quoteDate: localDay(String(form.get("localDate") ?? "")), validUntil: read.data.validUntil,
        notes: quoteNotes(read.data, items), updatedAt: new Date(),
      };
      let quoteId: string;
      if (draft) {
        await tx.update(q).set({ ...values, ...(stored ? { sourceBlobUrl: stored } : {}) }).where(eq(q.id, draft.id));
        quoteId = draft.id;
      } else {
        const [row] = await tx.insert(q).values({
          firmId: r.firmId, projectId: r.projectId, supplierId: r.supplierId, rfqId: r.id, sourceChannel: "supplier_portal",
          status: "draft_ai_review", sourceBlobUrl: stored, createdBy: null, ...values,
        }).returning({ id: q.id });
        quoteId = row.id;
      }
      await writeQuoteLines(tx, r.firmId, quoteId, read.data, items);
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
          title: draft ? `${sup?.name ?? "A supplier"} changed their quote` : `Quote from ${sup?.name ?? "a supplier"}`,
          body: `${rfq.number}: ${read.data.lines.length} of ${items.length} products priced.`,
        });
      }
      return { ok: true, savedAt: new Date().toISOString(), replaced: stored && draft?.file && draft.file !== stored ? draft.file : null };
    });
    if (out.ok && out.replaced) await removeStored(out.replaced);
    if (!out.ok) return out;
    return { ok: true, savedAt: out.savedAt };
  } catch (e) {
    console.error("supplier quote failed", r.id, e instanceof Error ? e.message : e);
    return FAILED;
  }
}
