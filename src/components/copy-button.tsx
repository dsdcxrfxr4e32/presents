"use client";
import { useState } from "react";

/** Copies a text, and says so for a moment. The text stays visible next to it to copy by hand. */
export function CopyButton({ text, label = "Copy link", className = "btn-primary min-h-[36px] text-[13px] px-4" }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className={className} onClick={async () => {
      try {
        await navigator.clipboard.writeText(text);
        setDone(true);
        window.setTimeout(() => setDone(false), 2000);
      } catch { /* copy by hand */ }
    }}>
      {done ? "Copied" : label}
    </button>
  );
}
