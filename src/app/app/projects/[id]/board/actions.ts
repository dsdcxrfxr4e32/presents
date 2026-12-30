"use server";
import { and, count, eq, inArray, max, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { can, getPermissions } from "@/lib/access";
import { loadBoard } from "@/lib/board-load";
import type { Frame, Item, Placement } from "@/lib/board-geometry";
import { asSize, isSize } from "@/lib/board-geometry";
import { setAsideLink } from "@/lib/project-archive";
import { logCard } from "@/lib/cards";
import { removeStored } from "@/lib/storage";
import type { Action } from "@/lib/permissions";

/**
 * Board changes (spec 4.3 and 6.5). Each one is small and returns a result instead of redirecting,
 * because the board updates itself straight away and only rolls back when the server says no.
 */

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];
type Session = Awaited<ReturnType<typeof requireSession>>;
export type BoardResult = { ok: true } | { ok: false; error: string };

const MSG = {
  permission: "You don't have permission to change areas. Ask your studio admin.",
  archived: "This project is completed, so its board is read-only.",
  missing: "That area or product is no longer on this project. Reload the board.",
  duplicate: "An area with that name already exists in this project.",
  invalid: "That change couldn't be read. Reload the board and try again.",
  failed: "That change couldn't be saved. Try again.",
} as const;

class Refused extends Error {}

const ID = z.string().uuid();
const coord = z.number().min(-1_000_000).max(1_000_000);
const size = z.number().min(200).max(20_000);
const inside = z.number().min(0).max(20_000);
const name = z.string().trim().min(1).max(120);

/** Runs a change inside the tenant transaction once the person may edit areas and the project isn't completed (spec 5.2, 5.4). */
async function onBoard(projectId: string, action: Action, fn: (tx: Tx, s: Session) => Promise<void>): Promise<BoardResult> {
  const s = await requireSession();
  if (!(await can(s, "zones", action))) return { ok: false, error: MSG.permission };
  try {
    await withTenantContext(s.firm.id, async (tx) => {
      const [p] = await tx.select({ status: schema.projects.status }).from(schema.projects)
        .where(eq(schema.projects.id, projectId)).limit(1);
      if (!p) throw new Refused(MSG.missing);
      if (p.status === "completed") throw new Refused(MSG.archived);
      await fn(tx, s);
    });
    return { ok: true };
  } catch (e) {
    if (e instanceof Refused) return { ok: false, error: e.message };
    console.error("board: change failed", e);
    return { ok: false, error: MSG.failed };
  }
}

const touch = (tx: Tx, projectId: string) =>
  tx.update(schema.projects).set({ updatedAt: new Date() }).where(eq(schema.projects.id, projectId));

/** A product in at least one area is on the working board ("active"); in none, it is back in the unsorted dump. */
async function syncStatus(tx: Tx, link: { id: string; status: string }) {
  const [{ n }] = await tx.select({ n: count() }).from(schema.projectLinkZones)
    .where(eq(schema.projectLinkZones.projectLinkId, link.id));
  // Out of every area means the project no longer needs it, so it goes back to one piece (founder, 24 Dec 2026).
  if (n === 0) await tx.update(schema.projectLinks).set({ quantity: "1" }).where(and(eq(schema.projectLinks.id, link.id), ne(schema.projectLinks.quantity, "1")));
  if (link.status !== "dump" && link.status !== "active") return;
  const next = n > 0 ? "active" : "dump";
  if (next !== link.status) {
    await tx.update(schema.projectLinks).set({ linkStatus: next, updatedAt: new Date() }).where(eq(schema.projectLinks.id, link.id));
  }
}

async function loadLink(tx: Tx, projectId: string, linkId: string) {
  const [link] = await tx.select({ id: schema.projectLinks.id, cardId: schema.projectLinks.productCardId, status: schema.projectLinks.linkStatus })
    .from(schema.projectLinks).where(and(eq(schema.projectLinks.id, linkId), eq(schema.projectLinks.projectId, projectId))).limit(1);
  if (!link) throw new Refused(MSG.missing);
  return link;
}

