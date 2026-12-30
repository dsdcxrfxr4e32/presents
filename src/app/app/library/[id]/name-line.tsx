"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { IconPencil } from "@/components/icons";
import { setField } from "../field-actions";

/**
 * The product's name with a pencil beside it, shown while the pointer is on the name (founder, 30 Dec 2026: "An edit
 * button should also appear next to the each product's name"). It works like the pencils on the facts below: the name
 * turns into a field with Save and Cancel, Enter saves, Escape leaves it as it was.
 */
export function NameLine({ cardId, name, from }: { cardId: string; name: string; from?: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const pencil = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); setError(null); requestAnimationFrame(() => pencil.current?.focus()); };
  const save = () => start(async () => {
    const r = await setField(cardId, "title", value, from);
    if ("error" in r) { setError(r.error); return; }
    router.refresh(); close();
  });
  if (open) return (
    <div className="mt-2" data-name-edit>
      <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); save(); }}
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setValue(name); close(); } }}>
        <input autoFocus value={value} maxLength={200} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.currentTarget.select()} aria-label="Product name"
          className="input h-12 flex-1 min-w-0 font-name" style={{ fontSize: 26, lineHeight: 1.1 }} />
        <button type="submit" disabled={busy} className="btn-primary !min-h-9 !px-3.5 text-[13px]" data-name-save>{busy ? "Saving…" : "Save"}</button>
        <button type="button" onClick={() => { setValue(name); close(); }} className="h-9 px-2 text-[13px] text-ink-muted hover:text-ink">Cancel</button>
      </form>
      {error && <p className="mt-1 text-xs text-[#C23A2B]" role="alert">{error}</p>}
    </div>
  );
  return (
    <div className="group/name mt-2 flex items-start gap-2">
      <h1 className="page-title font-name min-w-0">{name}</h1>
      <button ref={pencil} type="button" onClick={() => { setValue(name); setOpen(true); }} aria-label="Edit the name" title="Edit the name"
        className="mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-[8px] text-ink-muted opacity-0 transition-opacity hover:bg-hover hover:text-ink focus-visible:opacity-100 group-hover/name:opacity-100" data-name-pencil>
        <IconPencil size={16} />
      </button>
    </div>
  );
}
