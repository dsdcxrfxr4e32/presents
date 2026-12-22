"use client";
import { productHref } from "@/lib/links";
import Image from "next/image";
import Link from "next/link";
import { AltButton } from "./alt-button";
import { ProductCard } from "@/components/product-card";
import { formatMoney } from "@/lib/money";
import type { Frame, Item, Placement } from "@/lib/board-geometry";

const byArrival = (a: Placement, b: Placement) => (a.id < b.id ? -1 : 1);

const asCard = (it: Item) => ({
  id: it.cardId, title: it.title, brand: it.brand, imageUrl: it.imageUrl, supplierName: it.supplierName, groupName: it.groupName,
  currency: it.currency, clientPrice: it.clientPrice, publicPrice: it.publicPrice, needsCheck: false, quantity: it.quantity,
});

/** Spec 6.5 "Zone Grid": the same board, area by area, as product cards. */
export function AreasView({ zones, items, placements, projectId, canAdd }: {
  zones: Frame[]; items: Item[]; placements: Placement[]; projectId: string; canAdd: boolean;
}) {
  const byLink = new Map(items.map((it) => [it.linkId, it]));
  const sorted = [...placements].sort(byArrival);
  const groups = [
    ...zones.map((z) => ({
      key: z.id, name: z.name,
      items: sorted.filter((p) => p.zoneId === z.id).map((p) => byLink.get(p.linkId)).filter((it): it is Item => Boolean(it)),
    })),
    { key: "none", name: "Not in an area yet", items: items.filter((it) => !placements.some((p) => p.linkId === it.linkId)) },
  ].filter((g) => g.key !== "none" || g.items.length > 0);

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-[1180px] mx-auto px-8 py-8 space-y-10">
        {groups.length === 0 && (
          <p className="text-sm text-ink-secondary">
            No areas or products yet.{canAdd && <> <Link href={`/app/library/new?project=${projectId}`} className="underline underline-offset-4">Add a product</Link>.</>}
          </p>
        )}
        {groups.map((g) => (
          <section key={g.key}>
            <h2 className="font-display text-[26px] leading-tight">
              {g.name} <span className="font-sans text-xs text-ink-muted num align-middle ml-1">{g.items.length}</span>
            </h2>
            {g.items.length === 0 ? (
              <p className="mt-2 text-sm text-ink-muted">Nothing in this area yet.</p>
            ) : (
              <ul className="mt-4 grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {g.items.map((it) => <li key={`${g.key}-${it.linkId}`}><ProductCard p={asCard(it)} href={productHref(it.cardId, projectId, "board")} /></li>)}
              </ul>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

/** Spec 6.5 "Table List": every product on the project in one table. */
export function ListView({ zones, items, placements, altFor, projectId }: { zones: Frame[]; items: Item[]; placements: Placement[]; altFor: string | null; projectId: string }) {
  const zoneName = new Map(zones.map((z) => [z.id, z.name]));
  const order = new Map(zones.map((z, i) => [z.id, i]));
  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-[1180px] mx-auto px-8 py-8">
        <div className="rounded-[20px] bg-surface border border-hairline shadow-card overflow-hidden">
          <table className="w-full text-[13px]">
            <thead className="text-left text-[12px] text-ink-muted bg-subtle">
              <tr>
                <th className="font-medium px-4 py-2.5">Product</th>
                <th className="font-medium px-4 py-2.5">Areas</th>
                <th className="font-medium px-4 py-2.5 text-right">Quantity</th>
                <th className="font-medium px-4 py-2.5 text-right">Client price</th>
                <th className="font-medium px-4 py-2.5">Supplier</th>
                {altFor && <th className="px-4 py-2.5"><span className="sr-only">Alternatives</span></th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {items.length === 0 && <tr><td colSpan={altFor ? 6 : 5} className="px-4 py-6 text-ink-secondary">No products on this project yet.</td></tr>}
              {items.map((it) => {
                const areas = placements.filter((p) => p.linkId === it.linkId)
                  .sort((a, b) => (order.get(a.zoneId) ?? 0) - (order.get(b.zoneId) ?? 0))
                  .map((p) => zoneName.get(p.zoneId)).filter(Boolean);
                const price = it.clientPrice ?? it.publicPrice;
                return (
                  <tr key={it.linkId} className="hover:bg-hover/60">
                    <td className="px-4 py-2.5">
                      <Link href={productHref(it.cardId, projectId, "board")} className="flex items-center gap-3 min-w-0">
                        <span className="relative h-10 w-10 shrink-0 rounded-[8px] bg-matte overflow-hidden">
                          {it.imageUrl && <Image src={it.imageUrl} alt="" fill sizes="80px" className="object-contain p-1 mix-blend-multiply" />}
                        </span>
                        <span className="min-w-0">
                          <span className="block font-display text-[16px] leading-tight truncate">{it.title}</span>
                          <span className="block text-[12px] text-ink-muted truncate">{it.brand ?? "Brand not set"}</span>
                        </span>
                      </Link>
                    </td>
                    <td className="px-4 py-2.5">{areas.length ? areas.join(", ") : <span className="text-ink-muted">Not in an area yet</span>}</td>
                    <td className="px-4 py-2.5 text-right num">{Number(it.quantity)}</td>
                    <td className="px-4 py-2.5 text-right num">
                      {price ? formatMoney(price, it.currency) : <span className="text-ink-muted">Not set</span>}
                      {!it.clientPrice && it.publicPrice && <span className="block text-[11px] text-ink-muted">retail</span>}
                    </td>
                    <td className="px-4 py-2.5">{it.supplierName ?? <span className="text-ink-muted">Not set</span>}</td>
                    {altFor && (
                      <td className="px-4 py-2.5 text-right">
                        <AltButton projectId={altFor} linkId={it.linkId} title={it.title} back={`/app/projects/${altFor}/board?view=list`} />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
