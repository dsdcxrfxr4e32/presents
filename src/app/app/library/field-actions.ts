"use server";
import { tradeChange } from "@/lib/price-history";
import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { can } from "@/lib/access";
import { clientPrice, parseMoney } from "@/lib/money";
import { CHECK_COLUMN, type CheckField } from "@/lib/capture/fields";
import { isHttpUrl } from "@/lib/capture/draft";
import { logCard } from "@/lib/cards";

const TEXT = { brand: 120, skuCode: 80, dimensionsText: 300, materialsText: 500, finishSpecText: 300 } as const;
const FIELDS = ["title", "brand", "publicPrice", "tradePrice", "clientPrice", "skuCode", "dimensionsText", "materialsText", "finishSpecText", "supplierId", "sourceUrl"] as const;
export type EditField = (typeof FIELDS)[number];

/**
 * One field of a product, changed from its own line on the product (founder, 27 Dec 2026: "edit buttons right next to
 * every field"). It follows the rules of the whole form (`updateCard`): a changed retail or supplier price works the
 * client price out again unless that one was typed by hand, a typed client price counts as typed by hand, an edited
 * field stops asking for a check, and a product edited from inside a project updates that project's open lines.
 */
export async function setField(cardId: string, field: EditField, raw: string, from?: string | null): Promise<{ ok: true } | { error: string }> {
  const s = await requireSession();
  if (!(await can(s, "capture", "canEdit"))) return { error: "You don't have permission to edit products." };
  if (!z.string().uuid().safeParse(cardId).success || !FIELDS.includes(field)) return { error: "This product no longer exists." };
  const projectId = from && z.string().uuid().safeParse(from).success ? from : null;
  const value = String(raw ?? "").trim();

  const result = await withTenantContext(s.firm.id, async (tx) => {
    const [card] = await tx.select().from(schema.productCards).where(eq(schema.productCards.id, cardId)).limit(1);
    if (!card) return { error: "This product no longer exists." };
    const set: Partial<typeof schema.productCards.$inferInsert> = {};
    if (field === "title") {
      if (!value) return { error: "Give the product a name." };
      if (value.length > 200) return { error: "Keep it under 200 letters." };
      set.title = value;
    } else if (field === "publicPrice" || field === "tradePrice" || field === "clientPrice") {
      let money: string | null;
      try { money = parseMoney(value); } catch { return { error: "That isn't a number. Use digits, for example 1.250,00." }; }
      if (field === "clientPrice") {
        Object.assign(set, { clientPrice: money, isCustomPrice: true, pricingFormulaType: "custom", pricingFormulaValue: null });
      } else {
        set[field] = money;
        const pub = field === "publicPrice" ? money : card.publicPrice, trade = field === "tradePrice" ? money : card.tradePrice;
        if (!card.isCustomPrice) set.clientPrice = clientPrice(card.pricingFormulaType, card.pricingFormulaValue, trade, pub, null);
      }
    } else if (field === "supplierId") {
      if (value === "") set.supplierId = null;
      else {
        if (!z.string().uuid().safeParse(value).success) return { error: "Choose a supplier from the list." };
        const [sup] = await tx.select({ id: schema.suppliers.id }).from(schema.suppliers).where(eq(schema.suppliers.id, value)).limit(1);
        if (!sup) return { error: "Choose a supplier from the list." };
        set.supplierId = sup.id;
      }
    } else if (field === "sourceUrl") {
      const full = value && !/^https?:\/\//i.test(value) ? `https://${value}` : value;
      if (value && !isHttpUrl(full)) return { error: "That isn't a web address." };
      set.sourceUrl = value ? full.slice(0, 2000) : null;
    } else {
      if (value.length > TEXT[field]) return { error: `Keep it under ${TEXT[field]} letters.` };
      set[field] = value || null;
    }
    // An edited field stops asking for a check (spec 3.3.6).
    const col = CHECK_COLUMN[field as CheckField];
    if (col && card.aiNeedsCheckFields?.[col]) {
      const rest = { ...card.aiNeedsCheckFields }; delete rest[col];
      set.aiNeedsCheckFields = rest;
    }
    const changed = Object.entries(set).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify((card as Record<string, unknown>)[k])).map(([k]) => k);
    if (!changed.length) return { ok: true as const };
    await tx.update(schema.productCards).set({ ...set, updatedAt: new Date() }).where(eq(schema.productCards.id, cardId));
    await logCard(tx, s, cardId, "updated", null, { fields: changed.filter((k) => k !== "aiNeedsCheckFields"), ...(changed.includes("tradePrice") ? tradeChange(card.tradePrice, set.tradePrice as string | null) : {}) });
    if (projectId) {
      const next = { ...card, ...set };
      const L = schema.projectLinks;
      await tx.update(L).set({
        snapshotBrand: next.brand, snapshotSkuCode: next.skuCode, snapshotDimensionsText: next.dimensionsText, snapshotMaterialsText: next.materialsText,
        snapshotFinishSpecText: next.finishSpecText, snapshotSupplierId: next.supplierId ?? null,
        snapshotPublicPrice: next.publicPrice, snapshotTradePrice: next.tradePrice, snapshotClientPrice: next.clientPrice,
        pricingFormulaType: next.pricingFormulaType, pricingFormulaValue: next.pricingFormulaValue, isCustomPrice: next.isCustomPrice,
        updatedAt: new Date(),
      }).where(and(eq(L.productCardId, cardId), eq(L.projectId, projectId), inArray(L.linkStatus, ["dump", "active"])));
      // The name follows on every line of that project, approved ones too (founder, 24 Dec 2026), as in the whole form.
      if (changed.includes("title")) await tx.update(L).set({ snapshotTitle: next.title, updatedAt: new Date() }).where(and(eq(L.productCardId, cardId), eq(L.projectId, projectId)));
    }
    return { ok: true as const };
  });
  if ("error" in result) return { error: result.error ?? "Something went wrong." };
  revalidatePath("/app/library");
  revalidatePath(`/app/library/${cardId}`);
  if (projectId) revalidatePath(`/app/projects/${projectId}`, "layout");
  return { ok: true };
}
