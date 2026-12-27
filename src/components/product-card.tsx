import Image from "next/image";
import Link from "next/link";
import { formatMoney } from "@/lib/money";

export type ProductCardData = {
  id: string;
  title: string;
  brand: string | null;
  imageUrl: string | null;
  supplierName: string | null;
  groupName: string | null;
  currency: string;
  clientPrice: string | null;
  publicPrice: string | null;
  needsCheck: boolean;
  archived?: boolean;
  /** For an archived card: the areas it was in, as grey read-only labels (OD-03). */
  areaLabels?: string[];
  quantity?: string | null;
};

/**
 * The Library's product tile (founder, 27 Dec 2026, his pick of three, "Photo only, name under", to give the photo more room):
 * only the photo is a tile, square and white; the name stands under it on one line, then the supplier and the price on one quiet line.
 * Brand and type are on the product itself (the type is the pill row above the grid). Every tile is the same size whatever its text.
 */
export function ProductCard({ p, href, mark, tickRoom }: { p: ProductCardData; href: string; /** The Library puts a tick at the photo's top left, so the "Check" label stands beside it. */ tickRoom?: boolean; /** A small label on the photo, such as where the product stands in a project. */ mark?: React.ReactNode }) {
  const price = p.clientPrice ?? p.publicPrice;
  const facts = [p.quantity != null ? `× ${Number(p.quantity)}` : null, p.supplierName, price ? formatMoney(price, p.currency) : null].filter(Boolean);
  return (
    <Link href={href} className="group flex h-full flex-col" title={[p.title, p.brand ? `by ${p.brand}` : null, p.groupName].filter(Boolean).join(" · ")}>
      <div className="relative aspect-square overflow-hidden rounded-[20px] border border-hairline bg-white shadow-card transition-shadow group-hover:shadow-lift group-data-[chosen]/tile:outline group-data-[chosen]/tile:outline-[2.5px] group-data-[chosen]/tile:outline-offset-2 group-data-[chosen]/tile:outline-[#161616]">
        {p.imageUrl ? (
          <Image src={p.imageUrl} alt="" fill sizes="(max-width: 768px) 100vw, 400px" className="object-contain p-2 transition-transform duration-300 group-hover:scale-[1.02]" />
        ) : (
          <span className="absolute inset-0 grid place-items-center font-display italic text-[17px] text-ink-muted">No photo yet</span>
        )}
        {p.needsCheck && <span className={`absolute top-3 pill pill-yellow ${tickRoom ? "left-[42px]" : "left-3"}`}>Check</span>}
        {p.archived && <span className="absolute right-3 top-3 pill">Archived</span>}
        {mark && <span className="absolute left-3 bottom-3 rounded-full bg-surface">{mark}</span>}
      </div>
      <div className="px-1 pt-3 pb-1.5">
        <h3 className="truncate font-display text-[21px] leading-[1.15]">{p.title}</h3>
        <p className="num mt-1 min-h-[19px] truncate text-[13px] text-ink-muted">{facts.join("  ·  ")}</p>
        {p.areaLabels && (
          <p className="mt-2 flex min-h-[22px] gap-1.5 overflow-hidden" aria-label="Areas it was in" data-area-labels>
            {p.areaLabels.slice(0, 2).map((a) => <span key={a} className="area-label shrink-0">{a}</span>)}
            {p.areaLabels.length > 2 && <span className="area-label num shrink-0">+{p.areaLabels.length - 2}</span>}
          </p>
        )}
      </div>
    </Link>
  );
}
