"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Reloads the page's data every few seconds while something runs on the server, for at most a few minutes. */
export function AutoRefresh({ seconds = 8, forMinutes = 4 }: { seconds?: number; forMinutes?: number }) {
  const router = useRouter();
  useEffect(() => {
    const until = Date.now() + forMinutes * 60_000;
    const t = setInterval(() => {
      if (Date.now() > until || document.hidden) return;
      router.refresh();
    }, seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds, forMinutes]);
  return null;
}
