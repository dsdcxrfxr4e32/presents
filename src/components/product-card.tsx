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
 * The workspace product card (design reference 02): photo on a warm mat, serif name, quiet facts.
 * Every card is the same size whatever its text (founder, 27 Dec 2026): the name always takes two lines and the type line always has its room.
 */
export function ProductCard({ p, href, mark, tickRoom }: { p: ProductCardData; href: string; /** The Library puts a tick at the photo's top left, so the "Check" label stands beside it. */ tickRoom?: boolean; /** A small label on the photo, such as where the product stands in a project. */ mark?: React.ReactNode }) {
  const price = p.clientPrice ?? p.publicPrice;
  return (
    <Link href={href} className="group flex h-full flex-col rounded-[24px] bg-surface border border-hairline shadow-card p-2.5 transition-shadow hover:shadow-lift">
      <div className="relative aspect-[4/3] rounded-[16px] bg-matte overflow-hidden">
        {p.imageUrl ? (
          <Image src={p.imageUrl} alt="" fill sizes="(max-width: 768px) 100vw, 320px" className="object-contain p-5 mix-blend-multiply transition-transform duration-300 group-hover:scale-[1.02]" />
        ) : (
          <span className="absolute inset-0 grid place-items-center font-display italic text-[17px] text-ink-muted">No photo yet</span>
        )}
        {p.needsCheck && <span className={`absolute top-3 pill pill-yellow ${tickRoom ? "left-[42px]" : "left-3"}`}>Check</span>}
        {p.archived && <span className="absolute right-3 top-3 pill">Archived</span>}
        {mark && <span className="absolute left-3 bottom-3 rounded-full bg-surface">{mark}</span>}
      </div>
      <div className="flex flex-1 flex-col px-2.5 pt-4 pb-2">
        <h3 className="font-display text-[21px] leading-[1.15] line-clamp-2 min-h-[2.3em]">{p.title}</h3>
        <p className="mt-1 text-[13px] text-ink-secondary truncate">{p.brand ? <>by {p.brand}</> : <span className="text-ink-muted">Brand not set</span>}</p>
        <dl className="mt-4 pt-3 border-t border-hairline space-y-1.5 text-[13px]">
          {p.quantity != null && (
            <div className="flex justify-between gap-3"><dt className="text-ink-muted">Quantity</dt><dd className="num">{Number(p.quantity)}</dd></div>
          )}
          <div className="flex justify-between gap-3"><dt className="text-ink-muted">Supplier</dt><dd className="truncate">{p.supplierName ?? <span className="text-ink-muted">Not set</span>}</dd></div>
          <div className="flex justify-between gap-3">
            <dt className="text-ink-muted">{p.clientPrice ? "Client price" : "Retail price"}</dt>
            <dd className="num">{price ? formatMoney(price, p.currency) : <span className="text-ink-muted">Not set</span>}</dd>
          </div>
        </dl>
        <p className="mt-3 min-h-[22px]">{p.groupName && <span className="pill pill-neutral">{p.groupName}</span>}</p>
        {p.areaLabels && p.areaLabels.length > 0 && (
          <p className="mt-2 flex flex-wrap gap-1.5" aria-label="Areas it was in" data-area-labels>
            {p.areaLabels.slice(0, 4).map((a) => <span key={a} className="area-label">{a}</span>)}
            {p.areaLabels.length > 4 && <span className="area-label num">+{p.areaLabels.length - 4}</span>}
          </p>
        )}
      </div>
    </Link>
  );
}
