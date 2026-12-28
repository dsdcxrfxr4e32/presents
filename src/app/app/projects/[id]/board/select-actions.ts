"use server";
import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { getPermissions, type Permissions } from "@/lib/access";
import { logCard } from "@/lib/cards";
import { approveIntoBoq, currentBoq, removeFromDraft, touchBoq } from "@/lib/boq";
import { standingOf } from "@/lib/item-standing";
import { ANSWER_KIND, type Standing } from "@/lib/item-steps";
import { clientPrice, parseMoney } from "@/lib/money";
import { acceptQuoteLine, confirmQuote, rejectQuoteLines } from "@/lib/quotes";
import { freezePresentation } from "@/lib/presentation-create";
import { presentationUrl } from "@/lib/presentations";
import { LIVE_LINK, setAsideLink } from "@/lib/project-archive";
import { TrackingRefused, updateTracking, utcToday } from "@/lib/tracking";

/**
 * Everything the studio does to a selection of products on the board (founder, 22 Dec 2026): each action runs on
 * the chosen products only, each product moves by itself, and a product that isn't ready is named and left as it
 * is while the others go ahead. What the client or a supplier said stays a flag; only these actions change status.
 */

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];
type Session = Awaited<ReturnType<typeof requireSession>>;
type Link = typeof schema.projectLinks.$inferSelect;

export type SelectResult =
  | { ok: true; standing: Record<string, Standing>; done: number; note?: string; gone?: string[]; supplierFor?: { name: string; linkIds: string[] } }
  | { ok: false; error: string }
  /** The action needs a yes from the person first, such as ordering something the client has not approved. */
  | { ok: false; ask: string };

const ID = z.string().uuid();
const Base = z.object({ projectId: ID, linkIds: z.array(ID).min(1).max(500) });

const MSG = {
  invalid: "That couldn't be read. Reload the board and try again.",
  failed: "That couldn't be saved. Try again.",
  completed: "This project is completed, so it's read-only.",
  none: "Those products are no longer on this project. Reload the board.",
} as const;

class Refused extends Error {}

const names = (titles: string[]) => (titles.length <= 3 ? titles.join(", ") : `${titles.slice(0, 3).join(", ")} and ${titles.length - 3} more`);
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** The shared start of every action: who is asking, may they, and which of the chosen products are still in play. */
async function act(
  input: z.input<typeof Base>, need: (p: Permissions) => boolean, denied: string,
  work: (tx: Tx, s: Session, links: Link[], project: { status: string }) => Promise<{ done: number; note?: string; gone?: string[]; supplierFor?: { name: string; linkIds: string[] } }>,
): Promise<SelectResult> {
  const d = Base.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!need(perms)) return { ok: false, error: denied };
  const { projectId } = d.data;
  const linkIds = [...new Set(d.data.linkIds)];
  try {
    return await withTenantContext(s.firm.id, async (tx): Promise<SelectResult> => {
      const [p] = await tx.select({ status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
      if (!p) throw new Refused(MSG.none);
      if (p.status === "completed") throw new Refused(MSG.completed);
      const L = schema.projectLinks;
      // Locked in a stable order, so two people acting on the same products can't deadlock.
      const links = await tx.select().from(L)
        .where(and(eq(L.projectId, projectId), inArray(L.id, linkIds), inArray(L.linkStatus, [...LIVE_LINK]))).orderBy(asc(L.id)).for("update");
      if (!links.length) throw new Refused(MSG.none);
      const r = await work(tx, s, links, p);
      await tx.update(schema.projects).set({ updatedAt: new Date() }).where(eq(schema.projects.id, projectId));
      const left = links.map((l) => l.id).filter((id) => !r.gone?.includes(id));
      const standing = await standingOf(tx, projectId, left, { seeCost: perms.quotes.canView });
      return { ok: true, standing: Object.fromEntries(standing), ...r };
    });
  } catch (e) {
    if (e instanceof Refused) return { ok: false, error: e.message };
    if (e instanceof Ask) return { ok: false, ask: e.message };
    console.error("board: selection action failed", e);
    return { ok: false, error: MSG.failed };
  }
}
class Ask extends Error {}

/** A new client price reaches the product's line on a draft final list. A final list never changes: the count of lines left alone comes back. */
async function priceOntoBoq(tx: Tx, boq: Awaited<ReturnType<typeof currentBoq>>, l: Link, price: string): Promise<number> {
  if (!boq) return 0;
  const bl = schema.boqLines;
  if (boq.status === "draft") {
    const moved = await tx.update(bl).set({ unitPrice: price, currency: l.currency, priceChangedFlag: false, pendingQuoteLineId: null, updatedAt: new Date() })
      .where(and(eq(bl.boqId, boq.id), eq(bl.projectLinkId, l.id))).returning({ id: bl.id });
    if (moved.length) await touchBoq(tx, boq.id);
    return 0;
  }
  const [{ n }] = await tx.select({ n: count() }).from(bl).where(and(eq(bl.boqId, boq.id), eq(bl.projectLinkId, l.id)));
  return n;
}

/* ---------- the client's price ---------- */

const PriceInput = Base.extend({
  how: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("markup"), pct: z.number().min(0).max(1000) }),
    z.object({ kind: z.literal("retail") }),
    z.object({ kind: z.literal("typed"), price: z.string().max(40) }),
  ]),
});