async function nameClash(tx: Tx, projectId: string, wanted: string, except?: string) {
  const rows = await tx.select({ id: schema.zones.id }).from(schema.zones).where(and(
    eq(schema.zones.projectId, projectId), sql`lower(${schema.zones.name}) = lower(${wanted})`,
    except ? sql`${schema.zones.id} <> ${except}` : undefined,
  )).limit(1);
  return rows.length > 0;
}

/* ---------- area frames ---------- */

const FrameInput = z.object({ projectId: ID, zoneId: ID, x: coord, y: coord, w: size, h: size });

/** Saves where an area's frame sits on the board and how big it is. */
export async function saveFrame(input: z.input<typeof FrameInput>): Promise<BoardResult> {
  const d = FrameInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { projectId, zoneId, x, y, w, h } = d.data;
  return onBoard(projectId, "canEdit", async (tx) => {
    const done = await tx.update(schema.zones).set({ canvasX: x, canvasY: y, canvasWidth: w, canvasHeight: h, updatedAt: new Date() })
      .where(and(eq(schema.zones.id, zoneId), eq(schema.zones.projectId, projectId))).returning({ id: schema.zones.id });
    if (!done.length) throw new Refused(MSG.missing);
  });
}

const CreateInput = z.object({ projectId: ID, zoneId: ID, name, x: coord, y: coord });

/** Adds an area as a new frame where the person is looking. The board picks the id so it can show the frame at once. */
export async function createFrame(input: z.input<typeof CreateInput>): Promise<BoardResult> {
  const d = CreateInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { projectId, zoneId, x, y } = d.data;
  return onBoard(projectId, "canCreate", async (tx, s) => {
    if (await nameClash(tx, projectId, d.data.name)) throw new Refused(MSG.duplicate);
    const [{ top }] = await tx.select({ top: max(schema.zones.sortOrder) }).from(schema.zones).where(eq(schema.zones.projectId, projectId));
    await tx.insert(schema.zones).values({
      id: zoneId, firmId: s.firm.id, projectId, name: d.data.name, sortOrder: (top ?? -1) + 1, canvasX: x, canvasY: y,
    });
    await touch(tx, projectId);
  });
}

const RenameInput = z.object({ projectId: ID, zoneId: ID, name });

export async function renameFrame(input: z.input<typeof RenameInput>): Promise<BoardResult> {
  const d = RenameInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { projectId, zoneId } = d.data;
  return onBoard(projectId, "canEdit", async (tx) => {
    if (await nameClash(tx, projectId, d.data.name, zoneId)) throw new Refused(MSG.duplicate);
    const done = await tx.update(schema.zones).set({ name: d.data.name, updatedAt: new Date() })
      .where(and(eq(schema.zones.id, zoneId), eq(schema.zones.projectId, projectId))).returning({ id: schema.zones.id });
    if (!done.length) throw new Refused(MSG.missing);
  });
}

const DeleteInput = z.object({ projectId: ID, zoneId: ID });

/**
 * Deletes an area from its title bar (founder, 24 Dec 2026). Its products are not deleted: one that sits in no other
 * area stays on the canvas outside the areas, so it takes no part in the project until it is dragged into one.
 */
export async function deleteFrame(input: z.input<typeof DeleteInput>): Promise<BoardResult> {
  const d = DeleteInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { projectId, zoneId } = d.data;
  return onBoard(projectId, "canDelete", async (tx) => {
    const held = await tx.select({ id: schema.projectLinks.id, status: schema.projectLinks.linkStatus }).from(schema.projectLinkZones)
      .innerJoin(schema.projectLinks, eq(schema.projectLinks.id, schema.projectLinkZones.projectLinkId))
      .where(and(eq(schema.projectLinkZones.zoneId, zoneId), eq(schema.projectLinkZones.projectId, projectId)));
    // The area's rows in project_link_zones go with it (on delete cascade).
    const done = await tx.delete(schema.zones).where(and(eq(schema.zones.id, zoneId), eq(schema.zones.projectId, projectId))).returning({ id: schema.zones.id });
    if (!done.length) throw new Refused(MSG.missing);
    for (const l of held) {
      await tx.update(schema.projectLinks).set({ looseX: null, looseY: null }).where(eq(schema.projectLinks.id, l.id));
      await syncStatus(tx, l);
    }
    await touch(tx, projectId);
  });
}

