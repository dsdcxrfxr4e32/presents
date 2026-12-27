import "server-only";
import { and, asc, desc, eq, inArray, isNull, max, ne, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { schema, withTenantContext } from "@/db";
import { formatMoney } from "./money";
import { notifyTeam } from "./notifications";

/**
 * The bill of quantities (spec 2.6.3 to 2.6.5, 3.6, 4.8). A project has at most one draft at a time; promoting it
 * makes it final and read-only, and the next change opens a new draft as a copy of that final, one version up.
 * Clients' approvals put products on the draft; a newer confirmed quote never rewrites a BOQ price by itself (OD-02).
 */

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

/** Who places the order for a product (OD-01). The studio is the firm. */
export const WHO_ORDERS = { firm: "Studio", client: "Client" } as const;
export type WhoOrders = keyof typeof WHO_ORDERS;

export const BOQ_STATUS = {
  draft: { label: "Draft", pill: "pill pill-yellow" },
  final: { label: "Final", pill: "pill pill-green" },
  superseded: { label: "Replaced", pill: "pill pill-neutral" },
} as const;

/** Products the BOQ can take: anything in the project that the client hasn't declined and that hasn't been replaced. */
export const BOQ_ADDABLE = ["dump", "active", "approved"] as const;

/** A team member acting on the BOQ, or a client approving through a presentation on behalf of its creator. */
export type BoqActor = { firmId: string; userId: string; label: string; kind: "user" | "client" | "supplier" };

export const boqUrl = (projectId: string, lineId?: string) =>
  `/app/projects/${projectId}/boq${lineId ? `?line=${lineId}#line-${lineId}` : ""}`;

/** Marks the BOQ as changed, so a promotion only goes ahead on the version the person last saw. */
export async function touchBoq(tx: Tx, boqId: string) {
  await tx.update(schema.boqs).set({ updatedAt: new Date() }).where(eq(schema.boqs.id, boqId));
}

export async function draftOf(tx: Tx, projectId: string) {
  const b = schema.boqs;
  const [d] = await tx.select().from(b).where(and(eq(b.projectId, projectId), eq(b.status, "draft"))).limit(1);
  return d ?? null;
}

/** The BOQ the project works from: its draft, or else its final. */
export async function currentBoq(tx: Tx, projectId: string) {
  const b = schema.boqs;
  const [x] = await tx.select().from(b).where(and(eq(b.projectId, projectId), ne(b.status, "superseded")))
    .orderBy(sql`case when ${b.status} = 'draft' then 0 else 1 end`, desc(b.versionNumber)).limit(1);
  return x ?? null;
}

/**
 * The project's draft, opened when there is none: version 1, or the next version as a copy of the final with every
 * line and its notes, so work carries on where the final left off (spec 4.8.3). The project row is locked first, so
 * two approvals arriving together can't both open a draft.
 */
export async function ensureDraft(tx: Tx, a: BoqActor, projectId: string) {
  await tx.select({ id: schema.projects.id }).from(schema.projects).where(eq(schema.projects.id, projectId)).for("update");
  const open = await draftOf(tx, projectId);
  if (open) return open;
  const b = schema.boqs;
  const [{ top }] = await tx.select({ top: max(b.versionNumber) }).from(b).where(eq(b.projectId, projectId));
  const [final] = await tx.select({ id: b.id }).from(b).where(and(eq(b.projectId, projectId), eq(b.status, "final")))
    .orderBy(desc(b.versionNumber)).limit(1);
  const [draft] = await tx.insert(b).values({
    firmId: a.firmId, projectId, versionNumber: (top ?? 0) + 1, status: "draft", parentBoqId: final?.id ?? null, createdBy: a.userId,
  }).returning();
  if (final) await copyLines(tx, final.id, draft.id);
  return draft;
}

async function copyLines(tx: Tx, fromId: string, toId: string) {
  const bl = schema.boqLines, n = schema.boqLineNotes;
  const lines = await tx.select().from(bl).where(eq(bl.boqId, fromId)).orderBy(asc(bl.sortOrder), asc(bl.createdAt));
  if (!lines.length) return;
  const ids = new Map(lines.map((l) => [l.id, uuidv7()]));
  await tx.insert(bl).values(lines.map((l) => ({
    id: ids.get(l.id)!, firmId: l.firmId, boqId: toId, projectLinkId: l.projectLinkId, productCardId: l.productCardId,
    productTitle: l.productTitle, quantity: l.quantity, unitPrice: l.unitPrice, currency: l.currency, supplierId: l.supplierId,
    supplierName: l.supplierName, quoteId: l.quoteId, quoteNumber: l.quoteNumber, finishStatus: l.finishStatus, finishNotes: l.finishNotes,
    leadTimeText: l.leadTimeText, whoOrders: l.whoOrders, priceChangedFlag: l.priceChangedFlag, pendingQuoteLineId: l.pendingQuoteLineId,
    sortOrder: l.sortOrder,
  })));
  const notes = await tx.select().from(n).where(inArray(n.boqLineId, lines.map((l) => l.id)));
  if (notes.length) {
    await tx.insert(n).values(notes.map((x) => ({
      firmId: x.firmId, boqLineId: ids.get(x.boqLineId)!, authorUserId: x.authorUserId, body: x.body, createdAt: x.createdAt,
    })));
  }
}

/**
 * What a product brings to its line: the project's quantity and client price, the supplier and quote behind the
 * price in use (the product's own supplier when no quote is in use yet), availability, lead time and who orders.
 */
async function lineValues(tx: Tx, linkId: string) {
  const L = schema.projectLinks, ql = schema.quoteLines, q = schema.quotes, sup = schema.suppliers;
  const [row] = await tx.select({
    link: L, supplierId: sup.id, supplierName: sup.name, quoteId: q.id, quoteNumber: q.quoteNumber,
  }).from(L)
    .leftJoin(ql, eq(ql.id, L.activeQuoteLineId))
    .leftJoin(q, eq(q.id, ql.quoteId))
    .leftJoin(sup, eq(sup.id, sql`coalesce(${q.supplierId}, ${L.snapshotSupplierId})`))
    .where(eq(L.id, linkId)).limit(1);
  if (!row) return null;
  const l = row.link;
  return {
    projectLinkId: l.id, productCardId: l.productCardId, productTitle: l.snapshotTitle, quantity: l.quantity,
    unitPrice: l.snapshotClientPrice ?? "0.00", currency: l.currency, supplierId: row.supplierId, supplierName: row.supplierName,
    quoteId: row.quoteId, quoteNumber: row.quoteNumber, finishStatus: l.finishStatus, finishNotes: l.finishNotes,
    leadTimeText: leadText(l.leadTimeText, l.leadTimeDays), whoOrders: l.whoOrders,
  };
}

export function leadText(text: string | null, days: number | null) {
  if (text) return text;
  if (days == null) return null;
  return days === 0 ? "In stock" : days % 7 === 0 ? `${days / 7} ${days === 7 ? "week" : "weeks"}` : `${days} ${days === 1 ? "day" : "days"}`;
}

async function log(tx: Tx, a: BoqActor, cardId: string, projectId: string, eventType: "boq_added" | "updated" | "substituted", metadata: Record<string, unknown>) {
  await tx.insert(schema.cardActivityLogs).values({
    firmId: a.firmId, productCardId: cardId, projectId, eventType, metadata,
    actorType: a.kind, actorUserId: a.kind === "user" ? a.userId : null, actorLabel: a.label,
  });
}

/**
 * Puts products at the end of the draft (opening one if needed). A product already on the draft keeps its line as it
 * is. Returns the draft's version and the products added; logs boq_added for each unless the caller records it
 * itself (a client's approval says so on its own timeline entry).
 */
export async function addToDraft(tx: Tx, a: BoqActor, projectId: string, linkIds: string[], opts: { log?: boolean; replaced?: string } = {}) {
  const draft = await ensureDraft(tx, a, projectId);
  const bl = schema.boqLines;
  const wanted = [...new Set(linkIds)];
  const have = wanted.length
    ? new Set((await tx.select({ id: bl.projectLinkId }).from(bl).where(and(eq(bl.boqId, draft.id), inArray(bl.projectLinkId, wanted)))).map((x) => x.id))
    : new Set<string>();
  const [{ top }] = await tx.select({ top: max(bl.sortOrder) }).from(bl).where(eq(bl.boqId, draft.id));
  let order = (top ?? -1) + 1;
  const added: Array<{ lineId: string; linkId: string; title: string }> = [];
  for (const linkId of wanted.filter((x) => !have.has(x))) {
    const v = await lineValues(tx, linkId);
    if (!v) continue;
    const [line] = await tx.insert(bl).values({ firmId: a.firmId, boqId: draft.id, sortOrder: order++, ...v }).returning({ id: bl.id });
    added.push({ lineId: line.id, linkId, title: v.productTitle });
    if (opts.log !== false) await log(tx, a, v.productCardId, projectId, "boq_added", { boq: draft.versionNumber, ...(opts.replaced ? { replaced: opts.replaced } : {}) });
  }
  if (added.length) await touchBoq(tx, draft.id);
  return { version: draft.versionNumber, boqId: draft.id, added };
}

/**
 * A client approved a product (spec 3.6.1): it goes onto the draft unless the BOQ the project works from already has
 * it, so approving something already on a final doesn't open a new version. Returns the version it went onto.
 */
export async function approveIntoBoq(tx: Tx, a: BoqActor, projectId: string, linkId: string) {
  const cur = await currentBoq(tx, projectId);
  if (cur) {
    const [on] = await tx.select({ id: schema.boqLines.id }).from(schema.boqLines)
      .where(and(eq(schema.boqLines.boqId, cur.id), eq(schema.boqLines.projectLinkId, linkId))).limit(1);
    if (on) return null;
  }
  const r = await addToDraft(tx, a, projectId, [linkId], { log: false });
  return r.added.length ? r.version : null;
}

/** A client took back an approval: the product leaves the draft. A final BOQ never changes; the team is told either way. */
export async function removeFromDraft(tx: Tx, projectId: string, linkId: string) {
  const draft = await draftOf(tx, projectId);
  if (!draft) return null;
  const gone = await tx.delete(schema.boqLines)
    .where(and(eq(schema.boqLines.boqId, draft.id), eq(schema.boqLines.projectLinkId, linkId))).returning({ id: schema.boqLines.id });
  if (!gone.length) return null;
  await touchBoq(tx, draft.id);
  return draft.versionNumber;
}

/**
 * Called when a confirmed quote becomes the one in use for a product (spec 4.6 step 4, OD-02). When the project's client
 * price now differs from the product's BOQ line, the line gets the exclamation mark and the team is told, so a person
 * opens the line and decides. When the price is the same, the flag goes, and a draft line takes the quote's details.
 */
export async function onQuoteInUse(tx: Tx, a: BoqActor, projectId: string, linkId: string, w: {
  quoteLineId: string; quoteId: string; quoteNumber: string; supplierId: string; supplierName: string;
  finish: "green" | "yellow" | "red" | null; finishNotes: string | null; leadText: string | null;
}) {
  const boq = await currentBoq(tx, projectId);
  if (!boq) return;
  const bl = schema.boqLines;
  const [line] = await tx.select().from(bl).where(and(eq(bl.boqId, boq.id), eq(bl.projectLinkId, linkId))).limit(1);
  if (!line) return;
  const [link] = await tx.select({ price: schema.projectLinks.snapshotClientPrice, currency: schema.projectLinks.currency })
    .from(schema.projectLinks).where(eq(schema.projectLinks.id, linkId)).limit(1);
  const same = link?.price != null && Number(link.price) === Number(line.unitPrice) && link.currency === line.currency;
  if (same) {
    await tx.update(bl).set(boq.status === "draft" ? {
      priceChangedFlag: false, pendingQuoteLineId: null, supplierId: w.supplierId, supplierName: w.supplierName, quoteId: w.quoteId,
      quoteNumber: w.quoteNumber, finishStatus: w.finish, finishNotes: w.finishNotes, leadTimeText: w.leadText,
    } : { priceChangedFlag: false, pendingQuoteLineId: null }).where(eq(bl.id, line.id));
    if (boq.status === "draft") await touchBoq(tx, boq.id);
    return;
  }
  await tx.update(bl).set({ priceChangedFlag: true, pendingQuoteLineId: w.quoteLineId }).where(eq(bl.id, line.id));
  if (boq.status === "draft") await touchBoq(tx, boq.id);
  const now = link?.price != null ? formatMoney(link.price, link.currency) : null;
  await notifyTeam(tx, {
    firmId: a.firmId, projectId, createdBy: a.userId, actorId: a.kind === "user" ? a.userId : undefined, module: "quotes", eventKey: "quote.price_changed", actionUrl: boqUrl(projectId, line.id),
    title: `New price to check for ${line.productTitle} on the final list`,
    body: now
      ? `${w.supplierName}'s quote ${w.quoteNumber} puts the client price at ${now}. The final list shows ${formatMoney(line.unitPrice, line.currency)}.`
      : `${w.supplierName}'s quote ${w.quoteNumber} changed the supplier price. Set the client price on the final list line.`,
  });
}

/** The line's notes, oldest first, with who wrote them. */
export async function notesFor(tx: Tx, lineIds: string[]) {
  if (!lineIds.length) return [];
  const n = schema.boqLineNotes;
  return tx.select({ id: n.id, lineId: n.boqLineId, body: n.body, createdAt: n.createdAt, author: schema.users.fullName })
    .from(n).innerJoin(schema.users, eq(schema.users.id, n.authorUserId))
    .where(inArray(n.boqLineId, lineIds)).orderBy(asc(n.createdAt), asc(n.id));
}

/** Strict per-currency subtotals (OD-05): never one total across currencies. */
export function subtotals(lines: Array<{ lineTotal: string | null; currency: string; unitPrice: string }>) {
  const by = new Map<string, { cents: number; lines: number; unpriced: number }>();
  for (const l of lines) {
    const t = by.get(l.currency) ?? { cents: 0, lines: 0, unpriced: 0 };
    t.cents += Math.round(Number(l.lineTotal ?? 0) * 100);
    t.lines += 1;
    if (Number(l.unitPrice) === 0) t.unpriced += 1;
    by.set(l.currency, t);
  }
  return [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, t]) => ({ currency, total: (t.cents / 100).toFixed(2), lines: t.lines, unpriced: t.unpriced }));
}

