"use client";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { IconClose } from "@/components/icons";
import { useRouter } from "next/navigation";

// The address the browser really shows. After "back" this slot can stay mounted with the address it was opened on,
// so the pop-up reads the window itself.
const watchAddress = (tell: () => void) => {
  const t = window.setInterval(tell, 150);
  window.addEventListener("popstate", tell);
  return () => { window.clearInterval(t); window.removeEventListener("popstate", tell); };
};
const addressNow = () => window.location.pathname;

/** `edit`: the narrow, tall window of the product form (founder, 24 Dec 2026). Once something in it was touched, only its own buttons close it. */
export function ProductPop({ children, edit = false }: { children: React.ReactNode; edit?: boolean }) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  const open = (edit ? /^\/app\/library\/[^/]+\/edit$/ : /^\/app\/library\/[^/]+$/).test(useSyncExternalStore(watchAddress, addressNow, () => ""));
  useEffect(() => {
    if (!open) return;
    touched.current = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && t.closest("input, textarea, select, [contenteditable], [role=menu], dialog")) return;
      if (touched.current) return;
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
    <div className="fixed inset-0 z-50 bg-ink/35 p-4 md:p-8 flex justify-center" data-product-pop onPointerDown={(e) => { if (e.target === e.currentTarget && !touched.current) router.back(); }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={edit ? "Edit product" : "Product"}
        onInput={edit ? () => { touched.current = true; } : undefined} onPaste={edit ? () => { touched.current = true; } : undefined}
        onClick={edit ? (e) => { if ((e.target as HTMLElement).closest("form button")) touched.current = true; } : undefined}
        className={`relative w-full ${edit ? "max-w-[620px]" : "max-w-[700px]"} h-full overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden rounded-[20px] bg-canvas border border-subtle shadow-2xl ${edit ? "px-5 pt-5 pb-0 md:px-7 md:pt-7" : "p-6 md:p-8"} outline-none`} data-product-pop-box>
        <button type="button" onClick={() => router.back()} aria-label="Close" title="Close (Esc)"
          className="sticky top-0 float-right z-10 h-9 w-9 rounded-full bg-surface border border-subtle grid place-items-center text-[18px] leading-none text-ink-secondary hover:text-ink" data-product-pop-close><IconClose /></button>
        {children}
      </div>
    </div>
  );
}
