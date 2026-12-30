"use client";
import { SHEET_IMPORT } from "@/lib/sheet-switch";
import { useEffect, useRef, useState } from "react";
import { asLink, readPaste, type Dropped } from "./drops";

/**
 * The small field that appears where she clicked: Ctrl or ⌘ + V and the link (or a copied screenshot) is in.
 * Typing an address and pressing Enter does the same.
 */
export function PasteSpot({ onTake, onClose, onPickPictures, mac, className = "", style }: {
  onTake: (d: Dropped) => void;
  onClose: () => void;
  /** Offers photos from her computer beside the field. */
  onPickPictures?: () => void;
  mac: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  const [text, setText] = useState("");
  const [wrong, setWrong] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const send = () => {
    const url = asLink(text);
    if (!url) { setWrong(true); return; }
    onTake({ files: [], urls: [url], cardId: null });
    onClose();
  };
  return (
    <form className={`rounded-[14px] bg-surface border border-strong shadow-lift p-1.5 flex items-center gap-1.5 w-[340px] ${className}`} style={style}
      data-paste-spot data-no-gesture onSubmit={(e) => { e.preventDefault(); send(); }} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <input ref={input} value={text} maxLength={2000} aria-label="Paste a product's web link" aria-invalid={wrong || undefined}
        placeholder={`Paste a link here (${mac ? "⌘V" : "Ctrl+V"})`}
        onChange={(e) => { setText(e.target.value); setWrong(false); }}
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } }}
        onBlur={(e) => { if (!text.trim() && !e.currentTarget.form?.contains(e.relatedTarget as Node | null)) onClose(); }}
        onPaste={(e) => {
          const d = readPaste(e.clipboardData);
          if (!d.files.length && !d.urls.length) return; // plain text goes into the field, for Enter
          e.preventDefault();
          onTake(d);
          onClose();
        }}
        className="input h-9 flex-1 min-w-0 text-[13px]" data-paste-input />
      <button className="btn-primary min-h-[36px] text-[13px] px-3.5" disabled={!text.trim()}>Add</button>
      {onPickPictures && (
        <button type="button" className="h-9 w-9 shrink-0 grid place-items-center rounded-[10px] text-ink-secondary hover:text-ink hover:bg-hover" data-paste-photos
          title="Choose photos from your computer" aria-label="Choose photos from your computer" onClick={() => { onPickPictures(); onClose(); }}>
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden><rect x="3.5" y="5" width="17" height="14" rx="3" /><circle cx="9" cy="10" r="1.6" fill="currentColor" stroke="none" /><path d="M5 17l5-5 3.5 3.5L16 13l3.5 4" strokeLinejoin="round" /></svg>
        </button>
      )}
      {wrong && <p role="alert" className="absolute left-2 top-full mt-1.5 rounded-[8px] bg-ink text-surface text-[12px] px-2.5 py-1">That doesn&rsquo;t look like a web link.</p>}
    </form>
  );
}

export const useMac = () => {
  const [mac, setMac] = useState(false);
  useEffect(() => { setMac(/Mac|iPhone|iPad/.test(navigator.platform)); }, []);
  return mac;
};

/**
 * What an empty project shows (founder, 22 Dec 2026): no example to study and nothing to read up on, only the
 * one thing a designer can do right now, with a small picture: drag photos in, or click it to choose them.
 * It no longer suggests pasting a link (founder, 30 Dec 2026: "they will do it through the chrome extension").
 */
export function EmptyHints({ onPickPictures, onPickSheet, compact = false, busy = null }: {
  onPickPictures: () => void;
  /** A studio that already keeps the project in Excel can bring the sheet in as it is. One quiet line, below the two moves. */
  onPickSheet?: () => void;
  /** A slimmer version for a project that already has areas on its canvas. */
  compact?: boolean;
  /** Shown in place of the hints' small print while something is being started. */
  busy?: string | null;
}) {
  const tile = "group flex flex-col text-left rounded-[24px] bg-surface border border-hairline shadow-card hover:shadow-lift hover:border-strong transition-shadow p-7 w-[380px]";
  const art = "block w-full rounded-[16px] bg-matte h-[150px]";
  const title = "block font-display leading-tight mt-5 text-[25px] whitespace-nowrap";
  const sub = "block mt-1.5 text-[13px] leading-relaxed text-ink-secondary";
  if (compact) {
    // A project whose areas are already on the canvas: one slim bar under them says the same.
    const half = "h-11 px-4 rounded-full inline-flex items-center gap-2.5 text-[14px] text-ink hover:bg-hover";
    return (
      <div className="relative rounded-full bg-surface border border-hairline shadow-lift p-1.5 inline-flex items-center gap-1" data-empty-hints>
        <button type="button" className={half} onClick={onPickPictures} data-hint="photos">
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden><rect x="3.5" y="5" width="17" height="14" rx="3" /><circle cx="9" cy="10" r="1.6" fill="currentColor" stroke="none" /><path d="M5 17l5-5 3.5 3.5L16 13l3.5 4" strokeLinejoin="round" /></svg>
          Drag your photos in
        </button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-stretch justify-center gap-5" data-empty-hints>
      <button type="button" className={tile} onClick={onPickPictures} data-hint="photos">
        <span className={art} aria-hidden>
          <svg viewBox="0 0 300 150" className="h-full w-full" fill="none">
            <rect x="150" y="22" width="126" height="106" rx="14" stroke="var(--border-strong)" strokeWidth="2" strokeDasharray="7 7" />
            <g className="transition-transform duration-300 group-hover:translate-x-3">
              <rect x="34" y="44" width="62" height="62" rx="9" fill="var(--bg-surface)" stroke="var(--ink-secondary)" strokeWidth="1.6" transform="rotate(-9 65 75)" />
              <rect x="56" y="38" width="62" height="62" rx="9" fill="var(--bg-surface)" stroke="var(--ink-secondary)" strokeWidth="1.6" transform="rotate(5 87 69)" />
              <rect x="74" y="48" width="62" height="62" rx="9" fill="var(--bg-surface)" stroke="var(--ink-primary)" strokeWidth="1.8" />
              <circle cx="91" cy="66" r="6" fill="var(--ink-secondary)" opacity=".55" />
              <path d="M80 101 l17 -19 l12 12 l8 -8 l13 15 z" fill="var(--ink-secondary)" opacity=".55" />
            </g>
            <path d="M146 78 h44 m-13 -12 l13 12 l-13 12" stroke="var(--ink-primary)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        <span className={title}>Drag your photos in</span>
        <span className={sub}>{busy ?? "Photos, screenshots or whole folders, as many as you like. Or click here to choose them."}</span>
      </button>
      {SHEET_IMPORT && onPickSheet && !busy && (
        <p className="basis-full text-center text-[13px] text-ink-secondary" data-hint-sheet>
          Already keep this project in Excel? Drop the file here as it is, or <button type="button" className="underline underline-offset-4 hover:text-ink" onClick={onPickSheet} data-pick-sheet>choose it</button>.
        </p>
      )}
    </div>
  );
}