export type PromoteOutcome = "promoted" | "missing" | "not_draft" | "project_locked" | "empty" | "stale";

/**
 * Spec 4.8.3: the draft becomes the final, the previous final is replaced, and the project's open presentation links
 * close, because the selection is now settled (OD-04). `seen` is the draft's last change as the person saw it, so a
 * client approval landing while they read the summary isn't promoted without them seeing it.
 */
export async function promoteDraft(tx: Tx, a: BoqActor, projectId: string, boqId: string, seen: string) {
  const b = schema.boqs;
  const [draft] = await tx.select().from(b).where(and(eq(b.id, boqId), eq(b.projectId, projectId))).for("update").limit(1);
  if (!draft) return { outcome: "missing" as PromoteOutcome };
  if (draft.status !== "draft") return { outcome: "not_draft" as PromoteOutcome };
  const [p] = await tx.select({ status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
  if (p?.status !== "active") return { outcome: "project_locked" as PromoteOutcome };
  if (draft.updatedAt.toISOString() !== seen) return { outcome: "stale" as PromoteOutcome };
  const lines = await tx.select({ lineTotal: schema.boqLines.lineTotal, currency: schema.boqLines.currency, unitPrice: schema.boqLines.unitPrice })
    .from(schema.boqLines).where(eq(schema.boqLines.boqId, boqId));
  if (!lines.length) return { outcome: "empty" as PromoteOutcome };

  const now = new Date();
  await tx.update(b).set({ status: "superseded" }).where(and(eq(b.projectId, projectId), eq(b.status, "final")));
  await tx.update(b).set({ status: "final", promotedBy: a.userId, promotedAt: now }).where(eq(b.id, boqId));
  const closed = await tx.update(schema.presentations).set({ isLockedBySubmission: true })
    .where(and(eq(schema.presentations.projectId, projectId), eq(schema.presentations.isLockedBySubmission, false), isNull(schema.presentations.submittedAt)))
    .returning({ id: schema.presentations.id });
  const sums = subtotals(lines).map((t) => formatMoney(t.total, t.currency)).join(", ");
  await notifyTeam(tx, {
    firmId: a.firmId, projectId, createdBy: a.userId, actorId: a.kind === "user" ? a.userId : undefined, module: "boq", eventKey: "boq.promoted_final", actionUrl: boqUrl(projectId),
    title: `Final list version ${draft.versionNumber} is final`,
    body: `${a.label} promoted it with ${lines.length} ${lines.length === 1 ? "line" : "lines"}${sums ? `: ${sums}` : ""}.`,
  });
  await tx.update(schema.projects).set({ updatedAt: now }).where(eq(schema.projects.id, projectId));
  return { outcome: "promoted" as PromoteOutcome, version: draft.versionNumber, closedLinks: closed.length };
}

/** The project's products that can go onto the BOQ and aren't on the given one, approved ones first. */
export async function candidates(tx: Tx, projectId: string, boqId: string | null) {
  const L = schema.projectLinks;
  const on = boqId
    ? new Set((await tx.select({ id: schema.boqLines.projectLinkId }).from(schema.boqLines).where(eq(schema.boqLines.boqId, boqId))).map((x) => x.id))
    : new Set<string>();
  const links = await tx.select({
    id: L.id, title: L.snapshotTitle, sku: L.snapshotSkuCode, brand: L.snapshotBrand, image: L.snapshotImageBlobUrl, status: L.linkStatus,
    quantity: L.quantity, price: L.snapshotClientPrice, currency: L.currency,
  }).from(L).where(and(eq(L.projectId, projectId), inArray(L.linkStatus, [...BOQ_ADDABLE]))).orderBy(asc(L.snapshotTitle), asc(L.id));
  const left = links.filter((x) => !on.has(x.id));
  const areas = left.length ? await tx.select({ linkId: schema.projectLinkZones.projectLinkId, name: schema.zones.name })
    .from(schema.projectLinkZones).innerJoin(schema.zones, eq(schema.zones.id, schema.projectLinkZones.zoneId))
    .where(inArray(schema.projectLinkZones.projectLinkId, left.map((x) => x.id))).orderBy(asc(schema.zones.sortOrder), asc(schema.zones.name)) : [];
  return left
    .map((x) => ({ ...x, areas: areas.filter((a) => a.linkId === x.id).map((a) => a.name) }))
    .sort((a, b) => Number(b.status === "approved") - Number(a.status === "approved"));
}
