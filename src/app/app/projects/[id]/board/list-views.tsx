"use client";
import { productHref } from "@/lib/links";
import Image from "next/image";
import Link from "next/link";
import { AltButton } from "./alt-button";
import { ProductCard } from "@/components/product-card";
import { formatMoney } from "@/lib/money";
import type { Frame, Item, Placement } from "@/lib/board-geometry";
import { Flags, StepPill } from "./standing";

const NO_GROUP = "No type yet";
const byArrival = (a: Placement, b: Placement) => (a.id < b.id ? -1 : 1);

const asCard = (it: Item) => ({
  id: it.cardId, title: it.title, brand: it.brand, imageUrl: it.imageUrl, supplierName: it.supplierName, groupName: it.groupName,
  currency: it.currency, clientPrice: it.clientPrice, publicPrice: it.publicPrice, needsCheck: false, quantity: it.quantity,
});

type Group = { key: string; name: string; items: Item[] };

function AsideButton({ item, onSetAside, className = "" }: { item: Item; onSetAside: (linkId: string) => void; className?: string }) {
  return (
    <button type="button" aria-label={`Set ${item.title} aside`} title="Set aside: off the board, kept in the archive" data-set-aside
      onClick={() => onSetAside(item.linkId)} className={`tile-btn ${className}`}>⊘</button>
  );
}

/**
 * Spec 6.5 "Zone Grid": the same board as product cards, grouped by area or by type of product.
 * By type, every product appears once; by area, a product in two areas appears in both.
 */
