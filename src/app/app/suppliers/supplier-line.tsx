"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { IconPencil } from "@/components/icons";
import { setSupplierField, type SupplierLineField } from "./actions";

/**
 * One line of a supplier's details with a pencil at its right, shown while the pointer is on that line (founder, 28 Dec 2026:
 * "This needs to be also with a pencil icon for every field"), the same as a product's facts. The pencil turns the line into a
 * field with Save and Cancel; Enter saves (in the notes, Enter is a new line), Escape leaves it as it was.
 */
export function SupplierLine({ id, field, label, raw, long = false, children }: {
  id: string; field: SupplierLineField; label: string; raw: string; long?: boolean; children: React.ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(raw);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const pencil = useRef<HTMLButtonElement>(null);
  const empty = !raw;
  const close = () => { setOpen(false); setError(null); requestAnimationFrame(() => pencil.current?.focus()); };
  const save = () => start(async () => {
    const r = await setSupplierField(id, field, value);
    if ("error" in r) { setError(r.error); return; }
    router.refresh(); close();
  });
  const buttons = (<>
    <button type="submit" disabled={busy} className="btn-primary !min-h-9 !px-3.5 text-[13px]" data-line-save>{busy ? "Saving…" : "Save"}</button>
    <button type="button" onClick={() => { setValue(raw); close(); }} className="h-9 px-2 text-[13px] text-ink-muted hover:text-ink">Cancel</button>
  </>);
  return (
    <div className={`group/line px-6 flex gap-4 ${long ? "items-start" : "items-center"} ${open ? "bg-subtle py-2" : "py-1.5"}`} data-line={field}>
      <dt className={`w-[150px] shrink-0 text-ink-muted ${long ? "pt-1.5" : ""} ${empty && !open ? "opacity-55" : ""}`}>{label}</dt>
      {open ? (
        <dd className="flex-1 min-w-0">
          <form className={long ? "space-y-2" : "flex items-center gap-2"} onSubmit={(e) => { e.preventDefault(); save(); }}
            onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setValue(raw); close(); } }}>
            {long ? (
              <textarea autoFocus rows={4} maxLength={2000} value={value} onChange={(e) => setValue(e.target.value)} aria-label={label} className="input w-full" placeholder="Trade terms, discounts, who to call for samples" />
            ) : (
              <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.currentTarget.select()} aria-label={label}
                type={field === "contactEmail" ? "email" : "text"} inputMode={field === "contactPhone" ? "tel" : undefined} required={field === "name"} className="input h-9 flex-1 min-w-0" />
            )}
            {long ? <div className="flex items-center justify-end gap-2">{buttons}</div> : buttons}
          </form>
          {error && <p className="mt-1 text-xs text-[#C23A2B]" role="alert">{error}</p>}
        </dd>
      ) : (
        <>
          <dd className={`flex-1 min-w-0 py-1.5 break-words ${empty ? "text-ink-muted opacity-55" : ""}`}>{empty ? "Not set" : children}</dd>
          <button ref={pencil} type="button" onClick={() => { setValue(raw); setOpen(true); }} aria-label={`Edit ${label.toLowerCase()}`} title={`Edit ${label.toLowerCase()}`}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] text-ink-muted opacity-0 transition-opacity hover:bg-hover hover:text-ink focus-visible:opacity-100 group-hover/line:opacity-100" data-line-edit>
            <IconPencil size={15} />
          </button>
        </>
      )}
    </div>
  );
}