const DuplicateInput = z.object({
  projectId: ID, fromZoneId: ID, zoneId: ID, name, x: coord, y: coord,
  placements: z.array(z.object({ id: ID, linkId: ID, order: z.number().int().min(0).max(100_000), c: z.number().int().min(0).max(400).nullish(), r: z.number().int().min(0).max(20000).nullish() })).max(2000),
});

/** A second area like `fromZoneId`: same size, holding the same products (a product can sit in several areas, spec 3.4.2). */
export async function duplicateFrame(input: z.input<typeof DuplicateInput>): Promise<BoardResult> {
  const d = DuplicateInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { projectId, fromZoneId, zoneId, x, y } = d.data;
  return onBoard(projectId, "canCreate", async (tx, s) => {
    if (await nameClash(tx, projectId, d.data.name)) throw new Refused(MSG.duplicate);
    const [from] = await tx.select({ w: schema.zones.canvasWidth, h: schema.zones.canvasHeight }).from(schema.zones)
      .where(and(eq(schema.zones.id, fromZoneId), eq(schema.zones.projectId, projectId))).limit(1);
    if (!from) throw new Refused(MSG.missing);
    const [{ top }] = await tx.select({ top: max(schema.zones.sortOrder) }).from(schema.zones).where(eq(schema.zones.projectId, projectId));
    await tx.insert(schema.zones).values({
      id: zoneId, firmId: s.firm.id, projectId, name: d.data.name, sortOrder: (top ?? -1) + 1, canvasX: x, canvasY: y, canvasWidth: from.w, canvasHeight: from.h,
    });
    // Only products that really sit in the original are copied over, whatever the browser sent.
    const there = new Set((await tx.select({ linkId: schema.projectLinkZones.projectLinkId }).from(schema.projectLinkZones)
      .where(and(eq(schema.projectLinkZones.zoneId, fromZoneId), eq(schema.projectLinkZones.projectId, projectId)))).map((r) => r.linkId));
    const rows = d.data.placements.filter((p) => there.has(p.linkId));
    if (rows.length) {
      await tx.insert(schema.projectLinkZones).values(rows.map((p) => ({
        id: p.id, firmId: s.firm.id, projectId, projectLinkId: p.linkId, zoneId, canvasX: p.order, canvasY: 0, spotC: p.c ?? null, spotR: p.r ?? null,
      })));
    }
    await touch(tx, projectId);
  });
}

/* ---------- products in areas ---------- */

const PlaceInput = z.object({
  projectId: ID, linkId: ID, toZoneId: ID, fromZoneId: ID.nullable(), placementId: ID, x: inside, y: inside, copy: z.boolean(),
});

/**
 * Puts a product into an area at a spot in its frame (spec 4.3). Coming from another area it moves,
 * unless `copy` (Alt while dropping), which adds a reference and leaves the first area as it was (spec 3.4.2).
 */
