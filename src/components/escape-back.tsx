"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Escape leads back to where the page was opened from (founder, 24 Dec 2026), unless she is typing or something else is open. */
export function EscapeBack({ href }: { href: string }) {
  const router = useRouter();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, textarea, select, [contenteditable], [role=dialog], [role=menu]"))) return;
      if (document.querySelector("[data-product-pop]")) return; // in the pop-up, Escape closes the pop-up
      router.push(href);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router, href]);
  return null;
}
