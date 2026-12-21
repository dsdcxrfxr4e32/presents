"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** The tray is a slide-over: Escape closes it the way the backdrop and the × do, and focus starts on its title. */
export function EscapeToClose({ href, focusId }: { href: string; focusId: string }) {
  const router = useRouter();
  useEffect(() => {
    document.getElementById(focusId)?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) router.push(href);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router, href, focusId]);
  return null;
}
