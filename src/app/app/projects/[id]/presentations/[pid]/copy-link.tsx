"use client";
import { useState } from "react";

/** Copies the client link, and says so for a moment. */
export function CopyLink({ url }: { url: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="btn-primary min-h-[36px] text-[13px] px-4" onClick={async () => {
      try {
        await navigator.clipboard.writeText(url);
        setDone(true);
        window.setTimeout(() => setDone(false), 2000);
      } catch { /* the link stays visible to copy by hand */ }
    }}>
      {done ? "Copied" : "Copy link"}
    </button>
  );
}
