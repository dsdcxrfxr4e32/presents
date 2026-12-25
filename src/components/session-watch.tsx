"use client";

import { useEffect } from "react";
import { ELSEWHERE } from "@/lib/elsewhere";

/**
 * Notices when this login was opened on another computer, or, on the page that says so (`back`), when it was opened
 * here again from another tab. It asks only while somebody is at the computer: when the window comes to the front,
 * and at most once a minute while she works. A page left open asks nothing.
 */
export function SessionWatch({ back }: { back?: string }) {
  useEffect(() => {
    let last = Date.now();
    let gone = false;
    const ask = async (wait: number) => {
      if (gone || document.hidden || Date.now() - last < wait) return;
      last = Date.now();
      try {
        const { state } = (await (await fetch("/api/session", { cache: "no-store" })).json()) as { state: string };
        const to = back ? (state === "open" ? back : state === "out" ? "/login" : null)
          : state === "elsewhere" ? `${ELSEWHERE}?next=${encodeURIComponent(window.location.pathname + window.location.search)}` : null;
        if (to && !gone) { gone = true; window.location.assign(to); }
      } catch { /* offline: the next move asks again */ }
    };
    const front = () => void ask(3_000);
    const work = () => void ask(60_000);
    window.addEventListener("focus", front);
    document.addEventListener("visibilitychange", front);
    window.addEventListener("pointerdown", work, { passive: true });
    window.addEventListener("pointermove", work, { passive: true });
    window.addEventListener("keydown", work);
    return () => {
      gone = true;
      window.removeEventListener("focus", front);
      document.removeEventListener("visibilitychange", front);
      window.removeEventListener("pointerdown", work);
      window.removeEventListener("pointermove", work);
      window.removeEventListener("keydown", work);
    };
  }, [back]);
  return null;
}
