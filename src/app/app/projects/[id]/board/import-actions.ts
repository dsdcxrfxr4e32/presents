"use server";
import { SHEET_IMPORT } from "@/lib/sheet-switch";
import { and, desc, eq, inArray, isNull, max, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { z } from "zod";
import { withTenantContext, schema } from "@/db";
import { getPermissions } from "@/lib/access";
import { FRAME_GAP, heightFor, sizeFor, type Rect } from "@/lib/board-geometry";
import { linkCard, logCard } from "@/lib/cards";
import { IMAGE_TYPES } from "@/lib/capture/fetch";
import { LIVE_LINK } from "@/lib/project-archive";
import { requireSession } from "@/lib/session";
import { CHECKS, lineKey } from "@/lib/sheet-map";
import { storeImage } from "@/lib/storage";

/**
 * Bringing in a studio's own sheet (founder, 22 Dec 2026: studios already keep every project in Excel; the app
 * adds a layer to how they work today). The browser reads the file; these actions take the lines it found, one
 * product at a time, so a sheet of several hundred lines comes in steadily and a line that fails stops nothing.
 */

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

const ID = z.string().uuid();
const MONEY = z.string().regex(/^\d{1,12}\.\d{2}$/);
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const UNSORTED = { name: "Unsorted", slug: "unsorted" };

const MSG = {
  permission: "You don't have permission to add products. Ask your studio admin.",
  project: "This project can't take new products. It may be completed or no longer exist.",
  invalid: "That couldn't be read. Try again.",
  failed: "That couldn't be brought in. Try again.",
} as const;

const key = (name: string) => name.replace(/\s+/g, " ").trim().toLowerCase();

const PrepareInput = z.object({
  projectId: ID,
  /** Each area the sheet names, with how many of its lines go there, so a new area is drawn large enough for them. */
  areas: z.array(z.object({ name: z.string().trim().min(1).max(80), count: z.number().int().min(0).max(5000) })).max(80),
  suppliers: z.array(z.string().trim().min(1).max(120)).max(400),
});
const SHEET_OFF = "Bringing in a sheet is switched off for now.";

export type PrepareResult =
  /**
   * `areas`: area ids by name in lower case. An area the person may not create is simply missing, and its lines come in without one.
   * `have`: what is on the project's list already, as `lineKey(name, link)`, so dropping the same sheet twice adds nothing twice.
   * `at`: the moment the sheet started coming in. Each line is dated a millisecond after the one above it, so the list keeps the sheet's order.
   */
  | { ok: true; areas: Record<string, string>; have: string[]; at: number; note?: string }
  | { ok: false; error: string };

/** Before the lines: the areas and suppliers the sheet names are found or made once, so the lines can come in side by side. */
export async function prepareImport(input: z.input<typeof PrepareInput>): Promise<PrepareResult> {
  if (!SHEET_IMPORT) return { ok: false, error: SHEET_OFF };
  const d = PrepareInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.capture.canCreate) return { ok: false, error: MSG.permission };
  const { projectId } = d.data;
  try {
    return await withTenantContext(s.firm.id, async (tx): Promise<PrepareResult> => {
      const [p] = await tx.select({ status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1).for("update");
      if (!p || p.status === "completed") return { ok: false, error: MSG.project };

      const Z = schema.zones;
      const zones = await tx.select({ id: Z.id, name: Z.name, x: Z.canvasX, y: Z.canvasY, w: Z.canvasWidth, h: Z.canvasHeight }).from(Z).where(eq(Z.projectId, projectId));
      const areas: Record<string, string> = Object.fromEntries(zones.map((z) => [key(z.name), z.id]));
      const coming = new Map<string, { name: string; count: number }>();
      for (const a of d.data.areas) {
        const k = key(a.name), old = coming.get(k);
        coming.set(k, { name: old?.name ?? a.name.replace(/\s+/g, " ").trim(), count: (old?.count ?? 0) + a.count });
      }
      const wanted = [...coming.entries()].filter(([k]) => !areas[k]);
      let note: string | undefined;
      if (wanted.length && !perms.zones.canCreate) note = "You can't add areas to this project, so lines for new areas come in without one.";
      else if (wanted.length) {
        // The areas the project has, as tall as they will be drawn once their new lines are in. The new areas go in
        // rows under them, each large enough for its own lines, so nothing on the canvas covers anything else.
        const LZ = schema.projectLinkZones, PL = schema.projectLinks;
        const held = new Map<string, number[]>();
        for (const r of await tx.select({ zoneId: LZ.zoneId, size: PL.boardSize }).from(LZ).innerJoin(PL, eq(PL.id, LZ.projectLinkId))
          .where(and(eq(LZ.projectId, projectId), inArray(PL.linkStatus, [...LIVE_LINK]))).orderBy(LZ.canvasX, LZ.id)) held.set(r.zoneId, [...(held.get(r.zoneId) ?? []), r.size]);
        const rects: Rect[] = zones.map((z) => ({ x: z.x, y: z.y, w: z.w, h: Math.max(z.h, heightFor(z.w, [...(held.get(z.id) ?? []), ...new Array<number>(coming.get(key(z.name))?.count ?? 0).fill(1)])) }));
        const left = rects.length ? Math.min(...rects.map((r) => r.x)) : 0;
        let x = left, y = rects.length ? Math.max(...rects.map((r) => r.y + r.h)) + FRAME_GAP : 0, rowH = 0;
        const [{ top }] = await tx.select({ top: max(Z.sortOrder) }).from(Z).where(eq(Z.projectId, projectId));
        let n = top ?? -1;
        for (const [k, a] of wanted) {
          const size = sizeFor(a.count);
          if (x > left && x + size.w - left > 2600) { x = left; y += rowH + FRAME_GAP; rowH = 0; }
          const [z] = await tx.insert(Z).values({ id: uuidv7(), firmId: s.firm.id, projectId, name: a.name, sortOrder: ++n, canvasX: Math.round(x), canvasY: Math.round(y), canvasWidth: size.w, canvasHeight: size.h }).returning({ id: Z.id });
          areas[k] = z.id;
          x += size.w + FRAME_GAP; rowH = Math.max(rowH, size.h);
        }
      }

      const S = schema.suppliers;
      const names = [...new Map(d.data.suppliers.map((n) => [key(n), n.replace(/\s+/g, " ").trim()])).entries()];
      if (names.length) {
        const have = new Set((await tx.select({ name: S.name }).from(S).where(isNull(S.deletedAt))).map((r) => key(r.name)));
        const fresh = names.filter(([k]) => !have.has(k));
        if (fresh.length) await tx.insert(S).values(fresh.map(([, name]) => ({ firmId: s.firm.id, name, createdBy: s.user.id })));
      }
      const L = schema.projectLinks, C = schema.productCards;
      const lines = await tx.select({ title: L.snapshotTitle, link: C.sourceUrl }).from(L).innerJoin(C, eq(C.id, L.productCardId))
        .where(and(eq(L.projectId, projectId), inArray(L.linkStatus, [...LIVE_LINK])));
      await tx.update(schema.projects).set({ updatedAt: new Date() }).where(eq(schema.projects.id, projectId));
      return { ok: true, areas, have: lines.map((l) => lineKey(l.title, l.link)), at: Date.now(), note };
    });
  } catch (e) {
    console.error("board: preparing a sheet failed", e instanceof Error ? e.message : e);
    return { ok: false, error: MSG.failed };
  }
}

const LineInput = z.object({
  name: z.string().trim().min(1).max(200),
  price: MONEY.nullable(), roughPct: z.number().gt(0).max(100).nullable(),
  link: z.string().url().max(2000).regex(/^https?:\/\//i).nullable(),
  notes: z.string().max(2000).nullable(),
  supplier: z.string().trim().max(120).nullable(),
  quantity: z.string().regex(/^\d{1,7}\.\d{2}$/).nullable(),
  client: z.enum(["yes", "no"]).nullable(),
  cost: MONEY.nullable(),
  check: z.array(z.enum(CHECKS)).max(CHECKS.length),
});

export type LineResult =
  | { ok: true }
  | { ok: false; error: string };

async function unsortedGroup(tx: Tx, firmId: string) {
  const G = schema.selectionGroups;
  await tx.insert(G).values({ firmId, name: UNSORTED.name, slug: UNSORTED.slug, isSystemDefault: true, sortOrder: 999 }).onConflictDoNothing();
  const [g] = await tx.select({ id: G.id }).from(G).where(eq(G.slug, UNSORTED.slug)).limit(1);
  return g;
}

/**
 * One line of the sheet becomes one product of the project, with its area, price, link, note, supplier, quantity and
 * what the client said, and with the parts to check marked. The picture that sat on the row comes along, already shrunk.
 * A product the library already has under the same web link is used again instead of being made twice.
 */
export async function importLine(form: FormData): Promise<LineResult> {
  if (!SHEET_IMPORT) return { ok: false, error: SHEET_OFF };
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.capture.canCreate) return { ok: false, error: MSG.permission };
  const pid = ID.safeParse(form.get("projectId"));
  let raw: unknown;
  try { raw = JSON.parse(String(form.get("line") ?? "")); } catch { raw = null; }
  const d = LineInput.safeParse(raw);
  if (!pid.success || !d.success) return { ok: false, error: MSG.invalid };
  const projectId = pid.data, line = d.data;
  const zid = ID.safeParse(form.get("zoneId"));
  const zoneId = zid.success && perms.zones.canEdit ? zid.data : null;
  const at = Number(form.get("at"));
  const linkedAt = Number.isFinite(at) && Math.abs(Date.now() - at) < 6 * 3600_000 ? new Date(at) : null;
  const photo = form.get("photo");
  const hasPhoto = photo instanceof File && photo.size > 0 && photo.size <= 3_500_000 && PHOTO_TYPES.includes(photo.type);

  try {
    const cardId = uuidv7();
    const imageUrl = hasPhoto
      ? await storeImage(`firms/${s.firm.id}/cards/${cardId}/${uuidv7()}.${IMAGE_TYPES[photo.type] ?? "jpg"}`, new Uint8Array(await photo.arrayBuffer()), photo.type)
      : null;

    return await withTenantContext(s.firm.id, async (tx): Promise<LineResult> => {
      const C = schema.productCards, L = schema.projectLinks, S = schema.suppliers;
      let supplierId: string | null = null;
      if (line.supplier) {
        const [found] = await tx.select({ id: S.id }).from(S).where(and(isNull(S.deletedAt), sql`lower(${S.name}) = lower(${line.supplier})`)).limit(1);
        supplierId = found?.id ?? (await tx.insert(S).values({ firmId: s.firm.id, name: line.supplier, createdBy: s.user.id }).returning({ id: S.id }))[0].id;
      }
      const cost = perms.quotes.canView ? line.cost : null;

      // The library's own product for this web page, when it has one.
      let [card] = line.link ? await tx.select().from(C).where(and(eq(C.sourceUrl, line.link), eq(C.status, "active"))).orderBy(desc(C.createdAt)).limit(1) : [];
      // A second line of the sheet under the same web link is its own product: the list keeps both lines apart.
      if (card) {
        const [here] = await tx.select({ id: L.id }).from(L).where(and(eq(L.projectId, projectId), eq(L.productCardId, card.id), inArray(L.linkStatus, [...LIVE_LINK]))).limit(1);
        if (here) card = undefined as unknown as typeof card;
      }
      const reused = Boolean(card);
      if (!card) {
        const group = await unsortedGroup(tx, s.firm.id);
        [card] = await tx.insert(C).values({
          id: cardId, firmId: s.firm.id, title: line.name, selectionGroupId: group.id, currency: s.firm.defaultCurrency,
          primaryImageBlobUrl: imageUrl, supplierId, sourceUrl: line.link, tradePrice: cost, createdBy: s.user.id,
        }).returning();
        await logCard(tx, s, card.id, "created", projectId, { photos: imageUrl ? 1 : 0, dropped: "sheet" });
      }

      const outcome = await linkCard(tx, s, card, projectId, zoneId ? [zoneId] : [], line.quantity ?? "1.00");
      if (outcome !== "linked") return { ok: false, error: outcome === "card_archived" ? "That product is in the Library Archive. Restore it to the library first." : MSG.project };
      const [link] = await tx.select({ id: L.id }).from(L).where(and(eq(L.projectId, projectId), eq(L.productCardId, card.id))).orderBy(desc(L.linkedAt), desc(L.id)).limit(1);

      // The line is this project's own: its name, price and note are the sheet's, whatever the library says.
      await tx.update(L).set({
        snapshotTitle: line.name, notes: line.notes, checkFields: line.check,
        ...(linkedAt ? { linkedAt } : {}),
        ...(supplierId ? { snapshotSupplierId: supplierId } : {}),
        ...(cost ? { snapshotTradePrice: cost } : {}),
        ...(line.price ? { snapshotClientPrice: line.price, pricingFormulaType: "custom" as const, pricingFormulaValue: null, isCustomPrice: true, priceRoughPct: line.roughPct != null ? line.roughPct.toFixed(2) : null } : {}),
        ...(reused && imageUrl ? { snapshotImageBlobUrl: imageUrl } : {}),
      }).where(eq(L.id, link.id));

      if (line.client && perms.presentations.canEdit) {
        await tx.insert(schema.itemFlags).values({
          firmId: s.firm.id, projectId, projectLinkId: link.id, kind: line.client === "yes" ? "client_yes" : "client_no",
          via: "studio", presentationId: null, actorUserId: s.user.id, actorLabel: s.user.fullName,
        });
      }
      return { ok: true };
    });
  } catch (e) {
    console.error("board: a sheet line failed", e instanceof Error ? e.message : e);
    return { ok: false, error: MSG.failed };
  }
}

const SeenInput = z.object({ projectId: ID, linkId: ID, field: z.enum(CHECKS) });

/** She looked at a marked cell and it is right: the mark goes. */
export async function clearCheck(input: z.input<typeof SeenInput>): Promise<{ ok: true; checks: string[] } | { ok: false; error: string }> {
  const d = SeenInput.safeParse(input);
  if (!d.success) return { ok: false, error: MSG.invalid };
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.capture.canEdit) return { ok: false, error: "You don't have permission to change this. Ask your studio admin." };
  try {
    return await withTenantContext(s.firm.id, async (tx) => {
      const L = schema.projectLinks;
      const [l] = await tx.select({ checks: L.checkFields }).from(L).where(and(eq(L.id, d.data.linkId), eq(L.projectId, d.data.projectId))).limit(1).for("update");
      if (!l) return { ok: false as const, error: "That product is no longer on this project. Reload the board." };
      const checks = l.checks.filter((f) => f !== d.data.field);
      await tx.update(L).set({ checkFields: checks }).where(eq(L.id, d.data.linkId));
      return { ok: true as const, checks };
    });
  } catch (e) {
    console.error("board: clearing a check failed", e instanceof Error ? e.message : e);
    return { ok: false, error: MSG.failed };
  }
}
