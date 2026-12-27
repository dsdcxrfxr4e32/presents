"use client";
import { useState } from "react";

/**
 * Under the supplier price: what it was before, and "Price history", which opens the dated list of quotes, projects
 * and hand changes (founder, 27 Dec 2026; his pick of three, "A line under the price"). Nothing opens by itself.
 */
export function PriceTrail({ was, rows }: { was: string | null; rows: { day: string; what: string; price: string }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-price-trail>
      <p className="mt-0.5 text-xs text-ink-muted">
        {was && <>{was} · </>}
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
          className="text-ink underline underline-offset-[3px] hover:no-underline">{open ? "Hide the price history" : "Price history"}</button>
      </p>
      {open && (
        <ol className="mt-2 mb-1 overflow-hidden rounded-[12px] border border-hairline bg-white text-[13px] divide-y divide-[var(--border-hairline)]" data-price-list>
          {rows.map((r, i) => (
            <li key={i} className="flex items-baseline gap-3 px-3 py-2">
              <span className="num w-[92px] shrink-0 whitespace-nowrap text-ink-muted">{r.day}</span>
              <span className="min-w-0 flex-1 truncate" title={r.what}>{r.what}</span>
              <span className="num shrink-0">{r.price}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
