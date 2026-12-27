"use server";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { removeStored } from "@/lib/storage";
import { unusedWhere } from "@/lib/unused";

type Result = { ok: true } | { ok: false; error: string };
const ID = z.string().uuid();
const ADMIN_ONLY = "Only the studio's admin can do this.";
const GONE = "This product is in use again, so it was left alone.";

/** "Keep": the product stays in the library and is not offered again for two months. */
export async function keepUnused(cardId: string): Promise<Result> {
  const s = await requireSession();
  if (s.user.role !== "admin") return { ok: false, error: ADMIN_ONLY };
  if (!ID.safeParse(cardId).success) return { ok: false, error: GONE };
  const c = schema.productCards;
  const kept = await withTenantContext(s.firm.id, (tx) =>
    tx.update(c).set({ keptAt: new Date() }).where(and(eq(c.id, cardId), unusedWhere())).returning({ id: c.id }));
  revalidatePath("/app/library");
  return kept.length ? { ok: true } : { ok: false, error: GONE };
}

/** "Delete for good": the product and its photos are gone, which cannot be undone. Only for a product the unused list offers. */
export async function deleteUnused(cardId: string): Promise<Result> {
  const s = await requireSession();
  if (s.user.role !== "admin") return { ok: false, error: ADMIN_ONLY };
  if (!ID.safeParse(cardId).success) return { ok: false, error: GONE };
  const c = schema.productCards;
  const photos = await withTenantContext(s.firm.id, async (tx) => {
    const [card] = await tx.select({ cover: c.primaryImageBlobUrl, gallery: c.galleryImageBlobUrls })
      .from(c).where(and(eq(c.id, cardId), unusedWhere())).limit(1);
    if (!card) return null;
    await tx.delete(schema.cardActivityLogs).where(eq(schema.cardActivityLogs.productCardId, cardId));
    await tx.delete(c).where(eq(c.id, cardId));
    return [card.cover, ...card.gallery].filter((u): u is string => !!u);
    }).catch((e) => { console.error("[unused] delete failed", cardId, e instanceof Error ? e.message : e); return null; });
  if (!photos) return { ok: false, error: GONE };
  // Only after the product is really gone; a photo that can't be removed just stays behind unused.
  await Promise.all(photos.map((u) => removeStored(u)));
  revalidatePath("/app/library");
  return { ok: true };
}
