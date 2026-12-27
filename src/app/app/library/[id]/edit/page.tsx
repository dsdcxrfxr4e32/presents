import Link from "next/link";
import { IconBack } from "@/components/icons";
import { notFound } from "next/navigation";
import { asc, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { getPermissions } from "@/lib/access";
import { checksFromColumns } from "@/lib/capture/fields";
import { updateCard } from "../../actions";
import { CardForm } from "../../card-form";

export const metadata = { title: "Edit product · presents.design" };

export default async function EditCardPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; at?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const from = z.string().uuid().safeParse(sp.from).success ? sp.from! : null;
  const back = from ? `?from=${from}${sp.at && /^[a-z]+$/.test(sp.at) ? `&at=${sp.at}` : ""}` : "";
  if (!z.string().uuid().safeParse(id).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.capture.canEdit) {
    return <p className="text-sm text-ink-secondary">Your admin hasn&apos;t given you permission to edit products.</p>;
  }
  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [card] = await tx.select().from(schema.productCards).where(eq(schema.productCards.id, id)).limit(1);
    if (!card) return null;
    const groups = await tx.select({ id: schema.selectionGroups.id, name: schema.selectionGroups.name }).from(schema.selectionGroups)
      .orderBy(asc(schema.selectionGroups.sortOrder), asc(schema.selectionGroups.name));
    const suppliers = await tx.select({ id: schema.suppliers.id, name: schema.suppliers.name, websiteUrl: schema.suppliers.websiteUrl })
      .from(schema.suppliers)
      .where(card.supplierId ? or(isNull(schema.suppliers.deletedAt), eq(schema.suppliers.id, card.supplierId)) : isNull(schema.suppliers.deletedAt))
      .orderBy(asc(schema.suppliers.name));
    return { card, groups, suppliers };
  });
  if (!data) notFound();
  const { card } = data;
  if (card.status === "archived") {
    return (
      <div className="max-w-[640px] mx-auto">
        <h1 className="page-title">{card.title}</h1>
        <p className="mt-2 text-sm text-ink-secondary">This product is in the Library Archive. Restore it to the library before you edit it.</p>
        <Link href={`/app/library/${card.id}`} className="btn-quiet mt-4">Back to the product</Link>
      </div>
    );
  }
  const supplier = data.suppliers.find((x) => x.id === card.supplierId) ?? null;

  return (
    <div className="max-w-[560px] mx-auto">
      <Link replace href={`/app/library/${card.id}${back}`} className="text-xs text-ink-muted hover:text-ink"><IconBack /> {card.title}</Link>
      <h1 className="page-title mt-1 !text-[28px]">Edit product</h1>
      <p className="mt-1 text-[13px] text-ink-secondary">{from ? "Changes show in this project and in the library." : "Changes show in the library. Projects that already have it keep their own copy."}</p>
      <div className="mt-4">
        <CardForm
          mode="edit"
          action={updateCard}
          cardId={card.id}
          from={from ?? undefined}
          at={from && sp.at && /^[a-z]+$/.test(sp.at) ? sp.at : undefined}
          existingPhotos={[card.primaryImageBlobUrl, ...card.galleryImageBlobUrls].filter((u): u is string => !!u)}
          groups={data.groups}
          suppliers={data.suppliers.map(({ id: sid, name }) => ({ id: sid, name }))}
          cancelHref={`/app/library/${card.id}${back}`}
          initial={{
            sourceUrl: card.sourceUrl, title: card.title, brand: card.brand ?? "", skuCode: card.skuCode ?? "",
            description: card.description ?? "", dimensionsText: card.dimensionsText ?? "", materialsText: card.materialsText ?? "",
            finishSpecText: card.finishSpecText ?? "", publicPrice: card.publicPrice ?? "", currency: card.currency,
            selectionGroupId: card.selectionGroupId, styleTags: card.styleTags.join(", "),
            needsCheck: checksFromColumns(card.aiNeedsCheckFields), imageCandidates: [], selectedImages: [],
            supplier: supplier ? { id: supplier.id, name: supplier.name, website: supplier.websiteUrl } : null,
            aiExtracted: false, aiModel: "",
            tradePrice: card.tradePrice ?? "", formula: card.pricingFormulaType,
            formulaValue: card.pricingFormulaValue ? String(Number(card.pricingFormulaValue)) : "",
            customClientPrice: card.isCustomPrice ? card.clientPrice ?? "" : "", designerComments: card.designerComments,
          }}
        />
      </div>
    </div>
  );
}