export async function placeProduct(input: z.input<typeof PlaceInput>): Promise<BoardResult> {
  const d = PlaceInput.safeParse(input);
  if (!d.success || d.data.fromZoneId === d.data.toZoneId) return { ok: false, error: MSG.invalid };
  const { projectId, linkId, toZoneId, fromZoneId, placementId, x, y, copy } = d.data;
  return onBoard(projectId, "canEdit", async (tx, s) => {
    const link = await loadLink(tx, projectId, linkId);
    // Rejected and substituted products live in the project archive; a board opened before that happened can't place them.
    if (link.status !== "dump" && link.status !== "active" && link.status !== "approved") throw new Refused(MSG.missing);
    const zoneRows = await tx.select({ id: schema.zones.id, name: schema.zones.name }).from(schema.zones)
      .where(and(eq(schema.zones.projectId, projectId), inArray(schema.zones.id, fromZoneId ? [toZoneId, fromZoneId] : [toZoneId])));
    const to = zoneRows.find((z) => z.id === toZoneId);
    const from = fromZoneId ? zoneRows.find((z) => z.id === fromZoneId) : null;
    if (!to || (fromZoneId && !from)) throw new Refused(MSG.missing);

    const [already] = await tx.select({ id: schema.projectLinkZones.id }).from(schema.projectLinkZones)
      .where(and(eq(schema.projectLinkZones.projectLinkId, linkId), eq(schema.projectLinkZones.zoneId, toZoneId))).limit(1);
    if (already) {
      await tx.update(schema.projectLinkZones).set({ canvasX: x, canvasY: y }).where(eq(schema.projectLinkZones.id, already.id));
    } else {
      await tx.insert(schema.projectLinkZones).values({
        id: placementId, firmId: s.firm.id, projectId, projectLinkId: linkId, zoneId: toZoneId, canvasX: x, canvasY: y,
      });
    }
    const moving = from && !copy;
    if (moving) {
      await tx.delete(schema.projectLinkZones)
        .where(and(eq(schema.projectLinkZones.projectLinkId, linkId), eq(schema.projectLinkZones.zoneId, from.id)));
    }
    await syncStatus(tx, link);
    if (!already || moving) {
      await logCard(tx, s, link.cardId, "updated", projectId, moving ? { area: to.name, fromArea: from.name } : { area: to.name, also: Boolean(from) });
    }
    await touch(tx, projectId);
  });
}

const MoveInput = z.object({ projectId: ID, placementId: ID, x: inside, y: inside });

/** Moves a product to another spot inside the same area. Layout only, so the card's timeline isn't touched. */
export async function movePlacement(input: z.input<typeof MoveInput>): Promise<BoardResult> {
  const d = MoveInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { projectId, placementId, x, y } = d.data;
  return onBoard(projectId, "canEdit", async (tx) => {
    const done = await tx.update(schema.projectLinkZones).set({ canvasX: x, canvasY: y })
      .where(and(eq(schema.projectLinkZones.id, placementId), eq(schema.projectLinkZones.projectId, projectId)))
      .returning({ id: schema.projectLinkZones.id });
    if (!done.length) throw new Refused(MSG.missing);
  });
}

const CELL = z.object({ c: z.number().int().min(0).max(400), r: z.number().int().min(0).max(20000) }).nullable();
const OrderInput = z.object({
  projectId: ID, zoneId: ID, placementIds: z.array(ID).min(1).max(1000),
  /** With it, where each of them was put, in the same order; null for one that takes the first free spot. */
  spots: z.array(CELL).max(1000).optional(),
});

/** Saves the order of an area's products, first to last. Layout only, so no card's timeline is touched. */
export async function orderArea(input: z.input<typeof OrderInput>): Promise<BoardResult> {
  const d = OrderInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { projectId, zoneId, placementIds, spots } = d.data;
  if (spots && spots.length !== placementIds.length) return { ok: false, error: MSG.invalid };
  return onBoard(projectId, "canEdit", async (tx) => {
    const pick = (k: "c" | "r") => sql`case ${sql.join(placementIds.map((id, i) => sql`when ${schema.projectLinkZones.id} = ${id} then ${spots?.[i]?.[k] ?? null}::integer`), sql` `)} end`;
    const rank = sql.join(placementIds.map((id, i) => sql`when ${schema.projectLinkZones.id} = ${id} then ${i}::double precision`), sql` `);
    // A product someone else took out a moment ago is simply not there to order; the rest keep their places.
    await tx.update(schema.projectLinkZones).set({ canvasX: sql`case ${rank} end`, canvasY: 0, ...(spots ? { spotC: pick("c"), spotR: pick("r") } : {}) })
      .where(and(eq(schema.projectLinkZones.projectId, projectId), eq(schema.projectLinkZones.zoneId, zoneId), inArray(schema.projectLinkZones.id, placementIds)));
  });
}