/**
 * Sets the client's price for this project, product by product: the supplier's price plus a percentage, the retail
 * price, or a typed amount. The library's own price doesn't change. A product on the draft final list takes the new
 * price there too; a final list never changes.
 */
export async function setPrices(input: z.input<typeof PriceInput>): Promise<SelectResult> {
  const d = PriceInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const how = d.data.how;
  let typed: string | null = null;
  if (how.kind === "typed") {
    try { typed = parseMoney(how.price); } catch { typed = null; }
    if (!typed) return { ok: false, error: "Type the price as a number, such as 1.250,00." };
  }
  return act(d.data, (p) => p.capture.canEdit, "You don't have permission to set prices. Ask your studio admin.", async (tx, s, links) => {
    const boq = await currentBoq(tx, d.data.projectId);
    const waiting: string[] = [];
    let done = 0, onFinal = 0;
    for (const l of links) {
      const formula = how.kind === "markup" ? "trade_plus_pct" as const : how.kind === "retail" ? "public_minus_pct" as const : "custom" as const;
      const value = how.kind === "markup" ? String(how.pct) : how.kind === "retail" ? "0" : null;
      const price = clientPrice(formula, value, l.snapshotTradePrice, l.snapshotPublicPrice, typed);
      if (price == null) { waiting.push(l.snapshotTitle); continue; }
      await tx.update(schema.projectLinks).set({
        pricingFormulaType: formula, pricingFormulaValue: value, isCustomPrice: formula === "custom", snapshotClientPrice: price, updatedAt: new Date(),
      }).where(eq(schema.projectLinks.id, l.id));
      if (price !== l.snapshotClientPrice) {
        await logCard(tx, s, l.productCardId, "updated", d.data.projectId, { clientPrice: price, was: l.snapshotClientPrice, currency: l.currency, how: how.kind, ...(how.kind === "markup" ? { pct: how.pct } : {}) });
        onFinal += await priceOntoBoq(tx, boq, l, price);
      }
      done++;
    }
    const notes: string[] = [];
    if (waiting.length) notes.push(`${names(waiting)} ${waiting.length === 1 ? "has" : "have"} no ${how.kind === "retail" ? "retail price" : "supplier price"} yet, so ${waiting.length === 1 ? "it was" : "they were"} left as ${waiting.length === 1 ? "it is" : "they are"}.`);
    if (onFinal) notes.push(`${many(onFinal, "product")} on the final list ${onFinal === 1 ? "keeps its" : "keep their"} price there until you open a new version.`);
    return { done, note: notes.join(" ") || undefined };
  });
}

/* ---------- what the client said ---------- */

const AnswerInput = Base.extend({ answer: z.enum(["yes", "price", "cheaper", "no", "clear", "asked", "never"]) });

/**
 * The studio records what the client said about products, in a meeting or on the phone. It is a flag on each
 * product, beside any answer the client gave on a link; nothing else moves.
 */
export async function recordAnswer(input: z.input<typeof AnswerInput>): Promise<SelectResult> {
  const d = AnswerInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { answer, projectId } = d.data;
  return act(d.data, (p) => p.presentations.canEdit, "You don't have permission to record the client's answers. Ask your studio admin.", async (tx, s, links) => {
    const F = schema.itemFlags;
    for (const l of links) {
      // By hand (founder, 24 Dec 2026): "asked" reads "Waiting for approval" until an answer comes; "never" takes back what the studio noted.
      if (answer === "asked" || answer === "never") {
        if (answer === "never") await tx.delete(F).where(and(eq(F.projectLinkId, l.id), eq(F.via, "studio")));
        await tx.update(schema.projectLinks).set({ clientAskedAt: answer === "asked" ? new Date() : null }).where(eq(schema.projectLinks.id, l.id));
        await logCard(tx, s, l.productCardId, "updated", projectId, { clientAnswer: answer === "asked" ? "asked" : "cleared" });
        continue;
      }
      if (answer === "clear") {
        const gone = await tx.delete(F).where(and(eq(F.projectLinkId, l.id), eq(F.via, "studio"))).returning({ id: F.id });
        if (gone.length) await logCard(tx, s, l.productCardId, "updated", projectId, { clientAnswer: "cleared" });
        continue;
      }
      await tx.insert(F).values({
        firmId: s.firm.id, projectId, projectLinkId: l.id, kind: ANSWER_KIND[answer], via: "studio",
        actorUserId: s.user.id, actorLabel: s.user.fullName,
      });
      await logCard(tx, s, l.productCardId, "updated", projectId, { clientAnswer: answer });
    }
    const out = answer === "yes" || answer === "clear" || answer === "never" ? 0 : await takeOutOfReady(tx, s, projectId, links.map((l) => l.id));
    return { done: links.length, note: outOfReady(out) };
  });
}

