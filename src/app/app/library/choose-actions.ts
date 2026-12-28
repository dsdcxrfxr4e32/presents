"use server";
import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { getPermissions } from "@/lib/access";
import { removeStored } from "@/lib/storage";
import { neverUsedWhere } from "@/lib/unused";
import { linkCard } from "@/lib/cards";

/**
 * Several products chosen in the Library at once (founder, 27 Dec 2026: "ability to select more than one and add a
 * delete button"). Delete is the admin's and asks once on the page. A product that is on a project, or was ever shown
 * to a client, quoted or put on a list of agreed products, is never deleted: it moves to the Library Archive, so past work keeps its record.
 */
const IDS = z.array(z.string().uuid()).min(1).max(150);
const c = schema.productCards;
type S = Awaited<ReturnType<typeof requireSession>>;
const logRow = (s: S, cardId: string) => ({
  firmId: s.firm.id, productCardId: cardId, eventType: "archived" as const,
  actorType: "user", actorUserId: s.user.id, actorLabel: s.user.fullName, metadata: {},
});

export type ManyResult = { ok: true; deleted: number; archived: number } | { ok: false; error: string };

export async function archiveMany(ids: string[]): Promise<ManyResult> {
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.capture.canDelete) return { ok: false, error: "You can't move products to the Library Archive." };
  const d = IDS.safeParse(ids);
  if (!d.success) return { ok: false, error: "Choose the products again." };
  const moved = await withTenantContext(s.firm.id, async (tx) => {
    const rows = await tx.update(c).set({ status: "archived", archivedAt: new Date(), archivedBy: s.user.id, updatedAt: new Date() })
      .where(and(inArray(c.id, d.data), eq(c.status, "active"))).returning({ id: c.id });
    if (rows.length) await tx.insert(schema.cardActivityLogs).values(rows.map((r) => logRow(s, r.id)));
    return rows.length;
  });
  revalidatePath("/app/library");
  return { ok: true, deleted: 0, archived: moved };
}

/** "Move back to the Library" for products chosen in the Library Archive (founder, 27 Dec 2026). */
export async function restoreMany(ids: string[]): Promise<ManyResult> {
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.capture.canDelete) return { ok: false, error: "You can't move products out of the Library Archive." };
  const d = IDS.safeParse(ids);
  if (!d.success) return { ok: false, error: "Choose the products again." };
  const moved = await withTenantContext(s.firm.id, async (tx) => {
    const rows = await tx.update(c).set({ status: "active", archivedAt: null, archivedBy: null, updatedAt: new Date() })
      .where(and(inArray(c.id, d.data), eq(c.status, "archived"))).returning({ id: c.id });
    if (rows.length) await tx.insert(schema.cardActivityLogs).values(rows.map((r) => ({ ...logRow(s, r.id), eventType: "restored" as const })));
    return rows.length;
  });
  revalidatePath("/app/library");
  return { ok: true, deleted: 0, archived: moved };
}

/** Before the delete warning: how many of the chosen products can really go, and how many a project has used. */
export async function countDeletable(ids: string[]): Promise<{ free: number; used: number } | null> {
  const s = await requireSession();
  if (s.user.role !== "admin") return null;
  const d = IDS.safeParse(ids);
  if (!d.success) return null;
  const free = await withTenantContext(s.firm.id, (tx) => tx.select({ id: c.id }).from(c).where(and(inArray(c.id, d.data), neverUsedWhere())));
  return { free: free.length, used: d.data.length - free.length };
}

export async function deleteMany(ids: string[]): Promise<ManyResult> {
  const s = await requireSession();
  if (s.user.role !== "admin") return { ok: false, error: "Only the studio's admin can delete products." };
  const d = IDS.safeParse(ids);
  if (!d.success) return { ok: false, error: "Choose the products again." };
  const out = await withTenantContext(s.firm.id, async (tx) => {
    const free = await tx.select({ id: c.id, cover: c.primaryImageBlobUrl, gallery: c.galleryImageBlobUrls })
      .from(c).where(and(inArray(c.id, d.data), neverUsedWhere()));
    const freeIds = free.map((f) => f.id);
    if (freeIds.length) {
      await tx.delete(schema.cardActivityLogs).where(inArray(schema.cardActivityLogs.productCardId, freeIds));
      await tx.delete(c).where(inArray(c.id, freeIds));
    }
    const rest = d.data.filter((id) => !freeIds.includes(id));
    const kept = rest.length
      ? await tx.update(c).set({ status: "archived", archivedAt: new Date(), archivedBy: s.user.id, updatedAt: new Date() })
        .where(and(inArray(c.id, rest), eq(c.status, "active"))).returning({ id: c.id })
      : [];
    if (kept.length) await tx.insert(schema.cardActivityLogs).values(kept.map((r) => logRow(s, r.id)));
    // Products already in the archive that are used somewhere simply stay there.
    return { photos: free.flatMap((f) => [f.cover, ...f.gallery]).filter((u): u is string => !!u), deleted: freeIds.length, archived: rest.length };
  }).catch((e) => { console.error("[library] delete many failed", e instanceof Error ? e.message : e); return null; });
  if (!out) return { ok: false, error: "Nothing was deleted. Try again." };
  // Only after the products are really gone; a photo that can't be removed just stays behind unused.
  await Promise.all(out.photos.map((u) => removeStored(u)));
  revalidatePath("/app/library");
  return { ok: true, deleted: out.deleted, archived: out.archived };
}

export type AddResult = { ok: true; added: number; already: number; project: string } | { ok: false; error: string };

/**
 * "Add to a project" for the chosen products (founder, 27 Dec 2026: "give the option to import to a project"). They arrive
 * on the project's board outside the areas, one piece each; a product the project already has is left as it is.
 */
export async function addManyToProject(ids: string[], projectId: string): Promise<AddResult> {
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.capture.canCreate) return { ok: false, error: "You can't add products to a project." };
  const d = IDS.safeParse(ids);
  if (!d.success || !z.string().uuid().safeParse(projectId).success) return { ok: false, error: "Choose the products again." };
  const out = await withTenantContext(s.firm.id, async (tx) => {
    const [project] = await tx.select({ name: schema.projects.name, status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
    if (!project || project.status === "completed") return null;
    const cards = await tx.select().from(c).where(and(inArray(c.id, d.data), eq(c.status, "active")));
    const has = new Set((await tx.select({ id: schema.projectLinks.productCardId }).from(schema.projectLinks)
      .where(and(eq(schema.projectLinks.projectId, projectId), inArray(schema.projectLinks.productCardId, d.data)))).map((r) => r.id));
    let added = 0;
    // In the order she sees them on the page.
    for (const id of d.data) {
      const card = cards.find((x) => x.id === id);
      if (!card || has.has(id)) continue;
      if ((await linkCard(tx, s, card, projectId, [], "1")) === "linked") added++;
    }
    return { added, already: has.size, project: project.name };
  });
  if (!out) return { ok: false, error: "This project is finished or no longer there." };
  revalidatePath("/app/library");
  revalidatePath(`/app/projects/${projectId}`, "layout");
  return { ok: true, ...out };
}
