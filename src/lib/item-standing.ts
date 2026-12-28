import "server-only";
import { and, count, desc, eq, gt, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import { leadText } from "./boq";
import type { Tracking } from "./tracking";
import { answerOfKind, stepOf, type QuoteFlag, type Standing } from "./item-steps";

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

const latestDay = (rows: { linkId: string; at: Date | null }[], linkId: string) =>
  rows.filter((r) => r.linkId === linkId && r.at).map((r) => r.at!.toISOString().slice(0, 10)).sort().at(-1) ?? null;
const later = (a: string | null, b: string | null) => (a && b ? (a > b ? a : b) : a ?? b);
/** What presents recorded and what the studio noted by hand, whichever is newer. Asking again after a quote came reads "Asked" again. */
function quoteOf(appAsked: string | null, handAsked: string | null, appReceived: string | null, handReceived: string | null, notNeeded: boolean): QuoteFlag {
  const askedOn = later(appAsked, handAsked), receivedOn = later(appReceived, handReceived);
  return {
    state: notNeeded ? "unneeded" : receivedOn && (!askedOn || receivedOn >= askedOn) ? "received" : askedOn ? "asked" : "none",
    askedOn, receivedOn, appAsked: !!askedOn && askedOn === appAsked, appReceived: !!receivedOn && receivedOn === appReceived,
  };
}

/**
 * Where each product of a project stands by itself (founder, 22 Dec 2026: everything moves product by product).
 * Read from what is already recorded: requests and quotes, the client's price, open presentation links, the flags
 * left on it, its approval and its order. `seeCost` is false for people who may not see supplier prices.
 */
export async function standingOf(tx: Tx, projectId: string, linkIds: string[], opts: { seeCost: boolean }): Promise<Map<string, Standing>> {
  const out = new Map<string, Standing>();
  if (!linkIds.length) return out;
  const L = schema.projectLinks, ql = schema.quoteLines, q = schema.quotes, sup = schema.suppliers;

  const links = await tx.select({
    id: L.id, status: L.linkStatus, tracking: L.trackingStatus, clientPrice: L.snapshotClientPrice, tradePrice: L.snapshotTradePrice,
    currency: L.currency, leadText: L.leadTimeText, leadDays: L.leadTimeDays, activeLine: L.activeQuoteLineId,
    formula: L.pricingFormulaType, formulaValue: L.pricingFormulaValue, askedAt: L.clientAskedAt,
    quoteAskedOn: L.quoteAskedOn, quoteReceivedOn: L.quoteReceivedOn, quoteNotNeeded: L.quoteNotNeeded,
    unavailable: L.quoteUnavailable, why: L.quoteUnavailableNote, costWas: L.supplierPriceWas, orderedQty: L.quantityWhenOrdered,
  }).from(L).where(and(eq(L.projectId, projectId), inArray(L.id, linkIds)));

  // Confirmed prices from suppliers, newest first. The one in use is the product's active quote line.
  const prices = await tx.select({
    lineId: ql.id, linkId: ql.projectLinkId, price: ql.unitTradePrice, currency: ql.currency, leadText: ql.leadTimeText, leadDays: ql.leadTimeDays,
    supplierId: q.supplierId, supplier: sup.name, validUntil: q.validUntil,
  }).from(ql).innerJoin(q, eq(q.id, ql.quoteId)).innerJoin(sup, eq(sup.id, q.supplierId))
    .where(and(eq(q.projectId, projectId), or(eq(q.status, "confirmed"), isNotNull(ql.acceptedAt)), inArray(ql.projectLinkId, linkIds))).orderBy(desc(q.quoteDate), desc(ql.createdAt));

  const R = schema.rfqs, ri = schema.rfqItems;
  const asked = await tx.select({ linkId: ri.projectLinkId, at: R.sentAt, rfqId: R.id, status: R.status }).from(ri).innerJoin(R, eq(R.id, ri.rfqId))
    .where(and(eq(R.projectId, projectId), inArray(R.status, ["sent", "replied"]), inArray(ri.projectLinkId, linkIds)));

  // Every quote that came in through presents, also one still being checked: the day it arrived is what counts here.
  const every = await tx.select({ linkId: ql.projectLinkId, at: q.createdAt, status: q.status, rejectedAt: ql.rejectedAt }).from(ql).innerJoin(q, eq(q.id, ql.quoteId))
    .where(and(eq(q.projectId, projectId), ne(q.status, "superseded"), inArray(ql.projectLinkId, linkIds))).orderBy(desc(q.createdAt), desc(ql.createdAt));
  const said = (x: (typeof every)[number]) => x.status === "rejected" || x.rejectedAt != null;
  const came = every.filter((x) => !said(x));
  // Quotes nobody accepted yet, newest first, with how many products each one prices.
  const open = await tx.select({ linkId: ql.projectLinkId, quoteId: q.id, price: ql.unitTradePrice, currency: ql.currency, supplier: sup.name, leadText: ql.leadTimeText, leadDays: ql.leadTimeDays, finish: ql.finishStatus })
    .from(ql).innerJoin(q, eq(q.id, ql.quoteId)).innerJoin(sup, eq(sup.id, q.supplierId))
    .where(and(eq(q.projectId, projectId), eq(q.status, "draft_ai_review"), isNull(ql.acceptedAt), isNull(ql.rejectedAt), inArray(ql.projectLinkId, linkIds))).orderBy(desc(q.createdAt), desc(ql.createdAt));
  const sizes = open.length ? await tx.select({ quoteId: ql.quoteId, n: count() }).from(ql)
    .where(and(isNull(ql.acceptedAt), isNull(ql.rejectedAt), inArray(ql.quoteId, [...new Set(open.map((o) => o.quoteId))]))).groupBy(ql.quoteId) : [];

  const F = schema.itemFlags;
  const flags = await tx.select({ linkId: F.projectLinkId, kind: F.kind, via: F.via, by: F.actorLabel, at: F.createdAt })
    .from(F).where(and(eq(F.projectId, projectId), inArray(F.projectLinkId, linkIds))).orderBy(desc(F.createdAt), desc(F.id));

  // Still open in front of the client: a live link where this product has no answer yet.
  const P = schema.presentations, pi = schema.presentationItems;
  const shown = await tx.select({ linkId: pi.projectLinkId, at: P.createdAt }).from(pi).innerJoin(P, eq(P.id, pi.presentationId))
    .where(and(eq(P.projectId, projectId), eq(P.isLinkActive, true), isNull(P.submittedAt), eq(P.isLockedBySubmission, false), gt(P.expiresAt, new Date()),
      eq(pi.clientDecision, "pending"), isNull(pi.clientRemark), inArray(pi.projectLinkId, linkIds)));

  for (const l of links) {
    const mine = prices.filter((p) => p.linkId === l.id);
    const inUse = mine.find((p) => p.lineId === l.activeLine) ?? mine[0] ?? null;
    const flag = flags.find((f) => f.linkId === l.id) ?? null;
    const lastShown = shown.filter((x) => x.linkId === l.id).map((x) => x.at.getTime()).sort((a, b) => b - a)[0];
    const hasCost = Boolean(inUse) || l.tradePrice != null;
    const wait = open.find((o) => o.linkId === l.id) ?? null;
    const client = flag ? { answer: answerOfKind(flag.kind), at: flag.at.toISOString(), via: flag.via as "link" | "studio", by: flag.by } : null;
    const quote = quoteOf(latestDay(asked, l.id), l.quoteAskedOn, latestDay(came, l.id), l.quoteReceivedOn, l.quoteNotNeeded);
    // Founder, 28 Dec 2026: "I rejected the offer. But it does not show anything here." The newest quote for this
    // product was turned down, and nothing was asked or noted since: the row says so.
    const newest = every.find((x) => x.linkId === l.id);
    if (newest && said(newest) && quote.state !== "unneeded") {
      const day = newest.at.toISOString().slice(0, 10);
      if ((!quote.askedOn || quote.askedOn <= day) && (!l.quoteReceivedOn || l.quoteReceivedOn <= day)) { quote.state = "rejected"; quote.receivedOn = day; quote.appReceived = true; }
    }
    if (l.unavailable && quote.state !== "unneeded") { quote.state = "unavailable"; quote.why = l.why; }
    // The request that still waits, newest first: the one a reminder goes to.
    if (quote.state === "asked") quote.rfqId = asked.filter((a) => a.linkId === l.id && a.status === "sent" && a.at).sort((a, b) => b.at!.getTime() - a.at!.getTime())[0]?.rfqId ?? null;
    quote.validUntil = (mine.find((p) => p.lineId === l.activeLine)?.validUntil as string | null | undefined) ?? null;
    const withClient = (lastShown !== undefined && (!flag || lastShown > flag.at.getTime())) || (l.askedAt != null && (!flag || l.askedAt.getTime() > flag.at.getTime()));
    const step = stepOf({
      tracking: l.tracking as Tracking, approved: l.status === "approved", client: client?.answer ?? null,
      withClient,
      priced: l.clientPrice != null, hasCost, asked: quote.state === "asked",
    });
    out.set(l.id, {
      step, approved: l.status === "approved", withClient, tracking: l.tracking as Tracking, client, quote,
      waiting: wait ? { quoteId: wait.quoteId, supplier: wait.supplier, price: opts.seeCost ? wait.price : null, currency: wait.currency, products: sizes.find((x) => x.quoteId === wait.quoteId)?.n ?? 1, lead: leadText(wait.leadText, wait.leadDays), finish: wait.finish } : null,
      supplier: inUse
        ? { name: inUse.supplier, price: opts.seeCost ? inUse.price : null, currency: inUse.currency, lead: leadText(inUse.leadText, inUse.leadDays), answers: new Set(mine.map((p) => p.supplierId)).size }
        : null,
      cost: opts.seeCost ? (inUse?.price ?? l.tradePrice) : null,
      clientPrice: l.clientPrice, currency: l.currency,
      pricing: { formula: l.formula, value: l.formulaValue },
      costWas: opts.seeCost ? l.costWas : null, orderedQty: l.orderedQty,
    });
  }
  return out;
}