/**
 * A product the client is asked about again, or no longer wants as it is, comes out of "Ready to order" (founder,
 * 24 Dec 2026), so nobody orders it by mistake. One already ordered stays as it is.
 */
async function takeOutOfReady(tx: Tx, s: Session, projectId: string, linkIds: string[]): Promise<number> {
  const L = schema.projectLinks;
  const links = await tx.select().from(L).where(and(eq(L.projectId, projectId), inArray(L.id, linkIds), eq(L.linkStatus, "approved"), eq(L.trackingStatus, "not_ordered"))).orderBy(asc(L.id)).for("update");
  for (const l of links) {
    const [{ n }] = await tx.select({ n: count() }).from(schema.projectLinkZones).where(eq(schema.projectLinkZones.projectLinkId, l.id));
    await tx.update(L).set({ linkStatus: n > 0 ? "active" : "dump", updatedAt: new Date() }).where(eq(L.id, l.id));
    const v = await removeFromDraft(tx, projectId, l.id);
    await logCard(tx, s, l.productCardId, "updated", projectId, { approvalTakenBack: true, ...(v ? { boqRemoved: v } : {}) });
  }
  return links.length;
}
const outOfReady = (n: number) => (n ? `${many(n, "product")} taken out of "Ready to order" until the client says yes.` : undefined);

/* ---------- approving ---------- */

const ApproveInput = Base.extend({ approved: z.boolean() });

/**
 * The studio's own decision that a product is in: it becomes approved and goes onto the draft final list. Taking
 * the approval back takes it off the draft again. An order under way keeps its approval.
 */
export async function approve(input: z.input<typeof ApproveInput>): Promise<SelectResult> {
  const d = ApproveInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { projectId, approved } = d.data;
  return act(d.data, (p) => (approved ? p.boq.canCreate : p.boq.canEdit), "You don't have permission to mark products ready to order. Ask your studio admin.", async (tx, s, links) => {
    const actor = { firmId: s.firm.id, userId: s.user.id, label: s.user.fullName, kind: "user" as const };
    const ordered: string[] = [];
    let done = 0;
    for (const l of links) {
      if (approved) {
        if (l.linkStatus === "approved") continue;
        await tx.update(schema.projectLinks).set({ linkStatus: "approved", updatedAt: new Date() }).where(eq(schema.projectLinks.id, l.id));
        const v = await approveIntoBoq(tx, actor, projectId, l.id);
        await logCard(tx, s, l.productCardId, "approved", projectId, { byStudio: true, ...(v ? { boq: v } : {}) });
        done++;
      } else {
        if (l.linkStatus !== "approved") continue;
        if (l.trackingStatus !== "not_ordered") { ordered.push(l.snapshotTitle); continue; }
        const [{ n }] = await tx.select({ n: count() }).from(schema.projectLinkZones).where(eq(schema.projectLinkZones.projectLinkId, l.id));
        await tx.update(schema.projectLinks).set({ linkStatus: n > 0 ? "active" : "dump", updatedAt: new Date() }).where(eq(schema.projectLinks.id, l.id));
        const v = await removeFromDraft(tx, projectId, l.id);
        await logCard(tx, s, l.productCardId, "updated", projectId, { approvalTakenBack: true, ...(v ? { boqRemoved: v } : {}) });
        done++;
      }
    }
    return { done, note: ordered.length ? `${names(ordered)} ${ordered.length === 1 ? "is" : "are"} already ordered, so ${ordered.length === 1 ? "it stays" : "they stay"}. Set the order status back to "Not ordered" first.` : undefined };
  });
}

/* ---------- ordering ---------- */

/** Founder, 28 Dec 2026 ("Refuse until there is a price"): nothing is ordered while the studio does not know what it pays for it. */
function noPrice(links: Array<{ snapshotTitle: string; snapshotTradePrice: string | null }>) {
  const bare = links.filter((l) => l.snapshotTradePrice == null);
  if (bare.length) throw new Refused(`${names(bare.map((l) => l.snapshotTitle))} ${bare.length === 1 ? "has" : "have"} no supplier price yet. Type it in the Supplier price column, then order.`);
}