export function GridView({ by, zones, items, placements, projectId, canAdd, onSetAside, selected, onToggle, onChooseMany }: {
  by: "area" | "type"; zones: Frame[]; items: Item[]; placements: Placement[]; projectId: string; canAdd: boolean;
  onSetAside: ((linkId: string) => void) | null;
  selected: Set<string>; onToggle: ((linkId: string) => void) | null; onChooseMany: ((linkIds: string[]) => void) | null;
}) {
  let groups: Group[];
  if (by === "area") {
    const byLink = new Map(items.map((it) => [it.linkId, it]));
    const sorted = [...placements].sort(byArrival);
    groups = [
      ...zones.map((z) => ({
        key: z.id, name: z.name,
        items: sorted.filter((p) => p.zoneId === z.id).map((p) => byLink.get(p.linkId)).filter((it): it is Item => Boolean(it)),
      })),
      { key: "none", name: "Not in an area yet", items: items.filter((it) => !placements.some((p) => p.linkId === it.linkId)) },
    ].filter((g) => g.key !== "none" || g.items.length > 0);
  } else {
    const m = new Map<string, Item[]>();
    for (const it of items) m.set(it.groupName ?? NO_GROUP, [...(m.get(it.groupName ?? NO_GROUP) ?? []), it]);
    // Named types in alphabetical order; what still waits to be sorted comes last.
    const last = (n: string) => (n === NO_GROUP || n === "Unsorted" ? 1 : 0);
    groups = [...m.entries()].sort(([a], [b]) => last(a) - last(b) || a.localeCompare(b)).map(([name, list]) => ({ key: name, name, items: list }));
  }

  return (
    <div className="h-full overflow-y-auto" data-grid-by={by}>
      <div className="max-w-[1180px] mx-auto px-8 py-8 space-y-10">
        {groups.length === 0 && (
          <p className="text-sm text-ink-secondary">
            {by === "area" ? "No areas or products yet." : "No products yet."}{canAdd && <> Drop pictures or web links here, or <Link href={`/app/library/new?project=${projectId}`} className="underline underline-offset-4">add a product</Link>.</>}
          </p>
        )}
        {groups.map((g) => (
          <section key={g.key} data-group={g.name}>
            <h2 className="font-display text-[26px] leading-tight">
              {g.name} <span className="font-sans text-xs text-ink-muted num align-middle ml-1">{g.items.length}</span>
              {onChooseMany && g.items.length > 0 && (
                <button type="button" className="font-sans text-xs text-ink-muted hover:text-ink underline underline-offset-4 align-middle ml-3" data-choose-all={g.key}
                  onClick={() => onChooseMany(g.items.map((it) => it.linkId))}>{g.items.every((it) => selected.has(it.linkId)) ? "Let go" : "Choose all"}</button>
              )}
            </h2>
            {g.items.length === 0 ? (
              <p className="mt-2 text-sm text-ink-muted">Nothing in this area yet.</p>
            ) : (
              <ul className="mt-4 grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {g.items.map((it) => (
                  <li key={`${g.key}-${it.linkId}`} data-link={it.linkId} data-chosen={selected.has(it.linkId) || undefined}
                    className={`group relative rounded-[20px] ${selected.has(it.linkId) ? "outline-[2.5px] outline-offset-2 outline-[var(--ink-primary)]" : ""}`}>
                    <ProductCard p={asCard(it)} href={productHref(it.cardId, projectId, "board")} mark={<StepPill item={it} />} />
                    {onToggle && (
                      <label className={`absolute left-2 top-2 h-7 w-7 grid place-items-center rounded-full bg-surface/95 shadow-card cursor-pointer ${selected.has(it.linkId) ? "" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"}`}>
                        <input type="checkbox" className="h-4 w-4 accent-[var(--ink-primary)]" checked={selected.has(it.linkId)} onChange={() => onToggle(it.linkId)} aria-label={`Choose ${it.title}`} data-choose />
                      </label>
                    )}
                    {onSetAside && <AsideButton item={it} onSetAside={onSetAside} className="absolute right-2 top-2 opacity-0 group-hover:opacity-100 focus:opacity-100" />}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

/** Spec 6.5 "Table List": every product on the project in one table. */
export function ListView({ zones, items, placements, altFor, projectId, onSetAside, seeCost, selected, onToggle, onChooseMany }: {
  zones: Frame[]; items: Item[]; placements: Placement[]; altFor: string | null; projectId: string; onSetAside: ((linkId: string) => void) | null;
  /** People who may see supplier prices also see each product's cost and profit here. */
  seeCost: boolean;
  selected: Set<string>; onToggle: ((linkId: string) => void) | null; onChooseMany: ((linkIds: string[]) => void) | null;
}) {
  const tools = Boolean(altFor || onSetAside);
  const cols = 7 + (onToggle ? 1 : 0) + (seeCost ? 2 : 0) + (tools ? 1 : 0);
  const allChosen = items.length > 0 && items.every((it) => selected.has(it.linkId));
  // Totals only make sense in one currency; with several, each row still shows its own.
  const oneCurrency = new Set(items.map((it) => it.currency)).size <= 1 ? items[0]?.currency ?? null : null;
  const sum = (f: (it: Item) => number | null) => items.reduce((t, it) => t + (f(it) ?? 0) * Number(it.quantity), 0);
  const totalCost = sum((it) => (it.standing?.cost != null ? Number(it.standing.cost) : null));
  const totalPrice = sum((it) => (it.clientPrice != null ? Number(it.clientPrice) : null));
  const totalProfit = sum((it) => (it.clientPrice != null && it.standing?.cost != null ? Number(it.clientPrice) - Number(it.standing.cost) : null));
  const unpriced = items.filter((it) => it.clientPrice == null).length;
  const zoneName = new Map(zones.map((z) => [z.id, z.name]));
  const order = new Map(zones.map((z, i) => [z.id, i]));
  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-[1480px] mx-auto px-8 py-8">
        <div className="rounded-[20px] bg-surface border border-hairline shadow-card overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="text-left text-[12px] text-ink-muted bg-subtle">
              <tr>
                {onToggle && (
                  <th className="pl-4 py-2.5 w-8">
                    <input type="checkbox" className="h-4 w-4 accent-[var(--ink-primary)] align-middle" checked={allChosen} disabled={!items.length} aria-label="Choose every product" data-choose-all="list"
                      onChange={() => onChooseMany?.(items.map((it) => it.linkId))} />
                  </th>
                )}
                <th className="font-medium px-4 py-2.5">Product</th>
                <th className="font-medium px-4 py-2.5">Type</th>
                <th className="font-medium px-4 py-2.5">Areas</th>
                <th className="font-medium px-4 py-2.5 text-right">Quantity</th>
                {seeCost && <th className="font-medium px-4 py-2.5 text-right">Cost</th>}
                <th className="font-medium px-4 py-2.5 text-right">Client price</th>
                {seeCost && <th className="font-medium px-4 py-2.5 text-right">Profit</th>}
                <th className="font-medium px-4 py-2.5">Stands</th>
                <th className="font-medium px-4 py-2.5">Flags</th>
                {tools && <th className="px-4 py-2.5"><span className="sr-only">Actions</span></th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {items.length === 0 && <tr><td colSpan={cols} className="px-4 py-6 text-ink-secondary">No products on this project yet.</td></tr>}
              {items.map((it) => {
                const areas = placements.filter((p) => p.linkId === it.linkId)
                  .sort((a, b) => (order.get(a.zoneId) ?? 0) - (order.get(b.zoneId) ?? 0))
                  .map((p) => zoneName.get(p.zoneId)).filter(Boolean);
                const price = it.clientPrice ?? it.publicPrice;
                const cost = it.standing?.cost ?? null;
                const profit = it.clientPrice != null && cost != null ? Number(it.clientPrice) - Number(cost) : null;
                return (
                  <tr key={it.linkId} data-link={it.linkId} data-chosen={selected.has(it.linkId) || undefined} className={selected.has(it.linkId) ? "bg-hover" : "hover:bg-hover/60"}>
                    {onToggle && (
                      <td className="pl-4 py-2.5">
                        <input type="checkbox" className="h-4 w-4 accent-[var(--ink-primary)] align-middle" checked={selected.has(it.linkId)} onChange={() => onToggle(it.linkId)} aria-label={`Choose ${it.title}`} data-choose />
                      </td>
                    )}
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
                    <td className="px-4 py-2.5">{it.groupName ?? <span className="text-ink-muted">Not set</span>}</td>
                    <td className="px-4 py-2.5">{areas.length ? areas.join(", ") : <span className="text-ink-muted">Not in an area yet</span>}</td>
                    <td className="px-4 py-2.5 text-right num">{Number(it.quantity)}</td>
                    {seeCost && <td className="px-4 py-2.5 text-right num" data-cost>{cost ? formatMoney(cost, it.currency) : <span className="text-ink-muted">No price yet</span>}</td>}
                    <td className="px-4 py-2.5 text-right num" data-client-price>
                      {price ? formatMoney(price, it.currency) : <span className="text-ink-muted">Not set</span>}
                      {!it.clientPrice && it.publicPrice && <span className="block text-[11px] text-ink-muted">retail, not set yet</span>}
                    </td>
                    {seeCost && (
                      <td className="px-4 py-2.5 text-right num" data-profit>
                        {profit != null ? <>{formatMoney(profit.toFixed(2), it.currency)}{Number(cost) > 0 && <span className="block text-[11px] text-ink-muted">{Math.round((profit / Number(cost)) * 100)}% on cost</span>}</> : ""}
                      </td>
                    )}
                    <td className="px-4 py-2.5 whitespace-nowrap"><StepPill item={it} /></td>
                    <td className="px-4 py-2.5 text-[12px] leading-snug min-w-[180px]"><Flags item={it} /></td>
                    {tools && (
                      <td className="px-4 py-2.5">
                        <span className="flex justify-end gap-1">
                          {altFor && <AltButton projectId={altFor} linkId={it.linkId} title={it.title} back={`/app/projects/${altFor}/board?view=list`} />}
                          {onSetAside && <AsideButton item={it} onSetAside={onSetAside} />}
                        </span>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
            {items.length > 0 && oneCurrency && (
              <tfoot className="border-t border-strong text-[13px]" data-list-totals>
                <tr>
                  <td colSpan={(onToggle ? 1 : 0) + 4} className="px-4 py-3 text-ink-secondary">
                    Totals for the quantities shown{unpriced > 0 && <>. <span className="num">{unpriced}</span> {unpriced === 1 ? "product has" : "products have"} no client price yet and {unpriced === 1 ? "is" : "are"} left out</>}
                  </td>
                  {seeCost && <td className="px-4 py-3 text-right num" data-total="cost">{formatMoney(totalCost.toFixed(2), oneCurrency)}</td>}
                  <td className="px-4 py-3 text-right num font-medium" data-total="price">{formatMoney(totalPrice.toFixed(2), oneCurrency)}</td>
                  {seeCost && <td className="px-4 py-3 text-right num" data-total="profit">{formatMoney(totalProfit.toFixed(2), oneCurrency)}</td>}
                  <td colSpan={2 + (tools ? 1 : 0)} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