const InInput = z.object({ projectId: ID, linkId: ID, zoneId: ID, placementId: ID });

/** Puts a product in an area from the list, where there is no spot to drop it on: the area finds it a free place. */
export async function putInArea(input: z.input<typeof InInput>): Promise<BoardResult> {
  const d = InInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { projectId, linkId, zoneId, placementId } = d.data;
  return onBoard(projectId, "canEdit", async (tx, s) => {
    const link = await loadLink(tx, projectId, linkId);
    if (link.status !== "dump" && link.status !== "active" && link.status !== "approved") throw new Refused(MSG.missing);
    const [zone] = await tx.select({ name: schema.zones.name }).from(schema.zones)
      .where(and(eq(schema.zones.id, zoneId), eq(schema.zones.projectId, projectId))).limit(1);
    if (!zone) throw new Refused(MSG.missing);
    const [already] = await tx.select({ id: schema.projectLinkZones.id }).from(schema.projectLinkZones)
      .where(and(eq(schema.projectLinkZones.projectLinkId, linkId), eq(schema.projectLinkZones.zoneId, zoneId))).limit(1);
    if (already) return;
    const [{ n }] = await tx.select({ n: count() }).from(schema.projectLinkZones).where(eq(schema.projectLinkZones.projectLinkId, linkId));
    await tx.insert(schema.projectLinkZones).values({ id: placementId, firmId: s.firm.id, projectId, projectLinkId: linkId, zoneId });
    await syncStatus(tx, link);
    await logCard(tx, s, link.cardId, "updated", projectId, { area: zone.name, also: n > 0 });
    await touch(tx, projectId);
  });
}

const SPOT = z.number().finite().min(-1e6).max(1e6);
const OutInput = z.object({ projectId: ID, linkId: ID, zoneId: ID, x: SPOT.optional(), y: SPOT.optional() });

/** Takes a product out of one area only; it stays in its other areas and in the project (spec 3.4.2). */
export async function takeOutOfArea(input: z.input<typeof OutInput>): Promise<BoardResult> {
  const d = OutInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { projectId, linkId, zoneId, x, y } = d.data;
  return onBoard(projectId, "canEdit", async (tx, s) => {
    const link = await loadLink(tx, projectId, linkId);
    // Dragged out onto the canvas: it stays where it was dropped. Taken out any other way, it gathers with the others.
    await tx.update(schema.projectLinks).set({ looseX: x ?? null, looseY: y ?? null }).where(eq(schema.projectLinks.id, linkId));
    const [zone] = await tx.select({ name: schema.zones.name }).from(schema.zones)
      .where(and(eq(schema.zones.id, zoneId), eq(schema.zones.projectId, projectId))).limit(1);
    const gone = await tx.delete(schema.projectLinkZones)
      .where(and(eq(schema.projectLinkZones.projectLinkId, linkId), eq(schema.projectLinkZones.zoneId, zoneId)))
      .returning({ id: schema.projectLinkZones.id });
    if (!zone || !gone.length) throw new Refused(MSG.missing);
    await syncStatus(tx, link);
    await logCard(tx, s, link.cardId, "updated", projectId, { removedFromArea: zone.name });
    await touch(tx, projectId);
  });
}

const FateInput = z.object({ projectId: z.string().uuid(), linkId: z.string().uuid() });
const RemoveInput = FateInput.extend({ forGood: z.boolean() });

