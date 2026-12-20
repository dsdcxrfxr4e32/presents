"use server";
import { redirect } from "next/navigation";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { BOQ_ADDABLE, addToDraft, draftOf, ensureDraft, leadText, promoteDraft, touchBoq, type BoqActor } from "@/lib/boq";
import { parseMoney } from "@/lib/money";
import { readQuantity } from "@/lib/quotes";
import { requireSession } from "@/lib/session";

/**
 * Changes to a project's BOQ (spec 4.8, permissions 5.2). Everything edits the draft only: a final is read-only,
 * and "Make changes" opens the next version as a copy of it. An archived project's BOQ can't change at all.
 */

const UUID = z.string().uuid();
type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];
type Session = Awaited<ReturnType<typeof requireSession>>;

const actor = (s: Session): BoqActor => ({ firmId: s.firm.id, userId: s.user.id, label: s.user.fullName, kind: "user" });

/** Back to the BOQ with what happened, opened at the line the change was about (a `line` in the result wins). */
type Out = Record<string, string | number | undefined>;

function back(projectId: string, params: Out, lineId?: string): never {
  const { line, ...rest } = params;
  const open = typeof line === "string" ? line : lineId;
  const q = new URLSearchParams(Object.entries(rest).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
  if (open) q.set("line", open);
  redirect(`/app/projects/${projectId}/boq?${q}${open ? `#line-${open}` : ""}`);
}

class Refused extends Error {
  constructor(readonly code: string) { super(code); }
}

async function projectOf(tx: Tx, projectId: string) {
  const [p] = await tx.select({ id: schema.projects.id, status: schema.projects.status, code: schema.projects.projectCode })
    .from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
  if (!p) throw new Refused("missing");
  if (p.status === "completed") throw new Refused("archived");
  return p;
}

/** The line, which must be on this project's draft. */
async function draftLine(tx: Tx, projectId: string, lineId: string) {
  await projectOf(tx, projectId);
  const draft = await draftOf(tx, projectId);
  if (!draft) throw new Refused("not_draft");
  const [line] = await tx.select().from(schema.boqLines)
    .where(and(eq(schema.boqLines.id, lineId), eq(schema.boqLines.boqId, draft.id))).for("update").limit(1);
  if (!line) throw new Refused("line_missing");
  return { draft, line };
}

async function logBoq(tx: Tx, s: Session, cardId: string, projectId: string, eventType: "boq_added" | "updated" | "substituted", metadata: Record<string, unknown>) {
  await tx.insert(schema.cardActivityLogs).values({
    firmId: s.firm.id, productCardId: cardId, projectId, eventType, metadata,
    actorType: "user", actorUserId: s.user.id, actorLabel: s.user.fullName,
  });
}

/** Runs a change and sends the person back to the BOQ with what happened; refusals come back as an error code. */
async function run(projectId: string, lineId: string | undefined, work: (s: Session, tx: Tx) => Promise<Out>, need: (p: Awaited<ReturnType<typeof getPermissions>>["boq"]) => boolean) {
  if (!UUID.safeParse(projectId).success || (lineId !== undefined && !UUID.safeParse(lineId).success)) redirect("/app");
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!need(perms.boq)) back(projectId, { error: "permission" }, lineId);
  let result: Out;
  try {
    result = await withTenantContext(s.firm.id, (tx) => work(s, tx));
  } catch (e) {
    if (e instanceof Refused) back(projectId, { error: e.code }, e.code === "line_missing" ? undefined : lineId);
    throw e;
  }
  back(projectId, result, lineId);
}

/** Products added by hand (spec 4.8.1), each at the end of the draft; one already on it stays as it is. */
export async function addProducts(projectId: string, form: FormData) {
  const ids = form.getAll("link").map(String).filter((x) => UUID.safeParse(x).success);
  await run(projectId, undefined, async (s, tx) => {
    await projectOf(tx, projectId);
    if (!ids.length) return { error: "none_chosen" };
    const L = schema.projectLinks;
    const ok = await tx.select({ id: L.id }).from(L)
      .where(and(eq(L.projectId, projectId), inArray(L.id, ids), inArray(L.linkStatus, [...BOQ_ADDABLE])));
    if (!ok.length) return { error: "none_chosen" };
    const r = await addToDraft(tx, actor(s), projectId, ok.map((x) => x.id));
    return { ok: "added", n: r.added.length };
  }, (p) => p.canCreate);
}

/** Opens the next version from the final, so it can change (spec 4.8.3). */
export async function startDraft(projectId: string) {
  await run(projectId, undefined, async (s, tx) => {
    await projectOf(tx, projectId);
    const d = await ensureDraft(tx, actor(s), projectId);
    return { ok: "draft", v: d.versionNumber };
  }, (p) => p.canEdit || p.canCreate);
}

const ISO = new Set(typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("currency") : ["EUR", "USD", "GBP"]);

/**
 * Quantity, client price, currency and who orders. Quantity and who orders also go onto the project's product, so the
 * project and its BOQ agree (OD-01); a price typed here answers a price-change mark.
 */
export async function saveLine(projectId: string, lineId: string, form: FormData) {
  await run(projectId, lineId, async (s, tx) => {
    const { draft, line } = await draftLine(tx, projectId, lineId);
    const quantity = readQuantity(String(form.get("quantity") ?? ""), line.quantity);
    if (!quantity) return { error: "quantity" };
    let price: string | null;
    try { price = parseMoney(String(form.get("unitPrice") ?? "")); } catch { return { error: "price" }; }
    if (price == null) return { error: "price" };
    const currency = String(form.get("currency") ?? "").trim().toUpperCase();
    if (!ISO.has(currency)) return { error: "currency" };
    const who = String(form.get("whoOrders") ?? line.whoOrders);
    if (who !== "firm" && who !== "client") return { error: "who" };

    const changed = [
      Number(quantity) !== Number(line.quantity) && "quantity",
      (Number(price) !== Number(line.unitPrice) || currency !== line.currency) && "price",
      who !== line.whoOrders && "whoOrders",
    ].filter(Boolean) as string[];
    if (!changed.length) return { ok: "unchanged" };
    const priced = changed.includes("price");
    await tx.update(schema.boqLines).set({
      quantity, unitPrice: price, currency, whoOrders: who,
      ...(priced ? { priceChangedFlag: false, pendingQuoteLineId: null } : {}),
    }).where(eq(schema.boqLines.id, line.id));
    await tx.update(schema.projectLinks).set({ quantity, whoOrders: who, updatedAt: new Date() }).where(eq(schema.projectLinks.id, line.projectLinkId));
    await touchBoq(tx, draft.id);
    await logBoq(tx, s, line.productCardId, projectId, "updated", { boq: draft.versionNumber, boqFields: changed });
    return { ok: "saved" };
  }, (p) => p.canEdit);
}

/** OD-02: the person takes the newer quote's price, with its supplier, quote number, availability and lead time. */
export async function usePendingPrice(projectId: string, lineId: string) {
  await run(projectId, lineId, async (s, tx) => {
    const { draft, line } = await draftLine(tx, projectId, lineId);
    if (!line.priceChangedFlag || !line.pendingQuoteLineId) return { ok: "unchanged" };
    const ql = schema.quoteLines, q = schema.quotes;
    const [pending] = await tx.select({
      quoteId: q.id, number: q.quoteNumber, supplierId: q.supplierId, supplier: schema.suppliers.name,
      finish: ql.finishStatus, finishNotes: ql.finishNotes, leadText: ql.leadTimeText, leadDays: ql.leadTimeDays,
    }).from(ql).innerJoin(q, eq(q.id, ql.quoteId)).innerJoin(schema.suppliers, eq(schema.suppliers.id, q.supplierId))
      .where(eq(ql.id, line.pendingQuoteLineId)).limit(1);
    const [link] = await tx.select({ price: schema.projectLinks.snapshotClientPrice, currency: schema.projectLinks.currency })
      .from(schema.projectLinks).where(eq(schema.projectLinks.id, line.projectLinkId)).limit(1);
    if (!pending || link?.price == null) return { error: "no_new_price" };
    await tx.update(schema.boqLines).set({
      unitPrice: link.price, currency: link.currency, supplierId: pending.supplierId, supplierName: pending.supplier,
      quoteId: pending.quoteId, quoteNumber: pending.number, finishStatus: pending.finish, finishNotes: pending.finishNotes,
      leadTimeText: leadText(pending.leadText, pending.leadDays), priceChangedFlag: false, pendingQuoteLineId: null,
    }).where(eq(schema.boqLines.id, line.id));
    await touchBoq(tx, draft.id);
    await logBoq(tx, s, line.productCardId, projectId, "updated", { boq: draft.versionNumber, boqFields: ["price"], quote: pending.number });
    return { ok: "price_used" };
  }, (p) => p.canEdit);
}

/** OD-02: the person keeps the line's price; the mark goes. */
export async function keepPrice(projectId: string, lineId: string) {
  await run(projectId, lineId, async (_s, tx) => {
    const { draft, line } = await draftLine(tx, projectId, lineId);
    if (!line.priceChangedFlag) return { ok: "unchanged" };
    await tx.update(schema.boqLines).set({ priceChangedFlag: false, pendingQuoteLineId: null }).where(eq(schema.boqLines.id, line.id));
    await touchBoq(tx, draft.id);
    return { ok: "price_kept" };
  }, (p) => p.canEdit);
}

/** A line comes off the draft; the product stays in the project. */
export async function removeLine(projectId: string, lineId: string) {
  await run(projectId, undefined, async (s, tx) => {
    const { draft, line } = await draftLine(tx, projectId, lineId);
    await tx.delete(schema.boqLines).where(eq(schema.boqLines.id, line.id));
    await touchBoq(tx, draft.id);
    await logBoq(tx, s, line.productCardId, projectId, "updated", { removedFromBoq: draft.versionNumber });
    return { ok: "removed" };
  }, (p) => p.canDelete);
}

/** A note on the line, kept with its author and time (spec 4.8.1). */
export async function addLineNote(projectId: string, lineId: string, form: FormData) {
  const body = String(form.get("body") ?? "").trim();
  await run(projectId, lineId, async (s, tx) => {
    const { draft, line } = await draftLine(tx, projectId, lineId);
    if (!body) return { error: "note_empty" };
    if (body.length > 2000) return { error: "note_long" };
    await tx.insert(schema.boqLineNotes).values({ firmId: s.firm.id, boqLineId: line.id, authorUserId: s.user.id, body });
    await touchBoq(tx, draft.id);
    return { ok: "noted" };
  }, (p) => p.canCreate);
}

/**
 * Spec 3.6.3: the line's product is replaced by another of the project's products. The old product leaves the BOQ and
 * moves to the project archive as replaced; the new one takes its place, quantity, who orders and notes.
 */
export async function replaceLine(projectId: string, lineId: string, form: FormData) {
  const withId = String(form.get("with") ?? "");
  if (!UUID.safeParse(withId).success) back(projectId, { error: "none_chosen" }, lineId);
  await run(projectId, lineId, async (s, tx) => {
    const { draft, line } = await draftLine(tx, projectId, lineId);
    const L = schema.projectLinks;
    const [next] = await tx.select({ id: L.id, title: L.snapshotTitle }).from(L)
      .where(and(eq(L.id, withId), eq(L.projectId, projectId), inArray(L.linkStatus, [...BOQ_ADDABLE]))).for("update").limit(1);
    if (!next || next.id === line.projectLinkId) return { error: "none_chosen" };
    const [onIt] = await tx.select({ id: schema.boqLines.id }).from(schema.boqLines)
      .where(and(eq(schema.boqLines.boqId, draft.id), eq(schema.boqLines.projectLinkId, next.id))).limit(1);
    if (onIt) return { error: "already_on" };

    const r = await addToDraft(tx, actor(s), projectId, [next.id], { replaced: line.productTitle });
    const added = r.added[0];
    if (!added) return { error: "none_chosen" };
    await tx.update(schema.boqLines).set({ quantity: line.quantity, whoOrders: line.whoOrders, sortOrder: line.sortOrder })
      .where(eq(schema.boqLines.id, added.lineId));
    await tx.update(L).set({ quantity: line.quantity, whoOrders: line.whoOrders, updatedAt: new Date() }).where(eq(L.id, next.id));
    await tx.update(schema.boqLineNotes).set({ boqLineId: added.lineId }).where(eq(schema.boqLineNotes.boqLineId, line.id));
    await tx.delete(schema.boqLines).where(eq(schema.boqLines.id, line.id));
    await tx.update(L).set({ linkStatus: "substituted", substitutedByLinkId: next.id, updatedAt: new Date() }).where(eq(L.id, line.projectLinkId));
    await logBoq(tx, s, line.productCardId, projectId, "substituted", { by: next.title, boq: draft.versionNumber });
    return { ok: "replaced", line: added.lineId };
  }, (p) => p.canEdit);
}

/** Spec 4.8.3: the draft becomes final; `seen` is the draft's last change as the person saw it. */
export async function promote(projectId: string, form: FormData) {
  const boqId = String(form.get("boqId") ?? ""), seen = String(form.get("seen") ?? "");
  if (!UUID.safeParse(boqId).success) back(projectId, { error: "missing" });
  await run(projectId, undefined, async (s, tx) => {
    const r = await promoteDraft(tx, actor(s), projectId, boqId, seen);
    if (r.outcome !== "promoted") return { error: r.outcome };
    return { ok: "promoted", v: r.version ?? 0, closed: r.closedLinks ?? 0 };
  }, (p) => p.canApprove);
}
