"use client";
import { useEffect, useRef, useState } from "react";
import { PasteSpot } from "./empty-hints";
import type { Dropped } from "./drops";

/**
 * A click on an empty spot of the canvas asks one thing (founder, 23 Dec 2026): a new product, or a new area.
 * Whichever she picks goes where she clicked. Pressing Ctrl or ⌘ + V while it asks takes the link straight in,
 * so "click anywhere and paste" stays two moves.
 */
export function AddSpot({ at, areaName, product, area, mac, onTake, onArea, onPickPictures, onClose }: {
  /** Where she clicked, inside the nearest positioned parent. */
  at: { x: number; y: number };
  /** The area she clicked in, if any: a new product goes into it. */
  areaName?: string | null;
  /** Which of the two she may do. With one only, the question is skipped. */
  product: boolean;
  area: boolean;
  mac: boolean;
  onTake: (d: Dropped) => void;
  onArea: (name: string) => void;
  onPickPictures?: () => void;
  onClose: () => void;
}) {
  const [step, setStep] = useState<"ask" | "product" | "area">(product && area ? "ask" : product ? "product" : "area");
  const box = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const name = useRef<HTMLInputElement>(null);
  useEffect(() => { if (step === "ask") first.current?.focus(); if (step === "area") name.current?.focus(); }, [step]);
  // A press anywhere else puts it away.
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [onClose]);

  const row = "w-full flex items-center gap-3 rounded-[11px] px-3 py-2.5 text-left hover:bg-hover focus-visible:bg-hover outline-none";
  const icon = "h-9 w-9 shrink-0 rounded-[9px] bg-matte grid place-items-center text-ink";
  return (
    <div ref={box} className="absolute z-30" style={{ left: at.x, top: at.y }} data-add-spot={step} data-no-gesture
      onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
        if (step === "ask" && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
          e.preventDefault();
          const items = [...(box.current?.querySelectorAll<HTMLButtonElement>("[data-add]") ?? [])];
          items[(items.indexOf(document.activeElement as HTMLButtonElement) + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
        }
      }}>
      {step === "ask" && (
        <div role="menu" aria-label="Add here" className="w-[272px] rounded-[16px] bg-surface border border-strong shadow-lift p-1.5">
          <button ref={first} type="button" role="menuitem" className={row} data-add="product" onClick={() => setStep("product")}>
            <span className={icon} aria-hidden>
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="4" y="4" width="16" height="16" rx="3.5" /><circle cx="9.5" cy="9.5" r="1.5" fill="currentColor" stroke="none" /><path d="M5.5 17l4.5-4.5 3 3 2.5-2.5 3 3.5" strokeLinejoin="round" /></svg>
            </span>
            <span className="min-w-0">
              <span className="block text-[14px] font-medium text-ink">New product</span>
              <span className="block text-[12px] text-ink-secondary truncate">{areaName ? <>Into {areaName}</> : <>Paste its link, or press {mac ? "⌘V" : "Ctrl+V"} now</>}</span>
            </span>
          </button>
          <button type="button" role="menuitem" className={row} data-add="area" onClick={() => setStep("area")}>
            <span className={icon} aria-hidden>
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="3.2 2.6"><rect x="3.5" y="5" width="17" height="14" rx="3" /></svg>
            </span>
            <span className="min-w-0">
              <span className="block text-[14px] font-medium text-ink">New area</span>
              <span className="block text-[12px] text-ink-secondary truncate">A room, a terrace, the curtains</span>
            </span>
          </button>
        </div>
      )}
      {step === "product" && (
        <div>
          {areaName && <p className="mb-1.5 inline-block rounded-full bg-ink text-surface text-[11px] px-2.5 py-1 max-w-[340px] truncate" data-add-into>Into {areaName}</p>}
          <PasteSpot mac={mac} onTake={onTake} onClose={onClose} onPickPictures={onPickPictures} className="relative" />
        </div>
      )}
      {step === "area" && (
        <form className="rounded-[14px] bg-surface border border-strong shadow-lift p-1.5 flex items-center gap-1.5 w-[340px]" data-area-spot
          onSubmit={(e) => { e.preventDefault(); const v = name.current?.value.trim() ?? ""; if (v) { onArea(v); onClose(); } }}>
          <input ref={name} maxLength={120} placeholder="Area name, e.g. Terrace" aria-label="New area name" className="input h-9 flex-1 min-w-0 text-[13px]" data-area-input
            onBlur={(e) => { if (!e.currentTarget.value.trim()) onClose(); }} />
          <button className="btn-primary min-h-[36px] text-[13px] px-3.5">Add</button>
        </form>
      )}
    </div>
  );
}