/** How a product in no area is tied to the studio's work: whether this line and its card are referred to anywhere else. */
async function looseTies(tx: Tx, link: { id: string; cardId: string }) {
  const n = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
  const S = schema;
  const lineTies = (await Promise.all([
    n(tx.select({ n: count() }).from(S.rfqItems).where(eq(S.rfqItems.projectLinkId, link.id))),
    n(tx.select({ n: count() }).from(S.presentationItems).where(eq(S.presentationItems.projectLinkId, link.id))),
    n(tx.select({ n: count() }).from(S.boqLines).where(eq(S.boqLines.projectLinkId, link.id))),
    n(tx.select({ n: count() }).from(S.aiAlternativeTrays).where(eq(S.aiAlternativeTrays.sourceProjectLinkId, link.id))),
    n(tx.select({ n: count() }).from(S.aiAlternativeCandidates).where(eq(S.aiAlternativeCandidates.acceptedLinkId, link.id))),
  ])).reduce((a, b) => a + b, 0);
  const cardTies = (await Promise.all([
    n(tx.select({ n: count() }).from(S.projectLinks).where(and(eq(S.projectLinks.productCardId, link.cardId), ne(S.projectLinks.id, link.id)))),
    n(tx.select({ n: count() }).from(S.rfqItems).where(eq(S.rfqItems.productCardId, link.cardId))),
    n(tx.select({ n: count() }).from(S.quoteLines).where(eq(S.quoteLines.productCardId, link.cardId))),
    n(tx.select({ n: count() }).from(S.presentationItems).where(eq(S.presentationItems.productCardId, link.cardId))),
    n(tx.select({ n: count() }).from(S.boqLines).where(eq(S.boqLines.productCardId, link.cardId))),
    n(tx.select({ n: count() }).from(S.cardClientComments).where(eq(S.cardClientComments.productCardId, link.cardId))),
    n(tx.select({ n: count() }).from(S.aiAlternativeTrays).where(eq(S.aiAlternativeTrays.sourceCardId, link.cardId))),
    n(tx.select({ n: count() }).from(S.aiAlternativeCandidates).where(eq(S.aiAlternativeCandidates.acceptedCardId, link.cardId))),
    n(tx.select({ n: count() }).from(S.productCards).where(eq(S.productCards.sourceCardId, link.cardId))),
    n(tx.select({ n: count() }).from(S.productCards).where(eq(S.productCards.alternativeOfCardId, link.cardId))),
  ])).reduce((a, b) => a + b, 0);
  return { lineTies, usedElsewhere: lineTies + cardTies > 0 };
}

async function looseLink(tx: Tx, projectId: string, linkId: string) {
  const link = await loadLink(tx, projectId, linkId);
  const [{ n }] = await tx.select({ n: count() }).from(schema.projectLinkZones).where(eq(schema.projectLinkZones.projectLinkId, linkId));
  if (n > 0 || (link.status !== "dump" && link.status !== "active")) throw new Refused("Only a product that stands outside every area can be removed this way.");
  return link;
}

const OffInput = z.object({ projectId: z.string().uuid(), linkIds: z.array(z.string().uuid()).min(1).max(500) });

/**
 * "Take off this project" for ticked products (founder, 30 Dec 2026: "How can I remove a selected thing completely
 * from the project?"): each leaves its areas and the project in one step; its card stays in the library. One that is
 * ready to order or ordered stays. A line that was shown, quoted or listed is kept in the project's archive, as with the x.
 */
export async function takeOffMany(input: z.input<typeof OffInput>): Promise<{ ok: true; off: string[]; kept: number } | { ok: false; error: string }> {
  const d = OffInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { projectId, linkIds } = d.data;
  const s0 = await requireSession();
  if (!(await can(s0, "capture", "canDelete"))) return { ok: false, error: "You don't have permission to remove products. Ask your studio admin." };
  const off: string[] = [];
  let kept = 0;
  const r = await onBoard(projectId, "canEdit", async (tx, s) => {
    for (const linkId of [...new Set(linkIds)]) {
      const link = await loadLink(tx, projectId, linkId);
      if (link.status !== "dump" && link.status !== "active") { kept += 1; continue; }
      await tx.delete(schema.projectLinkZones).where(eq(schema.projectLinkZones.projectLinkId, linkId));
      const ties = await looseTies(tx, link);
      if (ties.lineTies > 0) await setAsideLink(tx, s, projectId, linkId);
      else {
        await tx.delete(schema.projectLinks).where(eq(schema.projectLinks.id, linkId));
        await logCard(tx, s, link.cardId, "updated", projectId, { removedFromProject: true });
      }
      off.push(linkId);
    }
    await touch(tx, projectId);
  });
  return r.ok ? { ok: true, off, kept } : r;
}

