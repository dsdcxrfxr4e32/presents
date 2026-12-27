"use client";
import { useEffect, useState } from "react";

/**
 * Three sizes for the Library's tiles (founder, 27 Dec 2026: "see either bigger cards or smaller cards by reducing the
 * columns of the page"; his pick of three, "Three sizes"). The choice is kept on this computer.
 */
const SIZES = [{ key: "s", label: "Small tiles", n: 4, px: 190 }, { key: "m", label: "Medium tiles", n: 3, px: 250 }, { key: "l", label: "Large tiles", n: 2, px: 380 }] as const;
type Key = (typeof SIZES)[number]["key"];
const KEEP = "presents_tile";

function Dots({ n }: { n: number }) {
  const g = 16 / n;
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden fill="currentColor">
      {Array.from({ length: n * n }, (_, i) => <rect key={i} x={(i % n) * g + 0.8} y={Math.floor(i / n) * g + 0.8} width={g - 1.6} height={g - 1.6} rx="1.2" />)}
    </svg>
  );
}

export function TileSize() {
  const [size, setSize] = useState<Key>("m");
  const apply = (k: Key) => document.documentElement.style.setProperty("--tile", `${SIZES.find((x) => x.key === k)!.px}px`);
  useEffect(() => {
    const k = window.localStorage.getItem(KEEP);
    if (k === "s" || k === "l") { setSize(k); apply(k); }
    return () => { document.documentElement.style.removeProperty("--tile"); };
  }, []);
  const pick = (k: Key) => { setSize(k); apply(k); try { window.localStorage.setItem(KEEP, k); } catch { /* private window */ } };
  return (
    <div className="ml-auto inline-flex shrink-0 gap-0.5 rounded-[12px] border border-hairline bg-surface p-[3px]" role="group" aria-label="Size of the tiles" data-tile-size>
      {SIZES.map((x) => (
        <button key={x.key} type="button" title={x.label} aria-label={x.label} aria-pressed={size === x.key} onClick={() => pick(x.key)}
          className={`grid h-8 w-[38px] place-items-center rounded-[9px] ${size === x.key ? "bg-[#161616] text-white" : "text-ink-muted hover:text-ink hover:bg-hover"}`}>
          <Dots n={x.n} />
        </button>
      ))}
    </div>
  );
}
