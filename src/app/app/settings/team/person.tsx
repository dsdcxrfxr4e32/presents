"use client";
import { useEffect, useRef, useState } from "react";
import { revokeUser, setRole } from "./actions";
import { ROLE_LABEL, ROLE_SAYS, type TeamRole } from "./roles";

/** One of three roles per person (founder, 28 Dec 2026, "Three roles, designer by default"): a click sets it at once. */
export function RoleSwitch({ userId, role, name, locked }: { userId: string; role: TeamRole; name: string; locked?: string | null }) {
  return (
    <div className="p-5 flex flex-wrap items-center gap-x-4 gap-y-2" data-role-of={userId}>
      <form action={setRole} className="inline-flex shrink-0 gap-0.5 rounded-[12px] border border-hairline bg-surface p-[3px]" role="group" aria-label={`Role of ${name}`}>
        <input type="hidden" name="userId" value={userId} />
        {(Object.keys(ROLE_LABEL) as TeamRole[]).map((r) => (
          <button key={r} name="role" value={r} aria-pressed={role === r} disabled={!!locked || role === r} data-role={r}
            className={`h-9 rounded-[9px] px-4 text-[13.5px] ${role === r ? "bg-[#161616] text-white font-medium" : "text-ink-secondary hover:bg-hover hover:text-ink disabled:opacity-50 disabled:hover:bg-transparent"}`}>{ROLE_LABEL[r]}</button>
        ))}
      </form>
      <p className="flex-1 min-w-[240px] text-sm text-ink-secondary">{locked ?? ROLE_SAYS[role]}</p>
    </div>
  );
}

/** Removing a person asks once (founder, 28 Dec 2026): it logs them off at once and cannot be taken back with Undo. */
export function RevokeButton({ userId, name }: { userId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (open && d && !d.open) d.showModal(); }, [open]);
  return (
    <>
      <button type="button" className="btn-quiet btn-danger" onClick={() => setOpen(true)} data-revoke={userId}>Remove</button>
      {open && (
        <dialog ref={ref} aria-label={`Remove ${name}`} onClose={() => setOpen(false)} onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}
          className="m-auto w-[min(440px,calc(100vw/var(--ui,1)-2rem))] rounded-[20px] bg-surface text-ink border border-hairline shadow-lift p-0 backdrop:bg-black/30" data-revoke-ask>
          <div className="p-6">
            <h2 className="font-display text-[22px] leading-tight">Remove {name} from the studio?</h2>
            <p className="mt-2 text-sm text-ink-secondary">They are logged off now and cannot sign in again. Their projects and products stay.</p>
            <form action={revokeUser} className="mt-5 flex justify-end gap-2">
              <input type="hidden" name="userId" value={userId} />
              <button type="button" className="btn-quiet border border-hairline" onClick={() => setOpen(false)}>Cancel</button>
              <button className="btn-primary" data-revoke-yes>Yes, remove</button>
            </form>
          </div>
        </dialog>
      )}
    </>
  );
}

/** The role as one small menu (for a list with one line per person). */
export function RoleMenu({ userId, role, name, locked }: { userId: string; role: TeamRole; name: string; locked?: boolean }) {
  return (
    <form action={setRole} data-role-of={userId}>
      <input type="hidden" name="userId" value={userId} />
      <select name="role" defaultValue={role} disabled={locked} aria-label={`Role of ${name}`} onChange={(e) => e.currentTarget.form?.requestSubmit()}
        className="h-9 w-[132px] rounded-[9px] border border-hairline bg-surface px-3 text-[13.5px] text-ink disabled:opacity-60">
        {(Object.keys(ROLE_LABEL) as TeamRole[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
      </select>
    </form>
  );
}