const OrderInput = Base.extend({ confirmed: z.boolean(), today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/**
 * Marks products as ordered today. Products that are not approved are named first, and are ordered only when the
 * person says so (`confirmed`). Dates, shipping and delivery are then kept on Tracking.
 */
export async function startOrders(input: z.input<typeof OrderInput>): Promise<SelectResult> {
  const d = OrderInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { projectId, confirmed } = d.data;
  return act(d.data, (p) => p.tracking.canEdit, "You don't have permission to start orders. Ask your studio admin.", async (tx, s, links, project) => {
    if (project.status !== "active") return { done: 0 };
    const fresh = links.filter((l) => l.trackingStatus === "not_ordered");
    if (!fresh.length) return { done: 0, note: links.length === 1 ? "It is already ordered." : "They are already ordered." };
    noPrice(fresh);
    const open = fresh.filter((l) => l.linkStatus !== "approved");
    if (open.length && !confirmed) {
      throw new Ask(`${names(open.map((l) => l.snapshotTitle))} ${open.length === 1 ? "is" : "are"} not marked ready to order yet. Order ${open.length === 1 ? "it" : "them"} anyway?`);
    }
    const day = d.data.today ?? utcToday();
    for (const l of fresh) {
      try {
        await updateTracking(tx, { firmId: s.firm.id, userId: s.user.id, label: s.user.fullName }, projectId, l.id, {
          status: "ordered", orderDate: l.orderDate ?? day, shipDate: l.shipDate, deliveryDate: l.deliveryDate, note: l.linkStatus === "approved" ? null : "Ordered before it was approved.",
        }, { anyProduct: true });
      } catch (e) {
        if (e instanceof TrackingRefused) throw new Refused(`${l.snapshotTitle} couldn't be marked as ordered. Check its dates.`);
        throw e;
      }
    }
    return { done: fresh.length };
  });
}

const OrderStatusInput = Base.extend({ status: z.enum(["not_ordered", "ordered", "in_production", "in_transit", "delivered", "issue"]), today: OrderInput.shape.today });

/** The order's status set by hand in the list. The day of the order is filled in when it is marked as ordered and cleared when that is taken back. */
export async function setOrderStatus(input: z.input<typeof OrderStatusInput>): Promise<SelectResult> {
  const d = OrderStatusInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { projectId, status } = d.data;
  return act(d.data, (p) => p.tracking.canEdit, "You don't have permission to change orders. Ask your studio admin.", async (tx, s, links, project) => {
    if (project.status !== "active") return { done: 0 };
    if (status !== "not_ordered") noPrice(links.filter((l) => l.trackingStatus === "not_ordered"));
    let done = 0;
    for (const l of links) {
      if (l.trackingStatus === status) continue;
      const none = status === "not_ordered";
      try {
        await updateTracking(tx, { firmId: s.firm.id, userId: s.user.id, label: s.user.fullName }, projectId, l.id, {
          status, orderDate: none ? null : status === "ordered" ? l.orderDate ?? d.data.today ?? utcToday() : l.orderDate, shipDate: none ? null : l.shipDate, deliveryDate: none ? null : l.deliveryDate, note: null,
        }, { anyProduct: true });
      } catch (e) {
        if (e instanceof TrackingRefused) throw new Refused("That status couldn't be saved. Check the order's dates.");
        throw e;
      }
      done++;
    }
    return { done };
  });
}

/* ---------- the supplier, for many at once ---------- */

/**
 * Founder, 28 Dec 2026 ("'Set the supplier' under More"): the chosen products get one supplier in one step, as when
 * it is typed on a line. A new name is added to the studio's suppliers. Ordered products keep theirs and are named.
 */
export async function setSupplierMany(input: z.input<typeof Base> & { name: string }): Promise<SelectResult> {
  const name = String(input.name ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (!name) return { ok: false, error: "Type the supplier's name." };
  return act(input, (p) => p.capture.canEdit, "You don't have permission to change this. Ask your studio admin.", async (tx, s, links) => {
    const S = schema.suppliers, L = schema.projectLinks, C = schema.productCards;
    let [supplier] = await tx.select({ id: S.id, name: S.name }).from(S).where(and(isNull(S.deletedAt), sql`lower(${S.name}) = lower(${name})`)).limit(1);
    let note: string | undefined;
    if (!supplier) {
      [supplier] = await tx.insert(S).values({ firmId: s.firm.id, name, createdBy: s.user.id }).returning({ id: S.id, name: S.name });
      note = `${supplier.name} is new, so it was added to your suppliers.`;
    }
    const kept = links.filter((l) => l.trackingStatus !== "not_ordered" && l.snapshotSupplierId !== supplier.id);
    const mine = links.filter((l) => l.trackingStatus === "not_ordered" && l.snapshotSupplierId !== supplier.id);
    const now = new Date();
    for (const l of mine) {
      await tx.update(L).set({ snapshotSupplierId: supplier.id, updatedAt: now }).where(eq(L.id, l.id));
      // The product in the library follows where it said the same as the line, as when the supplier is typed on one line.
      await tx.update(C).set({ supplierId: supplier.id, updatedAt: now }).where(and(eq(C.id, l.productCardId), l.snapshotSupplierId ? eq(C.supplierId, l.snapshotSupplierId) : isNull(C.supplierId)));
      await logCard(tx, s, l.productCardId, "updated", l.projectId, { row: "supplier", to: supplier.name });
    }
    if (kept.length) note = [note, `${names(kept.map((l) => l.snapshotTitle))} ${kept.length === 1 ? "is" : "are"} already ordered, so ${kept.length === 1 ? "it keeps its" : "they keep their"} supplier.`].filter(Boolean).join(" ");
    return { done: mine.length, note, supplierFor: { name: supplier.name, linkIds: mine.map((l) => l.id) } };
  });
}

/* ---------- setting aside ---------- */

/** Takes the chosen products off the board and into the project archive. Approved ones stay and are named. */
export async function setAsideMany(input: z.input<typeof Base>): Promise<SelectResult> {
  return act(input, (p) => p.capture.canEdit, "You don't have permission to set products aside. Ask your studio admin.", async (tx, s, links) => {
    const gone: string[] = [], kept: string[] = [];
    for (const l of links) {
      const r = await setAsideLink(tx, s, l.projectId, l.id);
      if (r === "approved") kept.push(l.snapshotTitle);
      else if (r !== "missing") gone.push(l.id);
    }
    return { done: gone.length, gone, note: kept.length ? `${names(kept)} ${kept.length === 1 ? "is" : "are"} ready to order, so ${kept.length === 1 ? "it stays" : "they stay"}. Take that back first.` : undefined };
  });
}


/* ---------- one cell of the list ---------- */

const ROW_FIELDS = ["title", "supplier", "cost", "price", "rough", "quantity", "link", "notes", "orderedBy", "quote", "delivery", "notOrdered"] as const;
export type RowField = (typeof ROW_FIELDS)[number];
/** What the row shows after the edit. Only the cells that changed are present. */
export type RowPatch = { checks?: string[]; title?: string; supplierName?: string | null; quantity?: string; quantityWhenOrdered?: string | null; clientPrice?: string | null; sourceUrl?: string | null; notes?: string | null; orderedBy?: string | null; deliveryDate?: string | null; notOrderedSaid?: boolean; roughPct?: string | null };
export type RowResult =
  | { ok: true; standing: Record<string, Standing>; row: RowPatch; note?: string }
  | { ok: false; error: string };

const RowInput = z.object({ projectId: ID, linkId: ID, field: z.enum(ROW_FIELDS), value: z.string().max(2100) });

const money = (raw: string): string | null | "invalid" => {
  if (!raw) return null;
  try { return parseMoney(raw) ?? "invalid"; } catch { return "invalid"; }
};

/**
 * One cell of the project's list, typed over like a cell in a sheet. The change belongs to this project's row. The
 * library card follows where it said the same thing before, and learns a supplier's price it did not have; a price
 * it already holds is never overwritten from a project. The web link lives on the card alone.
 */
export async function editRow(input: z.input<typeof RowInput>): Promise<RowResult> {
  const d = RowInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { projectId, linkId, field } = d.data;
  const value = d.data.value.replace(/\s+/g, " ").trim();
  const row: RowPatch = {};
  const r = await act({ projectId, linkIds: [linkId] },
    (p) => p.capture.canEdit && (field !== "cost" || p.quotes.canView), "You don't have permission to change this. Ask your studio admin.",
    async (tx, s, [l]) => {
      const L = schema.projectLinks, C = schema.productCards;
      const [card] = await tx.select().from(C).where(eq(C.id, l.productCardId)).limit(1).for("update");
      if (!card) throw new Refused(MSG.none);
      const now = new Date();
      const log = (meta: Record<string, unknown>) => logCard(tx, s, card.id, "updated", projectId, { row: field, ...meta });
      let note: string | undefined;
      // A cell she typed over herself no longer needs checking.
      const seen = field === "title" ? "name" : field === "rough" ? "price" : field;
      if (l.checkFields.includes(seen)) {
        row.checks = l.checkFields.filter((f) => f !== seen);
        await tx.update(L).set({ checkFields: row.checks }).where(eq(L.id, l.id));
      }

      if (field === "title") {
        if (!value) throw new Refused("A product needs a name.");
        const title = value.slice(0, 200);
        if (title === l.snapshotTitle) return { done: 0 };
        await tx.update(L).set({ snapshotTitle: title, updatedAt: now }).where(eq(L.id, l.id));
        if (card.title === l.snapshotTitle) {
          // A name she typed herself no longer needs checking.
          const checks = Object.fromEntries(Object.entries((card.aiNeedsCheckFields ?? {}) as Record<string, boolean>).filter(([k]) => k !== "title"));
          await tx.update(C).set({ title, aiNeedsCheckFields: checks, updatedAt: now }).where(eq(C.id, card.id));
        }
        await log({ to: title, was: l.snapshotTitle });
        row.title = title;
      }

      if (field === "supplier") {
        const S = schema.suppliers;
        let supplier: { id: string; name: string } | null = null;
        if (value) {
          const name = value.slice(0, 120);
          [supplier] = await tx.select({ id: S.id, name: S.name }).from(S).where(and(isNull(S.deletedAt), sql`lower(${S.name}) = lower(${name})`)).limit(1);
          if (!supplier) {
            [supplier] = await tx.insert(S).values({ firmId: s.firm.id, name, createdBy: s.user.id }).returning({ id: S.id, name: S.name });
            note = `${supplier.name} is new, so it was added to your suppliers.`;
          }
        }
        const next = supplier?.id ?? null;
        if (next === l.snapshotSupplierId) return { done: 0 };
        await tx.update(L).set({ snapshotSupplierId: next, updatedAt: now }).where(eq(L.id, l.id));
        if (card.supplierId === l.snapshotSupplierId) await tx.update(C).set({ supplierId: next, updatedAt: now }).where(eq(C.id, card.id));
        await log({ to: supplier?.name ?? null });
        row.supplierName = supplier?.name ?? null;
      }

      if (field === "cost") {
        const cost = money(value);
        if (cost === "invalid") throw new Refused("Type the price as a number, such as 1.250,00.");
        if (cost === l.snapshotTradePrice) return { done: 0 };
        // The client's price follows when it was worked out from the supplier's price. With no price yet, the studio's usual percentage starts it.
        let formula = l.pricingFormulaType, pct = l.pricingFormulaValue, price = l.snapshotClientPrice;
        const worked = !l.isCustomPrice && (formula === "trade_plus_pct" || formula === "trade_plus_fixed");
        if (cost && worked && pct != null) price = clientPrice(formula, pct, cost, l.snapshotPublicPrice, null) ?? price;
        else if (cost && price == null && s.firm.defaultMarkupPct != null) {
          formula = "trade_plus_pct"; pct = String(Number(s.firm.defaultMarkupPct));
          price = clientPrice(formula, pct, cost, l.snapshotPublicPrice, null);
        }
        await tx.update(L).set({ snapshotTradePrice: cost, pricingFormulaType: formula, pricingFormulaValue: pct, snapshotClientPrice: price, updatedAt: now }).where(eq(L.id, l.id));
        if (cost && card.tradePrice == null) await tx.update(C).set({ tradePrice: cost, updatedAt: now }).where(eq(C.id, card.id));
        await log({ supplierPrice: cost, was: l.snapshotTradePrice, currency: l.currency });
        if (price !== l.snapshotClientPrice && price != null) {
          const onFinal = await priceOntoBoq(tx, await currentBoq(tx, projectId), l, price);
          void onFinal;
          row.clientPrice = price;
        }
      }

      if (field === "price") {
        // "900 ±15" is a rough price, give or take 15%. A plain number leaves the price as real or rough as it was.
        const m = value.match(/^(.*?)\s*(?:±|\+\s*-|\+\/-)\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*%?$/);
        const price = money(m ? m[1].trim() : value);
        if (price === "invalid" || (m && !price)) throw new Refused("Type the price as a number, such as 1.250,00.");
        const pct = m ? Number(m[2].replace(",", ".")) : null;
        if (pct != null && !(pct > 0 && pct <= 100)) throw new Refused("A rough price is plus or minus a percentage between 1 and 100.");
        const rough = !price ? null : pct != null ? pct.toFixed(2) : l.priceRoughPct;
        if (price === l.snapshotClientPrice && rough === l.priceRoughPct) return { done: 0 };
        await tx.update(L).set(price
          ? { snapshotClientPrice: price, pricingFormulaType: "custom", pricingFormulaValue: null, isCustomPrice: true, priceRoughPct: rough, supplierPriceWas: null, updatedAt: now }
          : { snapshotClientPrice: null, supplierPriceWas: null, pricingFormulaType: "trade_plus_pct", pricingFormulaValue: null, isCustomPrice: false, priceRoughPct: null, updatedAt: now }).where(eq(L.id, l.id));
        row.roughPct = rough;
        await log(price ? { clientPrice: price, was: l.snapshotClientPrice, currency: l.currency, how: "typed" } : { clientPriceCleared: true });
        if (price) {
          const onFinal = await priceOntoBoq(tx, await currentBoq(tx, projectId), l, price);
          void onFinal;
        }
        row.clientPrice = price;
      }

      if (field === "rough") {
        const pct = value ? Number(value.replace(",", ".")) : null;
        if (pct != null && !(pct > 0 && pct <= 100)) throw new Refused("A rough price is plus or minus a percentage between 1 and 100.");
        if (pct != null && l.snapshotClientPrice == null) throw new Refused("Type a price first, then mark it as rough.");
        const rough = pct != null ? pct.toFixed(2) : null;
        if (rough === l.priceRoughPct) return { done: 0 };
        await tx.update(L).set({ priceRoughPct: rough, updatedAt: now }).where(eq(L.id, l.id));
        await log({ rough: rough ?? "real" });
        row.roughPct = rough;
      }

      if (field === "quantity") {
        const n = Number(value.replace(",", "."));
        if (!value || !Number.isFinite(n) || n <= 0 || n > 9_999_999) throw new Refused("Type the quantity as a number above zero.");
        const quantity = n.toFixed(2);
        if (quantity === l.quantity) return { done: 0 };
        // Founder, 28 Dec 2026: a number changed after the order keeps what was ordered, so the line can say so.
        const ordered = l.trackingStatus !== "not_ordered";
        const kept = !ordered ? null : l.quantityWhenOrdered === quantity ? null : l.quantityWhenOrdered ?? l.quantity;
        await tx.update(L).set({ quantity, quantityWhenOrdered: kept, updatedAt: now }).where(eq(L.id, l.id));
        row.quantityWhenOrdered = kept;
        const boq = await currentBoq(tx, projectId);
        if (boq?.status === "draft") {
          const bl = schema.boqLines;
          const moved = await tx.update(bl).set({ quantity, updatedAt: now }).where(and(eq(bl.boqId, boq.id), eq(bl.projectLinkId, l.id))).returning({ id: bl.id });
          if (moved.length) await touchBoq(tx, boq.id);
        }
        await log({ quantity, was: l.quantity });
        row.quantity = quantity;
      }

      if (field === "link") {
        let url: string | null = null;
        if (value) {
          try { url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`).toString(); } catch { url = null; }
          if (!url || url.length > 2000 || !/^https?:\/\/[^/]+\.[^/]+/i.test(url)) throw new Refused("That doesn't look like a web address. Paste the page's link.");
        }
        if (url === card.sourceUrl) return { done: 0 };
        await tx.update(C).set({ sourceUrl: url, updatedAt: now }).where(eq(C.id, card.id));
        await log({ link: url ? "set" : "cleared" });
        row.sourceUrl = url;
      }

      if (field === "notes") {
        const notes = value.slice(0, 2000) || null;
        if (notes === l.notes) return { done: 0 };
        await tx.update(L).set({ notes, updatedAt: now }).where(eq(L.id, l.id));
        await log({ note: notes ? "set" : "cleared" });
        row.notes = notes;
      }
      // The supplier's quote, noted by hand (founder, 24 Dec 2026): "none", "asked:2026-12-24" or "received:2026-12-24".
      if (field === "quote") {
        const m = /^(?:(none|unneeded|unavailable)|(asked|received):(\d{4}-\d{2}-\d{2}))$/.exec(value);
        if (!m || (m[3] && Number.isNaN(Date.parse(m[3])))) throw new Refused(MSG.invalid);
        // A day ahead of UTC is still today somewhere.
        if (m[3] && Date.parse(m[3]) > Date.now() + 86_400_000) throw new Refused("That day hasn't come yet. Choose today or an earlier day.");
        const next = m[1] === "unneeded" || m[1] === "unavailable" ? {} : m[1] ? { quoteAskedOn: null, quoteReceivedOn: null } : m[2] === "asked" ? { quoteAskedOn: m[3], quoteReceivedOn: null } : { quoteReceivedOn: m[3], ...(l.quoteAskedOn && l.quoteAskedOn > m[3] ? { quoteAskedOn: null } : {}) };
        await tx.update(L).set({ ...next, quoteNotNeeded: m[1] === "unneeded", quoteUnavailable: m[1] === "unavailable", ...(m[1] === "unavailable" ? {} : { quoteUnavailableNote: null }), updatedAt: now }).where(eq(L.id, l.id));
        await log({ quote: m[1] ?? m[2], on: m[3] ?? null });
      }

      if (field === "orderedBy") {
        const who = ["studio", "client", "contractor"].includes(value) ? value : null;
        if (who === l.orderedBy) return { done: 0 };
        // The BOQ and Tracking know two of the three (firm or client); they follow when one of those is chosen.
        await tx.update(L).set({ orderedBy: who, ...(who === "studio" ? { whoOrders: "firm" as const } : who === "client" ? { whoOrders: "client" as const } : {}), updatedAt: now }).where(eq(L.id, l.id));
        await log({ orderedBy: who });
        row.orderedBy = who;
      }

      // The estimated delivery day, set by hand over the one worked out from the lead time (founder, 27 Dec 2026). Empty takes it back.
      if (field === "delivery") {
        const on = value || null;
        if (on && !/^20\d{2}-\d{2}-\d{2}$/.test(on)) throw new Refused("That isn't a day. Choose one from the calendar.");
        if (on === (l.deliveryDate ?? null)) return { done: 0 };
        if (on && l.orderDate && on < l.orderDate) throw new Refused("That day is before the order. Choose a later one.");
        await tx.update(L).set({ deliveryDate: on, updatedAt: now }).where(eq(L.id, l.id));
        await log({ delivery: on });
        row.deliveryDate = on;
      }
      // "Not ordered" said by hand, apart from the "–" a product starts with (founder, 27 Dec 2026). Empty takes it back.
      if (field === "notOrdered") {
        const said = value === "yes";
        if (said === Boolean(l.notOrderedSaid)) return { done: 0 };
        await tx.update(L).set({ notOrderedSaid: said, updatedAt: now }).where(eq(L.id, l.id));
        await log({ notOrdered: said });
        row.notOrderedSaid = said;
      }
      return { done: 1, note };
    });
  if (!r.ok) return { ok: false, error: "error" in r ? r.error : MSG.failed };
  return { ok: true, standing: r.standing, row, note: r.note };
}

const ShowInput = z.object({
  projectId: ID, linkIds: z.array(ID).min(1).max(300), description: z.string().trim().min(1).max(120),
  days: z.number().int().min(1).max(90), localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
export type ShowResult =
  | { ok: true; url: string; page: string; shown: number; noPrice: number; note?: string; standing: Record<string, Standing> }
  | { ok: false; error: string };

/**
 * From ticked products to a link in one move (founder, 22 Dec 2026: "send it as it is, as a branded link"): the chosen
 * products, whatever step each is at, are frozen into a presentation in the studio's look and the link comes back
 * ready to copy. The presentation is the same kind the full form makes and is listed under Presentations.
 */
export async function showToClient(input: z.input<typeof ShowInput>): Promise<ShowResult> {
  const d = ShowInput.safeParse(input);
  if (!d.success) return { ok: false, error: d.error.issues[0]?.path[0] === "description" ? "Give the link a name of up to 120 characters. Your client sees it as the title." : MSG.invalid };
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.presentations.canCreate) return { ok: false, error: "You don't have permission to show products to a client." };
  const { projectId, description, days, localDate } = d.data;
  const linkIds = [...new Set(d.data.linkIds)];
  try {
    return await withTenantContext(s.firm.id, async (tx): Promise<ShowResult> => {
      const r = await freezePresentation(tx, s, { projectId, description, linkIds, hours: days * 24, localDate });
      if ("error" in r) return { ok: false, error: r.error === "archived" ? MSG.completed : MSG.none };
      const note = outOfReady(await takeOutOfReady(tx, s, projectId, linkIds));
      const standing = await standingOf(tx, projectId, linkIds, { seeCost: perms.quotes.canView });
      return {
        ok: true, url: presentationUrl(s.firm.slug, { shareToken: r.token, shareSlug: r.shareSlug }), page: `/app/projects/${projectId}/presentations/${r.id}`,
        shown: r.shown, noPrice: r.noPrice, note, standing: Object.fromEntries(standing),
      };
    });
  } catch (e) {
    console.error("board: show to client failed", e);
    return { ok: false, error: MSG.failed };
  }
}

/**
 * A supplier's quote waits in the list until a person accepts it (founder, 28 Dec 2026: "Review, then one click").
 * Accepting puts its prices, lead times and availability on every product it prices.
 */
export async function acceptQuote(input: { projectId: string; quoteId: string; linkId?: string; reject?: boolean }): Promise<{ ok: true; standing: Record<string, Standing> } | { ok: false; error: string }> {
  const d = z.object({ projectId: z.string().uuid(), quoteId: z.string().uuid(), linkId: z.string().uuid().optional(), reject: z.boolean().optional() }).safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.quotes.canApprove) return { ok: false, error: "You don't have permission to accept a quote. Ask your studio admin." };
  return withTenantContext(s.firm.id, async (tx) => {
    const [q] = await tx.select({ id: schema.quotes.id }).from(schema.quotes)
      .where(and(eq(schema.quotes.id, d.data.quoteId), eq(schema.quotes.projectId, d.data.projectId))).limit(1);
    if (!q) return { ok: false as const, error: MSG.none };
    const out = d.data.reject ? await rejectQuoteLines(tx, s, q.id, d.data.linkId) : d.data.linkId ? await acceptQuoteLine(tx, s, q.id, d.data.linkId) : await confirmQuote(tx, s, q.id);
    if (out !== "confirmed" && out !== "rejected") {
      return { ok: false as const, error: out === "not_draft" ? "This quote was already accepted or declined." : out === "project_locked" ? "Make the project active before accepting a quote." : d.data.reject ? "This quote could not be rejected." : "This quote could not be accepted." };
    }
    const ids = (await tx.select({ id: schema.quoteLines.projectLinkId }).from(schema.quoteLines).where(eq(schema.quoteLines.quoteId, q.id))).map((x) => x.id);
    const standing = await standingOf(tx, d.data.projectId, ids, { seeCost: perms.quotes.canView });
    return { ok: true as const, standing: Object.fromEntries(standing) };
  });
}