/** For a product standing outside the areas: may it be deleted for good, or is it used elsewhere in the studio (founder, 24 Dec 2026). */
export async function looseFate(input: z.input<typeof FateInput>): Promise<{ ok: true; usedElsewhere: boolean } | { ok: false; error: string }> {
  const d = FateInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  let usedElsewhere = true;
  const r = await onBoard(d.data.projectId, "canEdit", async (tx) => {
    usedElsewhere = (await looseTies(tx, await looseLink(tx, d.data.projectId, d.data.linkId))).usedElsewhere;
  });
  return r.ok ? { ok: true, usedElsewhere } : r;
}

/**
 * Takes a product that stands outside the areas off the project. Used nowhere else in the studio and asked "for good":
 * the card and its photos are deleted too, which cannot be undone. Otherwise the card stays in the library.
 */
export async function removeLoose(input: z.input<typeof RemoveInput>): Promise<BoardResult> {
  const d = RemoveInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { projectId, linkId, forGood } = d.data;
  const s0 = await requireSession();
  if (!(await can(s0, "capture", "canDelete"))) return { ok: false, error: "You don't have permission to remove products. Ask your studio admin." };
  const photos: string[] = [];
  const r = await onBoard(projectId, "canEdit", async (tx, s) => {
    const link = await looseLink(tx, projectId, linkId);
    const ties = await looseTies(tx, link);
    if (ties.lineTies > 0) {
      // It was shown, quoted or put on a BOQ in this project, so its line is kept in the project's archive.
      await setAsideLink(tx, s, projectId, linkId);
    } else {
      await tx.delete(schema.projectLinks).where(eq(schema.projectLinks.id, linkId));
      if (forGood && !ties.usedElsewhere) {
        const [card] = await tx.select({ cover: schema.productCards.primaryImageBlobUrl, gallery: schema.productCards.galleryImageBlobUrls })
          .from(schema.productCards).where(eq(schema.productCards.id, link.cardId)).limit(1);
        await tx.delete(schema.cardActivityLogs).where(eq(schema.cardActivityLogs.productCardId, link.cardId));
        await tx.delete(schema.productCards).where(eq(schema.productCards.id, link.cardId));
        if (card) photos.push(...[card.cover, ...card.gallery].filter((u): u is string => !!u));
      } else {
        await logCard(tx, s, link.cardId, "updated", projectId, { removedFromProject: true });
      }
    }
    await touch(tx, projectId);
  });
  // Only after the card is really gone; a photo that can't be removed just stays behind unused.
  if (r.ok) await Promise.all(photos.map((u) => removeStored(u)));
  return r;
}

const LooseInput = z.object({ projectId: ID, linkId: ID, x: SPOT.nullable(), y: SPOT.nullable() });

/** Moves a product that is in no area to another spot on the canvas, or, with no spot, back among those that gather at the top left. */
export async function moveLoose(input: z.input<typeof LooseInput>): Promise<BoardResult> {
  const d = LooseInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { projectId, linkId, x, y } = d.data;
  return onBoard(projectId, "canEdit", async (tx) => {
    await loadLink(tx, projectId, linkId);
    await tx.update(schema.projectLinks).set({ looseX: x, looseY: y }).where(and(eq(schema.projectLinks.id, linkId), eq(schema.projectLinks.projectId, projectId)));
  });
}

