"use client";

import { useId, useRef, useSyncExternalStore } from "react";

const noop = () => () => {};

/** Today's date where the person is, as YYYY-MM-DD. */
export function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** A date the person picks or types, with a Today shortcut. Nothing is filled in unless they ask. */
export function DateField({ name, label, defaultValue, hint }: { name: string; label: string; defaultValue: string | null; hint?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const id = useId();
  return (
    <div>
      <div className="field-label">
        <span className="flex items-baseline justify-between gap-2">
          <label htmlFor={id}>{label}</label>
          <button type="button" className="text-[11px] font-normal text-ink-secondary hover:text-ink underline underline-offset-2"
            aria-label={`${label}: today`} onClick={() => { if (ref.current) ref.current.value = localToday(); }}>
            Today
          </button>
        </span>
      </div>
      <span className="block w-[160px]"><input ref={ref} id={id} className="input num" type="date" name={name} defaultValue={defaultValue ?? ""} min="2000-01-01" max="2100-12-31" /></span>
      {hint && <span className="block text-[11px] text-ink-muted mt-1">{hint}</span>}
    </div>
  );
}

/** Sends the person's own today with the form; the server uses its own date if this is empty. */
export function TodayInput({ name = "today" }: { name?: string }) {
  const value = useSyncExternalStore(noop, localToday, () => "");
  return <input type="hidden" name={name} value={value} readOnly />;
}
