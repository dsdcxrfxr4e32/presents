import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { schema, systemDb, withTenantContext } from "@/db";
import type { FirmBrandingSnapshot } from "@/db/schema";
import { firmUrl } from "./hosts";

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

/** randomToken(32) is 43 URL-safe characters. Anything else is not a share token. */
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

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

export const presentationUrl = (firmSlug: string, token: string) => firmUrl(firmSlug, `/p/${token}`);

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
 * Pre-tenant lookup for the public client page (spec 5.6). The share token is the only credential, and the
 * token's studio must be the subdomain it was opened on, so one studio's address never shows another's work.
 */
export async function resolveShareToken(token: string, hostSlug: string | null): Promise<SharedPresentation | null> {
  if (!hostSlug || !TOKEN_RE.test(token)) return null;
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
    .where(eq(schema.presentations.shareToken, token)).limit(1);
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
      clientPrice: t.frozenClientPrice, currency: t.frozenCurrency, decision: t.clientDecision,
    }).from(t).where(eq(t.presentationId, p.id)).orderBy(t.sortOrder, t.id);
    const c = schema.cardClientComments;
    const comments = await tx.select({ id: c.id, itemId: c.presentationItemId, author: c.clientAuthorLabel, body: c.body, createdAt: c.createdAt })
      .from(c).where(eq(c.presentationId, p.id)).orderBy(c.createdAt, c.id);
    return {
      items,
      comments: comments.filter((x) => x.itemId).map((x) => ({ id: x.id, itemId: x.itemId as string, author: x.author, body: x.body, createdAt: x.createdAt.toISOString() })),
    };
  });
}

/**
 * Every client change tells the team (spec 4.7, OD-04): an in-app notification for each active member of the
 * project team and the person who made the presentation, unless the studio switched that event off.
 */
export async function notifyTeam(tx: Tx, a: {
  firmId: string; projectId: string; createdBy: string; eventKey: string; title: string; body: string; actionUrl: string;
  module?: "presentations" | "quotes" | "rfq" | "boq" | "tracking";
}) {
  const [rule] = await tx.select({ inApp: schema.notificationRules.notifyInApp }).from(schema.notificationRules)
    .where(and(eq(schema.notificationRules.module, a.module ?? "presentations"), eq(schema.notificationRules.eventKey, a.eventKey))).limit(1);
  if (rule && !rule.inApp) return;
  const team = await tx.select({ id: schema.projectTeamMembers.userId }).from(schema.projectTeamMembers)
    .where(eq(schema.projectTeamMembers.projectId, a.projectId));
  const ids = [...new Set([...team.map((m) => m.id), a.createdBy])];
  const people = await tx.select({ id: schema.users.id }).from(schema.users)
    .where(and(inArray(schema.users.id, ids), eq(schema.users.status, "active")));
  if (!people.length) return;
  await tx.insert(schema.notifications).values(people.map((u) => ({
    firmId: a.firmId, recipientUserId: u.id, projectId: a.projectId, eventKey: a.eventKey, title: a.title, body: a.body, actionUrl: a.actionUrl,
  })));
}
