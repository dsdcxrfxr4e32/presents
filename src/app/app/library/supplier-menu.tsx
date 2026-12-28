"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

/**
 * Library products of one supplier (founder, 28 Dec 2026, his pick of three, "A menu beside the search"):
 * a quiet button that opens the list's own filter menu, one row per supplier with its number of products.
 */
export function SupplierMenu({ options, on, all, total }: {
  /** Each supplier that has products in this tab: its name, how many, and the address that shows only them. */
  options: { id: string; name: string; n: number; href: string }[];
  on: string | null; all: string; total: number;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", away); window.addEventListener("keydown", key);
    return () => { window.removeEventListener("pointerdown", away); window.removeEventListener("keydown", key); };
  }, [open]);
  const chosen = options.find((o) => o.id === on);
  const rows = [{ id: "", name: "All suppliers", n: total, href: all }, ...options];
  return (
    <span ref={ref} className="relative mb-2">
      <button type="button" data-supplier-menu aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className="h-9 max-w-[300px] inline-flex items-center gap-2 rounded-[10px] border border-hairline bg-surface px-3.5 text-sm text-ink hover:border-strong">
        <span className="truncate">{chosen ? <><span className="text-ink-muted">Supplier:</span> <span className="font-semibold">{chosen.name}</span></> : "Supplier"}</span>
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full mt-1.5 z-50 w-[320px] rounded-[14px] border border-strong bg-surface pb-2 text-left text-[14px] text-ink shadow-[0_14px_34px_rgba(45,37,31,0.16)]">
          <div className="px-4 pt-3.5 pb-1.5 font-display text-[21px] leading-tight">Show supplier</div>
          <div className="max-h-[380px] overflow-y-auto px-1.5 [scrollbar-width:thin]">
            {rows.map((o) => {
              const ticked = (on ?? "") === o.id;
              return (
                <Link key={o.id || "all"} href={o.href} role="menuitemradio" aria-checked={ticked} title={o.name} data-supplier={o.id || "all"} onClick={() => setOpen(false)}
                  className={`mb-px flex h-[38px] w-full items-center gap-3 rounded-[9px] px-2.5 ${ticked ? "bg-[#EFEAE2] font-semibold text-[#161616]" : "text-[#4A423B] hover:bg-hover"}`}>
                  <span className="min-w-0 flex-1 truncate">{o.name}</span>
                  <span className="num shrink-0 text-[12.5px] font-normal text-ink-muted">{o.n}</span>
                  <span className="grid w-[14px] shrink-0 place-items-center" aria-hidden>
                    {ticked && <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="#161616" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 7.4l3 3 6-6.6" /></svg>}
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      )}
    </span>
  );
}
