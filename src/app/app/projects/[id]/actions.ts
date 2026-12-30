"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, count, eq, inArray, max, sql } from "drizzle-orm";
import { z } from "zod";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { can } from "@/lib/access";
import { NEXT_STATUS, type ProjectStatus } from "@/lib/projects";
import { LIVE_LINK } from "@/lib/project-archive";
import type { Action } from "@/lib/permissions";
import { NEW_H, NEW_W, drawnRect, sizesOf, freeSpot, gridSlot, type Rect } from "@/lib/board-geometry";

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];
const UUID = z.string().uuid();
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const go = (id: string, q = "") => redirect(`/app/projects/${id}${q}`);

/** Splits "Hall, Study" or one-per-line input into names, ignoring case-only repeats. */
function uniqueNames(raw: string) {
  const seen = new Set<string>();
  return raw.split(/[\n,]/).map((n) => n.trim().slice(0, 120)).filter((n) => {
    const k = n.toLowerCase();
    if (!n || seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, 50);
}

/** The project's area frames as the board draws them, grown to fit the products on the board. */
async function boardRects(tx: Tx, projectId: string): Promise<Rect[]> {
  const frames = await tx.select({
    id: schema.zones.id, name: schema.zones.name, x: schema.zones.canvasX, y: schema.zones.canvasY, w: schema.zones.canvasWidth, h: schema.zones.canvasHeight,
  }).from(schema.zones).where(eq(schema.zones.projectId, projectId));
  const placements = await tx.select({
    id: schema.projectLinkZones.id, linkId: schema.projectLinkZones.projectLinkId, zoneId: schema.projectLinkZones.zoneId,
    x: schema.projectLinkZones.canvasX, y: schema.projectLinkZones.canvasY, size: schema.projectLinks.boardSize,
  }).from(schema.projectLinkZones)
    .innerJoin(schema.projectLinks, eq(schema.projectLinks.id, schema.projectLinkZones.projectLinkId))
    .where(and(eq(schema.projectLinkZones.projectId, projectId), inArray(schema.projectLinks.linkStatus, [...LIVE_LINK])))
    .orderBy(schema.projectLinkZones.id);
  const sizeOf = sizesOf(placements);
  return frames.map((f) => drawnRect(f, placements, sizeOf));
}

/** Loads the project inside the tenant transaction; RLS makes other firms' ids invisible. */
async function project(tx: Tx, id: string) {
  const [p] = await tx.select().from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
  return p ?? null;
}

/** Zone changes need the zones module permission and a project that isn't completed (spec 5.2, 5.4). */
async function zoneGuard(form: FormData, action: Action) {
  const s = await requireSession();
  const projectId = UUID.parse(str(form, "projectId"));
  if (!(await can(s, "zones", action))) go(projectId, "?error=permission");
  return { s, projectId };
}

export async function changeStatus(form: FormData) {
  const { firm } = await requireSession();
  const projectId = UUID.parse(str(form, "projectId"));
  const to = str(form, "to") as ProjectStatus;
  const ok = await withTenantContext(firm.id, async (tx) => {
    const p = await project(tx, projectId);
    if (!p || !NEXT_STATUS[p.status].includes(to)) return false;
    await tx.update(schema.projects).set({
      status: to, completedAt: to === "completed" ? new Date() : null, updatedAt: new Date(),
    }).where(eq(schema.projects.id, projectId));
    return true;
  });
  revalidatePath("/app");
  go(projectId, ok ? "?ok=status" : "?error=status");
}

export async function updateDetails(form: FormData) {
  const { firm } = await requireSession();
  const projectId = UUID.parse(str(form, "projectId"));
  const d = z.object({
    name: z.string().trim().min(2).max(160),
    clientName: z.string().trim().max(160).transform((v) => v || null),
    description: z.string().trim().max(2000).transform((v) => v || null),
    currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  }).safeParse({ name: str(form, "name"), clientName: str(form, "clientName"), description: str(form, "description"), currency: str(form, "currency") });
  if (!d.success) go(projectId, "?error=details");
  const locked = await withTenantContext(firm.id, async (tx) => {
    const p = await project(tx, projectId);
    if (!p || p.status === "completed") return true;
    await tx.update(schema.projects).set({
      name: d.data!.name, clientName: d.data!.clientName, description: d.data!.description,
      defaultCurrency: d.data!.currency, updatedAt: new Date(),
    }).where(eq(schema.projects.id, projectId));
    return false;
  });
  revalidatePath("/app");
  go(projectId, locked ? "?error=archived" : "?ok=details");
}

export async function addZone(form: FormData) {
  const { s, projectId } = await zoneGuard(form, "canCreate");
  const names = uniqueNames(str(form, "name"));
  if (!names.length) go(projectId, "?error=zone");
  const result = await withTenantContext(s.firm.id, async (tx) => {
    const p = await project(tx, projectId);
    if (!p) return "missing";
    if (p.status === "completed") return "archived";
    const existing = await tx.select({ name: schema.zones.name }).from(schema.zones).where(eq(schema.zones.projectId, projectId));
    const taken = new Set(existing.map((z) => z.name.toLowerCase()));
    const fresh = names.filter((n) => !taken.has(n.toLowerCase()));
    if (!fresh.length) return "duplicate";
    const [{ top }] = await tx.select({ top: max(schema.zones.sortOrder) }).from(schema.zones).where(eq(schema.zones.projectId, projectId));
    const start = (top ?? -1) + 1;
    // New frames take the next tidy grid slot, or the nearest free spot if the board has been rearranged.
    const rects = await boardRects(tx, projectId);
    await tx.insert(schema.zones).values(fresh.map((name, i) => {
      const slot = gridSlot(start + i);
      const spot = freeSpot(rects, { x: slot.x + NEW_W / 2, y: slot.y + NEW_H / 2 });
      rects.push({ ...spot, w: NEW_W, h: NEW_H });
      return { firmId: s.firm.id, projectId, name, sortOrder: start + i, canvasX: spot.x, canvasY: spot.y };
    }));
    await tx.update(schema.projects).set({ updatedAt: new Date() }).where(eq(schema.projects.id, projectId));
    return "ok";
  });
  go(projectId, result === "ok" ? "?ok=zone" : `?error=${result === "missing" ? "zone" : result}`);
}

export async function renameZone(form: FormData) {
  const { s, projectId } = await zoneGuard(form, "canEdit");
  const zoneId = UUID.parse(str(form, "zoneId"));
  const name = str(form, "name").slice(0, 120);
  if (!name) go(projectId, "?error=zone");
  const result = await withTenantContext(s.firm.id, async (tx) => {
    const p = await project(tx, projectId);
    if (!p || p.status === "completed") return "archived";
    const clash = await tx.select({ id: schema.zones.id }).from(schema.zones).where(and(
      eq(schema.zones.projectId, projectId), sql`lower(${schema.zones.name}) = lower(${name})`, sql`${schema.zones.id} <> ${zoneId}`,
    )).limit(1);
    if (clash.length) return "duplicate";
    await tx.update(schema.zones).set({ name, updatedAt: new Date() })
      .where(and(eq(schema.zones.id, zoneId), eq(schema.zones.projectId, projectId)));
    return "ok";
  });
  go(projectId, result === "ok" ? "?ok=zone" : `?error=${result}`);
}

export async function moveZone(form: FormData) {
  const { s, projectId } = await zoneGuard(form, "canEdit");
  const zoneId = UUID.parse(str(form, "zoneId"));
  const dir = str(form, "dir") === "up" ? -1 : 1;
  await withTenantContext(s.firm.id, async (tx) => {
    const p = await project(tx, projectId);
    if (!p || p.status === "completed") return;
    const list = await tx.select({ id: schema.zones.id }).from(schema.zones)
      .where(eq(schema.zones.projectId, projectId)).orderBy(schema.zones.sortOrder, schema.zones.createdAt);
    const i = list.findIndex((z) => z.id === zoneId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    for (const [k, z] of list.entries()) await tx.update(schema.zones).set({ sortOrder: k }).where(eq(schema.zones.id, z.id));
  });
  go(projectId);
}

/** Only an empty room can be deleted (spec 5.2: "Delete empty zone"). */
export async function deleteZone(form: FormData) {
  const { s, projectId } = await zoneGuard(form, "canDelete");
  const zoneId = UUID.parse(str(form, "zoneId"));
  const result = await withTenantContext(s.firm.id, async (tx) => {
    const p = await project(tx, projectId);
    if (!p || p.status === "completed") return "archived";
    // Only products still in play hold an area; declined or replaced ones in the project archive don't.
    const [{ n }] = await tx.select({ n: count() }).from(schema.projectLinkZones)
      .innerJoin(schema.projectLinks, eq(schema.projectLinks.id, schema.projectLinkZones.projectLinkId))
      .where(and(eq(schema.projectLinkZones.zoneId, zoneId), inArray(schema.projectLinks.linkStatus, [...LIVE_LINK])));
    if (n > 0) return "notempty";
    await tx.delete(schema.zones).where(and(eq(schema.zones.id, zoneId), eq(schema.zones.projectId, projectId)));
    return "ok";
  });
  go(projectId, result === "ok" ? "?ok=zonedeleted" : `?error=${result}`);
}

export async function addTeamMember(form: FormData) {
  const { user, firm } = await requireSession();
  const projectId = UUID.parse(str(form, "projectId"));
  const userId = UUID.parse(str(form, "userId"));
  const role = z.enum(["design_lead", "procurement_controller", "presenter"]).parse(str(form, "role"));
  await withTenantContext(firm.id, async (tx) => {
    const p = await project(tx, projectId);
    const [u] = await tx.select({ status: schema.users.status }).from(schema.users).where(eq(schema.users.id, userId));
    if (!p || !u || u.status === "revoked") return;
    await tx.insert(schema.projectTeamMembers).values({ firmId: firm.id, projectId, userId, projectRole: role, assignedBy: user.id })
      .onConflictDoNothing();
  });
  go(projectId, "?ok=team");
}

export async function removeTeamMember(form: FormData) {
  const { firm } = await requireSession();
  const projectId = UUID.parse(str(form, "projectId"));
  const memberId = UUID.parse(str(form, "memberId"));
  await withTenantContext(firm.id, (tx) => tx.delete(schema.projectTeamMembers)
    .where(and(eq(schema.projectTeamMembers.id, memberId), eq(schema.projectTeamMembers.projectId, projectId))));
  go(projectId, "?ok=team");
}

/**
 * Spec 3.2 / OD-07: moving forward past "completed" creates a brand-new project with a
 * "Related projects" link on both sides. Nothing is copied except the name and client.
 */
export async function startNextPhase(form: FormData) {
  const { user, firm } = await requireSession();
  const projectId = UUID.parse(str(form, "projectId"));
  const newId = await withTenantContext(firm.id, async (tx) => {
    const p = await project(tx, projectId);
    if (!p || p.status !== "completed") return null;
    const [{ top }] = await tx.select({
      top: sql<number>`coalesce(max(nullif(regexp_replace(${schema.projects.projectCode}, '\\D', '', 'g'), '')::int), 0)`,
    }).from(schema.projects);
    const [n] = await tx.insert(schema.projects).values({
      firmId: firm.id, projectCode: `PRJ-${String(Number(top) + 1).padStart(3, "0")}`,
      name: `${p.name} (next phase)`, clientName: p.clientName, defaultCurrency: p.defaultCurrency,
      relatedProjectIds: [p.id], createdBy: user.id,
    }).returning({ id: schema.projects.id });
    await tx.update(schema.projects).set({ relatedProjectIds: [...p.relatedProjectIds, n.id] }).where(eq(schema.projects.id, p.id));
    await tx.insert(schema.projectTeamMembers).values({ firmId: firm.id, projectId: n.id, userId: user.id, projectRole: "design_lead", assignedBy: user.id });
    return n.id;
  });
  revalidatePath("/app");
  if (!newId) go(projectId, "?error=status");
  redirect(`/app/projects/${newId}?ok=phase`);
}