const SizeInput = z.object({ projectId: ID, linkId: ID, size: z.number().int().refine(isSize) });

/** How large a product is drawn on the board (founder, 30 Dec 2026). Layout only, so the card's timeline isn't touched. */
export async function resizeTile(input: z.input<typeof SizeInput>): Promise<BoardResult> {
  const d = SizeInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { projectId, linkId } = d.data;
  return onBoard(projectId, "canEdit", async (tx) => {
    await loadLink(tx, projectId, linkId);
    await tx.update(schema.projectLinks).set({ boardSize: asSize(d.data.size) }).where(and(eq(schema.projectLinks.id, linkId), eq(schema.projectLinks.projectId, projectId)));
  });
}

const AsideInput = z.object({ projectId: ID, linkId: ID });

/**
 * The studio's own "not this one" while narrowing down: the product leaves the board for the project archive,
 * where it is kept with its history and can be put back. Products the client has approved stay where they are.
 */
export async function setAside(input: z.input<typeof AsideInput>): Promise<BoardResult> {
  const d = AsideInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const { projectId, linkId } = d.data;
  const s = await requireSession();
  if (!(await can(s, "capture", "canEdit"))) return { ok: false, error: "You don't have permission to set products aside. Ask your studio admin." };
  try {
    await withTenantContext(s.firm.id, async (tx) => {
      const [p] = await tx.select({ status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
      if (!p) throw new Refused(MSG.missing);
      if (p.status === "completed") throw new Refused(MSG.archived);
      const done = await setAsideLink(tx, s, projectId, linkId);
      if (done === "approved") throw new Refused("This one is ready to order, so it stays. Take that back first.");
      if (done === "missing") throw new Refused(MSG.missing);
      await touch(tx, projectId);
    });
    return { ok: true };
  } catch (e) {
    if (e instanceof Refused) return { ok: false, error: e.message };
    console.error("board: set aside failed", e);
    return { ok: false, error: MSG.failed };
  }
}


/* ---------- seeing each other's changes ---------- */

export type FreshBoard = { ok: true; zones: Frame[]; items: Item[]; placements: Placement[] } | { ok: false };

/** The board as it is now, for a board that has been open a while. Read-only. */
export async function freshBoard(input: { projectId: string }): Promise<FreshBoard> {
  const id = ID.safeParse(input?.projectId);
  if (!id.success) return { ok: false };
  const s = await requireSession();
  const perms = await getPermissions(s);
  try {
    const data = await withTenantContext(s.firm.id, (tx) => loadBoard(tx, id.data, perms));
    return data ? { ok: true, zones: data.zones, items: data.items, placements: data.placements } : { ok: false };
  } catch (e) {
    console.error("board: refresh failed", e instanceof Error ? e.message : e);
    return { ok: false };
  }
}

const ProjectNameInput = z.object({ projectId: ID, name: z.string().trim().min(2).max(160) });

/**
 * The project's name, typed in the board's header. A project started by dropping pictures on the first screen
 * has no name yet, so this is where it gets one. Like the project's details, anyone in the studio may set it.
 */
export async function nameProject(input: z.input<typeof ProjectNameInput>): Promise<BoardResult> {
  const d = ProjectNameInput.safeParse(input);
  if (!d.success) return { ok: false, error: "A project's name needs at least two letters." };
  const s = await requireSession();
  try {
    const state = await withTenantContext(s.firm.id, async (tx) => {
      const [p] = await tx.select({ status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.id, d.data.projectId));
      if (!p) return "missing" as const;
      if (p.status === "completed") return "archived" as const;
      await tx.update(schema.projects).set({ name: d.data.name, updatedAt: new Date() }).where(eq(schema.projects.id, d.data.projectId));
      return "ok" as const;
    });
    if (state !== "ok") return { ok: false, error: MSG[state] };
  } catch (e) {
    console.error("nameProject failed", e);
    return { ok: false, error: MSG.failed };
  }
  revalidatePath("/app");
  return { ok: true };
}
