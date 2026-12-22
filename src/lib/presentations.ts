import "server-only";
import { and, eq } from "drizzle-orm";
import { schema, systemDb, withTenantContext } from "@/db";
import type { FirmBrandingSnapshot } from "@/db/schema";
import { firmUrl } from "./hosts";
import { isShareKey, isShareName, sharePath } from "./share-key";

/**
 * Live links can be answered; every other state is closed for good (spec 4.7, OD-04, OD-21). "finalized" is a link
 * that closed because the project's BOQ became final before the client sent their choices.
 */
export type LinkState = "live" | "submitted" | "finalized" | "expired" | "revoked";

export function linkState(p: { isLinkActive: boolean; expiresAt: Date; submittedAt: Date | null; isLockedBySubmission: boolean }, now = new Date()): LinkState {
  if (!p.isLinkActive) return "revoked";
  if (p.submittedAt) return "submitted";
  if (p.isLockedBySubmission) return "finalized";
  if (p.expiresAt.getTime() <= now.getTime()) return "expired";
  return "live";
}

/** The link a studio sends: the readable address when the presentation has one, the first kind of link otherwise. */
export const presentationUrl = (firmSlug: string, p: { shareToken: string; shareSlug: string | null }) => firmUrl(firmSlug, sharePath(p.shareSlug ?? p.shareToken));

/** Spec 4.7: presentations are auto-named "YYYY-MM-DD — {description}". */
export const presentationTitle = (date: string, description: string) => `${date} — ${description}`;

export function brandingOf(f: typeof schema.firms.$inferSelect): FirmBrandingSnapshot {
  return {
    name: f.name, logo_blob_url: f.logoBlobUrl,
    primary_color: f.brandPrimaryColor, secondary_color: f.brandSecondaryColor, accent_color: f.brandAccentColor,
    contact_phone: f.contactPhone, contact_email: f.contactEmail, website_url: f.websiteUrl, office_address: f.officeAddress,
  };
}

export type SharedPresentation = {
  id: string; firmId: string; projectId: string; createdBy: string; title: string; description: string; presentationDate: string;
  branding: FirmBrandingSnapshot; state: LinkState; expiresAt: Date; submittedAt: Date | null;
};

/**
 * Pre-tenant lookup for the public client page (spec 5.6). The last part of the link is the only credential: the
 * 43-character token, or the readable name with its random code. Its studio must be the subdomain it was opened
 * on, so one studio's address never shows another's work.
 */
export async function resolveShareToken(token: string, hostSlug: string | null): Promise<SharedPresentation | null> {
  if (!hostSlug || !isShareKey(token)) return null;
  const [row] = await systemDb().select({
    p: {
      id: schema.presentations.id, firmId: schema.presentations.firmId, projectId: schema.presentations.projectId,
      createdBy: schema.presentations.createdBy, title: schema.presentations.title, description: schema.presentations.description,
      presentationDate: schema.presentations.presentationDate, branding: schema.presentations.frozenFirmBranding,
      isLinkActive: schema.presentations.isLinkActive, expiresAt: schema.presentations.expiresAt,
      submittedAt: schema.presentations.submittedAt, isLockedBySubmission: schema.presentations.isLockedBySubmission,
    },
    slug: schema.firms.slug,
  }).from(schema.presentations)
    .innerJoin(schema.firms, eq(schema.firms.id, schema.presentations.firmId))
    .where(isShareName(token) ? and(eq(schema.firms.slug, hostSlug), eq(schema.presentations.shareSlug, token)) : eq(schema.presentations.shareToken, token)).limit(1);
  if (!row || row.slug !== hostSlug) return null;
  const { p } = row;
  return {
    id: p.id, firmId: p.firmId, projectId: p.projectId, createdBy: p.createdBy, title: p.title, description: p.description,
    presentationDate: p.presentationDate, branding: p.branding, state: linkState(p), expiresAt: p.expiresAt, submittedAt: p.submittedAt,
  };
}

/** What the client may see (spec 5.6): no supplier, source link, trade price, designer notes or internal ids. */
export type ClientItem = {
  id: string; zoneNames: string[]; groupName: string; title: string; brand: string | null; description: string | null;
  dimensions: string | null; materials: string | null; finish: string | null; imageUrl: string | null; gallery: string[];
  quantity: string; clientPrice: string | null; currency: string; decision: "pending" | "approved" | "rejected";
  /** A remark that is neither yes nor no: unsure about the price, or wants something similar but cheaper. */
  remark: "price" | "cheaper" | null;
  /** Set when the price is a rough estimate: give or take this percentage. */
  roughPct: string | null;
  /** For an accepted AI alternative shown with its original: the original's name on this same presentation. */
  alternativeTo: string | null;
};
export type ClientComment = { id: string; itemId: string; author: string; body: string; createdAt: string };

/** Reads ONLY presentation_items and card_client_comments, filtered by this presentation (never by card). */
export async function loadClientView(p: SharedPresentation): Promise<{ items: ClientItem[]; comments: ClientComment[] }> {
  return withTenantContext(p.firmId, async (tx) => {
    const t = schema.presentationItems;
    const items = await tx.select({
      id: t.id, zoneNames: t.zoneNames, groupName: t.selectionGroupName, title: t.frozenTitle, brand: t.frozenBrand,
      description: t.frozenDescription, dimensions: t.frozenDimensionsText, materials: t.frozenMaterialsText,
      finish: t.frozenFinishSpecText, imageUrl: t.frozenImageBlobUrl, gallery: t.frozenGalleryBlobUrls, quantity: t.frozenQuantity,
      clientPrice: t.frozenClientPrice, roughPct: t.frozenPriceRoughPct, currency: t.frozenCurrency, decision: t.clientDecision, remark: t.clientRemark, pairedWith: t.pairedWithItemId,
    }).from(t).where(eq(t.presentationId, p.id)).orderBy(t.sortOrder, t.id);
    const c = schema.cardClientComments;
    const comments = await tx.select({ id: c.id, itemId: c.presentationItemId, author: c.clientAuthorLabel, body: c.body, createdAt: c.createdAt })
      .from(c).where(eq(c.presentationId, p.id)).orderBy(c.createdAt, c.id);
    return {
      items: items.map(({ pairedWith, remark, ...i }) => ({ ...i, remark: remark === "price" || remark === "cheaper" ? remark : null, alternativeTo: items.find((o) => o.id === pairedWith)?.title ?? null })),
      comments: comments.filter((x) => x.itemId).map((x) => ({ id: x.id, itemId: x.itemId as string, author: x.author, body: x.body, createdAt: x.createdAt.toISOString() })),
    };
  });
}

