"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { IconPencil } from "@/components/icons";
import { setField, type EditField } from "../field-actions";

/**
 * One line of a product's facts with a pencil at its right, shown while the pointer is on that line (founder, 27 Dec 2026: "I need edit buttons right next to
 * every field", because Edit product at the foot is "easy to miss"). The pencil turns the line into a field with Save
 * and Cancel; Enter saves, Escape leaves it as it was.
 */
export function FactLine({ label, children, empty, cardId, field, raw, from, options }: {
  label: string; children: React.ReactNode; empty: boolean; cardId: string; field: EditField; raw: string; from?: string | null;
  /** For a supplier: the studio's suppliers to choose from. */
  options?: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(raw);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const pencil = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); setError(null); requestAnimationFrame(() => pencil.current?.focus()); };
  const save = () => start(async () => {
    const r = await setField(cardId, field, value, from);
    if ("error" in r) { setError(r.error); return; }
    router.refresh(); close();
  });
  const money = field === "publicPrice" || field === "tradePrice" || field === "clientPrice";
  return (
    <div className={`group/fact px-5 flex items-center has-[[data-price-list]]:items-start has-[[data-price-list]]:[&>dt]:pt-1.5 gap-4 ${open ? "bg-subtle py-2" : "py-1.5"}`} data-fact-empty={empty ? "" : undefined} data-fact={field}>
      <dt className={`w-[120px] shrink-0 text-ink-muted ${empty && !open ? "opacity-55" : ""}`}>{label}</dt>
      {open ? (
        <dd className="flex-1 min-w-0">
          <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); save(); }}
            onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setValue(raw); close(); } }}>
            {options ? (
              <select autoFocus value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }} className="input h-9 flex-1 min-w-0" aria-label={label}>
                <option value="">No supplier yet</option>
                {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            ) : (
              <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.currentTarget.select()} aria-label={label}
                inputMode={money ? "decimal" : undefined} className={`input h-9 flex-1 min-w-0 ${money ? "num" : ""}`} />
            )}
            <button type="submit" disabled={busy} className="btn-primary !min-h-9 !px-3.5 text-[13px]" data-fact-save>{busy ? "Saving…" : "Save"}</button>
            <button type="button" onClick={() => { setValue(raw); close(); }} className="h-9 px-2 text-[13px] text-ink-muted hover:text-ink">Cancel</button>
          </form>
          {error && <p className="mt-1 text-xs text-[#C23A2B]" role="alert">{error}</p>}
        </dd>
      ) : (
        <>
          <dd className="flex-1 min-w-0 py-1.5">{children}</dd>
          <button ref={pencil} type="button" onClick={() => { setValue(raw); setOpen(true); }} aria-label={`Edit ${label.toLowerCase()}`} title={`Edit ${label.toLowerCase()}`}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] text-ink-muted opacity-0 transition-opacity hover:bg-hover hover:text-ink focus-visible:opacity-100 group-hover/fact:opacity-100" data-fact-edit>
            <IconPencil size={15} />
          </button>
        </>
      )}
    </div>
  );
}
