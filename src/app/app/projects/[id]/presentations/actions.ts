"use server";
import { redirect } from "next/navigation";
import { and, asc, eq, inArray } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { z } from "zod";
import { approve, setAsideMany } from "../board/select-actions";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { can } from "@/lib/access";
import { logCard } from "@/lib/cards";
import { randomToken } from "@/lib/crypto";
import { brandingOf, presentationTitle } from "@/lib/presentations";

const UUID = z.string().uuid();
/** Rejected and substituted products live in the project archive, so they can't be presented again from here. */
const PRESENTABLE = ["dump", "active", "approved"] as const;

const CreateInput = z.object({
  description: z.string().trim().min(1).max(120),
  linkIds: z.array(UUID).min(1).max(300),
  days: z.coerce.number().int().min(0).max(90),
  hours: z.coerce.number().int().min(0).max(23),
  localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

/** The presentation is dated by the designer's own calendar, as long as that is within a day of the server's. */
function dayOf(local: string | undefined): string {
  const utc = new Date().toISOString().slice(0, 10);
  if (!local) return utc;
  return Math.abs(Date.parse(`${local}T00:00:00Z`) - Date.parse(`${utc}T00:00:00Z`)) <= 86_400_000 ? local : utc;
}

/**
 * Spec 4.7 step 1: freezes the chosen products into a client-safe presentation (no supplier, source link,
 * trade price or designer notes), snapshots the studio's branding, and opens a share link for days and hours (OD-21).
 */
export async function createPresentation(form: FormData) {
  const s = await requireSession();
  const projectId = String(form.get("projectId") ?? "");
  if (!UUID.safeParse(projectId).success) redirect("/app");
  const base = `/app/projects/${projectId}/presentations`;
  if (!(await can(s, "presentations", "canCreate"))) redirect(`${base}/new?error=permission`);

  const d = CreateInput.safeParse({
    description: form.get("description"), linkIds: [...new Set(form.getAll("linkIds").map(String))],
    days: form.get("days"), hours: form.get("hours"), localDate: form.get("localDate") || undefined,
  });
  if (!d.success) {
    const field = d.error.issues[0]?.path[0];
    redirect(`${base}/new?error=${field === "description" ? "description" : field === "linkIds" ? "products" : "expiry"}`);
  }
  const { description, linkIds, days, hours } = d.data;
  if (days * 24 + hours < 1) redirect(`${base}/new?error=expiry`);

  const result = await withTenantContext(s.firm.id, async (tx) => {
    const [p] = await tx.select({ status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
    if (!p) return { error: "missing" } as const;
    if (p.status === "completed") return { error: "archived" } as const;

    const rows = await tx.select({
      link: schema.projectLinks, gallery: schema.productCards.galleryImageBlobUrls, group: schema.selectionGroups.name,
      isAlt: schema.productCards.isAiAlternative, altOf: schema.productCards.alternativeOfCardId,
    })
      .from(schema.projectLinks)
      .innerJoin(schema.productCards, eq(schema.productCards.id, schema.projectLinks.productCardId))
      .innerJoin(schema.selectionGroups, eq(schema.selectionGroups.id, schema.productCards.selectionGroupId))
      .where(and(eq(schema.projectLinks.projectId, projectId), inArray(schema.projectLinks.id, linkIds), inArray(schema.projectLinks.linkStatus, [...PRESENTABLE])))
      .orderBy(asc(schema.projectLinks.linkedAt), asc(schema.projectLinks.id));
    if (!rows.length) return { error: "products" } as const;

    const areas = await tx.select({ linkId: schema.projectLinkZones.projectLinkId, name: schema.zones.name, sort: schema.zones.sortOrder })
      .from(schema.projectLinkZones).innerJoin(schema.zones, eq(schema.zones.id, schema.projectLinkZones.zoneId))
      .where(inArray(schema.projectLinkZones.projectLinkId, rows.map((r) => r.link.id)))
      .orderBy(asc(schema.zones.sortOrder), asc(schema.zones.createdAt));
    const areasOf = (linkId: string) => areas.filter((a) => a.linkId === linkId);
    // The client sees products area by area, in the project's area order, then in the order they joined the project.
    const byArea = rows
      .map((r, i) => ({ r, i, first: areasOf(r.link.id)[0]?.sort ?? Number.MAX_SAFE_INTEGER }))
      .sort((a, b) => a.first - b.first || a.i - b.i)
      .map((x) => x.r);
    // An accepted AI alternative sits right after its original, so the client sees the two side by side (spec 3.4.5).
    // The tray it came from names the exact project line it was found for, even when one card is linked twice.
    const altIds = rows.filter((r) => r.isAlt).map((r) => r.link.id);
    const foundFor = new Map((altIds.length
      ? await tx.select({ linkId: schema.aiAlternativeCandidates.acceptedLinkId, source: schema.aiAlternativeTrays.sourceProjectLinkId })
        .from(schema.aiAlternativeCandidates)
        .innerJoin(schema.aiAlternativeTrays, eq(schema.aiAlternativeTrays.id, schema.aiAlternativeCandidates.trayId))
        .where(inArray(schema.aiAlternativeCandidates.acceptedLinkId, altIds))
      : []).map((x) => [x.linkId, x.source]));
    const ordered: typeof byArea = [];
    const originalOf = (r: (typeof byArea)[number]) => {
      if (!r.isAlt || !r.altOf) return undefined;
      const source = foundFor.get(r.link.id);
      return byArea.find((o) => o !== r && o.link.id === source) ?? byArea.find((o) => o !== r && o.link.productCardId === r.altOf);
    };
    for (const r of byArea) {
      if (ordered.includes(r)) continue;
      const orig = originalOf(r);
      if (orig && !ordered.includes(orig)) continue;
      ordered.push(r);
      for (const a of byArea) if (!ordered.includes(a) && originalOf(a) === r) ordered.push(a);
    }
    for (const r of byArea) if (!ordered.includes(r)) ordered.push(r);
    const itemIds = new Map(ordered.map((r) => [r.link.id, uuidv7()]));

    const [firm] = await tx.select().from(schema.firms).where(eq(schema.firms.id, s.firm.id)).limit(1);
    const date = dayOf(d.data.localDate);
    const title = presentationTitle(date, description);
    const [pres] = await tx.insert(schema.presentations).values({
      firmId: s.firm.id, projectId, presentationDate: date, description, title, shareToken: randomToken(32),
      frozenFirmBranding: brandingOf(firm), expiresAt: new Date(Date.now() + (days * 24 + hours) * 3_600_000), createdBy: s.user.id,
    }).returning({ id: schema.presentations.id });

    await tx.insert(schema.presentationItems).values(ordered.map((r, i) => {
      const photos = [...new Set([r.link.snapshotImageBlobUrl, ...r.gallery].filter((u): u is string => Boolean(u)))].slice(0, 12);
      const orig = r.isAlt ? originalOf(r) : undefined;
      return {
        id: itemIds.get(r.link.id), isAiAlternative: r.isAlt, pairedWithItemId: orig ? itemIds.get(orig.link.id) ?? null : null,
        firmId: s.firm.id, presentationId: pres.id, projectLinkId: r.link.id, productCardId: r.link.productCardId,
        selectionGroupName: r.group, zoneNames: areasOf(r.link.id).map((a) => a.name),
        frozenTitle: r.link.snapshotTitle, frozenBrand: r.link.snapshotBrand, frozenDescription: r.link.snapshotDescription,
        frozenDimensionsText: r.link.snapshotDimensionsText, frozenMaterialsText: r.link.snapshotMaterialsText,
        frozenFinishSpecText: r.link.snapshotFinishSpecText, frozenImageBlobUrl: photos[0] ?? null, frozenGalleryBlobUrls: photos,
        frozenQuantity: r.link.quantity, frozenClientPrice: r.link.snapshotClientPrice, frozenCurrency: r.link.currency, sortOrder: i,
        frozenPriceRoughPct: r.link.snapshotClientPrice ? r.link.priceRoughPct : null,
      };
    }));
    for (const r of ordered) await logCard(tx, s, r.link.productCardId, "presented", projectId, { presentation: title });
    await tx.update(schema.projects).set({ updatedAt: new Date() }).where(eq(schema.projects.id, projectId));
    return { id: pres.id } as const;
  });
  if ("error" in result) redirect(`${base}/new?error=${result.error}`);
  redirect(`${base}/${result.id}?ok=created`);
}

/** Spec 4.7 step 4: the admin kill-switch. The link answers "no longer active" from then on; it can't be reopened. */
export async function revokeLink(form: FormData) {
  const s = await requireSession();
  const projectId = String(form.get("projectId") ?? "");
  const presentationId = String(form.get("presentationId") ?? "");
  if (!UUID.safeParse(projectId).success || !UUID.safeParse(presentationId).success) redirect("/app");
  const at = `/app/projects/${projectId}/presentations/${presentationId}`;
  if (s.user.role !== "admin") redirect(`${at}?error=admin`);
  await withTenantContext(s.firm.id, async (tx) => {
    await tx.update(schema.presentations).set({ isLinkActive: false, killedBy: s.user.id, killedAt: new Date() })
      .where(and(eq(schema.presentations.id, presentationId), eq(schema.presentations.projectId, projectId), eq(schema.presentations.isLinkActive, true)));
  });
  redirect(`${at}?ok=revoked`);
}

/**
 * A client's answers are flags; the studio decides what follows (founder, 22 Dec 2026). From a presentation's page
 * the studio can act on every product with the same answer at once: approve the ones with a yes, or set aside the
 * ones with a no. Products that have moved on since (already approved, already set aside) are left as they are.
 */
export async function actOnAnswers(form: FormData) {
  const projectId = String(form.get("projectId") ?? "");
  const presentationId = String(form.get("presentationId") ?? "");
  const what = String(form.get("what") ?? "");
  if (!UUID.safeParse(projectId).success || !UUID.safeParse(presentationId).success || (what !== "approve" && what !== "aside")) redirect("/app");
  const at = `/app/projects/${projectId}/presentations/${presentationId}`;
  const s = await requireSession();
  const linkIds = await withTenantContext(s.firm.id, async (tx) => {
    const t = schema.presentationItems, L = schema.projectLinks;
    const rows = await tx.select({ id: t.projectLinkId }).from(t)
      .innerJoin(schema.presentations, eq(schema.presentations.id, t.presentationId))
      .innerJoin(L, eq(L.id, t.projectLinkId))
      .where(and(eq(t.presentationId, presentationId), eq(schema.presentations.projectId, projectId),
        eq(t.clientDecision, what === "approve" ? "approved" : "rejected"), inArray(L.linkStatus, ["dump", "active"])));
    return [...new Set(rows.map((r) => r.id))];
  });
  if (!linkIds.length) redirect(`${at}?ok=nothing`);
  const r = what === "approve" ? await approve({ projectId, linkIds, approved: true }) : await setAsideMany({ projectId, linkIds });
  if (!r.ok) redirect(`${at}?error=${"error" in r && /permission/.test(r.error) ? "permission" : "act"}`);
  redirect(`${at}?ok=${what === "approve" ? "approved" : "aside"}&n=${r.done}`);
}
