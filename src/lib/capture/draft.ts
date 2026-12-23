import "server-only";
import { asc, isNull } from "drizzle-orm";
import { withTenantContext, schema } from "@/db";
import type { requireSession } from "@/lib/session";
import type { ExtractResult } from "./extract";
import { CHECK_FIELDS } from "./fields";
import type { CaptureDraft } from "./types";
import { titleFromLink } from "./pictures";

/** Turning what the card filler read into a draft card. Shared by the add-a-product page and drops on the board. */

type Session = Awaited<ReturnType<typeof requireSession>>;
export const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return null; } };
export const isHttpUrl = (u: string) => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };

export async function captureContext(s: Session) {
  return withTenantContext(s.firm.id, async (tx) => ({
    groups: await tx.select({ id: schema.selectionGroups.id, slug: schema.selectionGroups.slug }).from(schema.selectionGroups)
      .orderBy(asc(schema.selectionGroups.sortOrder), asc(schema.selectionGroups.name)),
    suppliers: await tx.select({ id: schema.suppliers.id, name: schema.suppliers.name, websiteUrl: schema.suppliers.websiteUrl })
      .from(schema.suppliers).where(isNull(schema.suppliers.deletedAt)),
  }));
}
export type Ctx = Awaited<ReturnType<typeof captureContext>>;

/** Proposes the supplier: an existing one with the same website or name, else a new one named after the shop. */
export function suggestSupplier(ctx: Ctx, sourceUrl: string | null, sellerName: string | null): CaptureDraft["supplier"] {
  const host = sourceUrl ? hostOf(sourceUrl) : null;
  const byHost = host ? ctx.suppliers.find((x) => x.websiteUrl && hostOf(x.websiteUrl) === host) : undefined;
  const name = sellerName?.trim().slice(0, 120) || null;
  const byName = name ? ctx.suppliers.find((x) => x.name.toLowerCase() === name.toLowerCase()) : undefined;
  const match = byHost ?? byName;
  if (match) return { id: match.id, name: match.name, website: match.websiteUrl };
  if (!name && !host) return null;
  return { id: null, name: name ?? host!, website: sourceUrl ? new URL(sourceUrl).origin : null };
}

/**
 * A link whose page the shop wouldn't let us read still goes in: the name its address gives, the link, and the
 * supplier when the studio already has one for that website. The name asks for a glance, since nobody has read the page.
 */
export function linkOnlyDraft(s: Session, ctx: Ctx, url: string): CaptureDraft {
  const title = titleFromLink(url) ?? "";
  return {
    sourceUrl: url, title, brand: "", skuCode: "", description: "", dimensionsText: "", materialsText: "", finishSpecText: "",
    publicPrice: "", currency: s.firm.defaultCurrency, selectionGroupId: "", styleTags: "",
    needsCheck: title ? { title: true } : {}, imageCandidates: [], selectedImages: [],
    supplier: suggestSupplier(ctx, url, null), aiExtracted: false, aiModel: "",
  };
}

export function toDraft(s: Session, ctx: Ctx, { extraction: ex, model }: ExtractResult, sourceUrl: string | null, candidates: string[], siteName: string | null): CaptureDraft {
  const e = ex.extracted;
  const group = ctx.groups.find((g) => g.slug === e.selectionGroupSlug) ?? ctx.groups[0];
  let picked = [...new Set(e.imageIndexes.filter((i) => Number.isInteger(i) && i >= 0 && i < candidates.length).map((i) => candidates[i]))].slice(0, 8);
  // The first candidate comes from the page's own product data (JSON-LD or og:image), so it is the
  // safest cover when the model picked nothing usable. The designer confirms the photos anyway.
  if (picked.length === 0 && candidates.length > 0) picked = [candidates[0]];
  const currency = /^[A-Za-z]{3}$/.test(e.currency ?? "") ? e.currency!.toUpperCase() : s.firm.defaultCurrency;
  const needsCheck: CaptureDraft["needsCheck"] = {};
  for (const f of CHECK_FIELDS) if (ex.needsHumanCheck[f]) needsCheck[f] = true;
  if (!e.currency && e.publicPrice != null) needsCheck.currency = true;
  const clean = (v: string | null, max: number) => (v ?? "").trim().slice(0, max);
  return {
    sourceUrl,
    title: clean(e.title, 200), brand: clean(e.brand, 120), skuCode: clean(e.skuCode, 80),
    description: clean(e.description, 4000), dimensionsText: clean(e.dimensionsText, 300),
    materialsText: clean(e.materialsText, 500), finishSpecText: clean(e.finishSpecText, 300),
    publicPrice: e.publicPrice != null && Number.isFinite(e.publicPrice) && e.publicPrice >= 0 ? e.publicPrice.toFixed(2) : "",
    currency, selectionGroupId: group.id,
    styleTags: e.styleTags.map((t) => t.toLowerCase().trim()).filter(Boolean).slice(0, 6).join(", "),
    needsCheck,
    imageCandidates: [...picked, ...candidates.filter((c) => !picked.includes(c))],
    selectedImages: picked,
    supplier: suggestSupplier(ctx, sourceUrl, e.sellerName ?? siteName),
    aiExtracted: true,
    aiModel: model.slice(0, 80),
  };
}
