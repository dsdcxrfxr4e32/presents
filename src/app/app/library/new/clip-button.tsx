"use client";

import { useEffect, useRef, useState } from "react";
import { clipButtonCode } from "@/lib/clip-button";

/**
 * The "Save to presents" button as the designer picks it up: she drags it to her bookmarks bar once. Its address
 * is the button's own small program, set after the page loads because React rightly refuses such addresses in markup.
 */
export function ClipButton({ compact = false }: { compact?: boolean }) {
  const ref = useRef<HTMLAnchorElement>(null);
  const [mac, setMac] = useState(false);
  const [pressed, setPressed] = useState(false);
  useEffect(() => {
    ref.current?.setAttribute("href", clipButtonCode(window.location.origin));
    setMac(/mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent));
  }, []);
  return (
    <div data-clip-get>
      <div className="flex flex-wrap items-center gap-3">
        {/* A plain link on purpose: browsers keep a dragged link as a bookmark, with its words as the bookmark's name. */}
        <a ref={ref} href="#save-to-presents" draggable className="btn-primary cursor-grab active:cursor-grabbing" data-clip-button
          onClick={(e) => { e.preventDefault(); setPressed(true); }}>Save to presents</a>
        <span className="text-[13px] text-ink-secondary">Drag this button up to your bookmarks bar.</span>
      </div>
      {pressed && <p className="mt-2 text-[13px]" role="status" data-clip-pressed>It works from a shop&apos;s page. Drag it to your bookmarks bar first, then press it there.</p>}
      {!compact && (
        <p className="mt-2 text-[12px] text-ink-secondary">
          No bookmarks bar? Press {mac ? "⌘⇧B" : "Ctrl+Shift+B"} to show it. You do this once on each computer.
        </p>
      )}
    </div>
  );
}
