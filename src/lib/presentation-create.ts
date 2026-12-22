import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { schema, withTenantContext } from "@/db";
import { logCard } from "@/lib/cards";
import { randomInt } from "node:crypto";
import { randomToken } from "@/lib/crypto";
import { brandingOf, presentationTitle } from "@/lib/presentations";
import { CODE_ALPHABET, CODE_LENGTH, slugOf } from "@/lib/share-key";
import { UNNAMED_PROJECT } from "@/lib/projects";
import type { requireSession } from "@/lib/session";

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];
type Session = Awaited<ReturnType<typeof requireSession>>;

/** Rejected and substituted products live in the project archive, so they can't be presented again from here. */
const PRESENTABLE = ["dump", "active", "approved"] as const;

/** The presentation is dated by the designer's own calendar, as long as that is within a day of the server's. */
function dayOf(local: string | undefined): string {
  const utc = new Date().toISOString().slice(0, 10);
  if (!local) return utc;
  return Math.abs(Date.parse(`${local}T00:00:00Z`) - Date.parse(`${utc}T00:00:00Z`)) <= 86_400_000 ? local : utc;
}

/**
 * Spec 4.7 step 1: freezes the chosen products into a client-safe presentation (no supplier, source link,
 * trade price or designer notes), snapshots the studio's branding, and opens a share link for the given hours (OD-21).
 * Used by the full form and by "Show to client" on the board.
 */
export async function freezePresentation(tx: Tx, s: Session, d: { projectId: string; description: string; linkIds: string[]; hours: number; localDate?: string }) {
  const { projectId, description, linkIds } = d;
  const [p] = await tx.select({ status: schema.projects.status, name: schema.projects.name }).from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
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
  const date = dayOf(d.localDate);
  const title = presentationTitle(date, description);
  const token = randomToken(32);
  // The readable address: the project's name (the title when the project has none yet), then eight random characters.
  const code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
  const shareSlug = `${(p.name === UNNAMED_PROJECT ? "" : slugOf(p.name)) || slugOf(description) || "presentation"}-${code}`;
  const [pres] = await tx.insert(schema.presentations).values({
    firmId: s.firm.id, projectId, presentationDate: date, description, title, shareToken: token, shareSlug,
    frozenFirmBranding: brandingOf(firm), expiresAt: new Date(Date.now() + d.hours * 3_600_000), createdBy: s.user.id,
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
  return { id: pres.id, token, shareSlug, shown: ordered.length, noPrice: ordered.filter((r) => !r.link.snapshotClientPrice).length } as const;
}
