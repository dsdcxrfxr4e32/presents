"use client";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";

// The address the browser really shows. After "back" this slot can stay mounted with the address it was opened on,
// so the pop-up reads the window itself.
const watchAddress = (tell: () => void) => {
  const t = window.setInterval(tell, 150);
  window.addEventListener("popstate", tell);
  return () => { window.clearInterval(t); window.removeEventListener("popstate", tell); };
};
const addressNow = () => window.location.pathname;

export function ProductPop({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const open = /^\/app\/library\/[^/]+$/.test(useSyncExternalStore(watchAddress, addressNow, () => ""));
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && t.closest("input, textarea, select, [contenteditable], [role=menu]")) return;
      router.back();
    };
    window.addEventListener("keydown", onKey);
    const was = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    box.current?.focus();
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = was; };
  }, [router, open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-ink/35 p-4 md:p-8 flex justify-center" data-product-pop onPointerDown={(e) => { if (e.target === e.currentTarget) router.back(); }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Product"
        className="relative w-full max-w-[1260px] h-full overflow-y-auto rounded-[20px] bg-canvas border border-subtle shadow-2xl p-6 md:p-8 outline-none" data-product-pop-box>
        <button type="button" onClick={() => router.back()} aria-label="Close" title="Close (Esc)"
          className="sticky top-0 float-right z-10 h-9 w-9 rounded-full bg-surface border border-subtle grid place-items-center text-[18px] leading-none text-ink-secondary hover:text-ink" data-product-pop-close>×</button>
        {children}
      </div>
    </div>
  );
}
