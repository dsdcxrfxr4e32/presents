"use client";
import { useRef, useState } from "react";
import { CopyButton } from "@/components/copy-button";
import { LocalTime } from "@/components/local-time";
import { Submit } from "@/components/submit";
import { cancelInvite, inviteStudio } from "./actions";

export type InviteRow = { id: string; label: string; url: string; createdAt: string; state: "waiting" | "started" | "in"; studio: string | null };

const SAYS = { waiting: "Not used yet", started: "Set up, not signed in yet", in: "Studio is open" };
const PILL = { waiting: "pill-yellow", started: "pill-yellow", in: "pill-green" };

/** The founder's invitations for new studios: who it is for, a link to send, and what became of it. */
export function StudioInvites({ rows }: { rows: InviteRow[] }) {
  const form = useRef<HTMLFormElement>(null);
  return (
    <section className="rounded-[20px] bg-surface border border-hairline shadow-card overflow-hidden" data-invites>
      <div className="p-6">
        <h2 className="section-title">Invite a studio</h2>
        <p className="text-sm text-ink-secondary mt-1">Each link lets one studio in, free for them and for their whole team. Send it any way you like.</p>
        <form ref={form} action={async (d) => { await inviteStudio(d); form.current?.reset(); }} className="mt-4 flex flex-wrap items-end gap-3">
          <label className="flex-1 min-w-[240px]">
            <span className="field-label">Who is it for? Only you see this</span>
            <input className="input" name="label" required maxLength={80} autoComplete="off" />
          </label>
          <Submit className="btn-primary" busy="Making the link…">Make a link</Submit>
        </form>
      </div>
      {rows.length > 0 && (
        <ul className="border-t border-hairline divide-y divide-[var(--border-hairline)]">
          {rows.map((r) => <Row key={r.id} r={r} />)}
        </ul>
      )}
    </section>
  );
}

function Row({ r }: { r: InviteRow }) {
  const [sure, setSure] = useState(false);
  return (
    <li className="px-6 py-3 min-h-[64px] flex items-center gap-4 text-sm" data-invite-row={r.state}>
      <div className="w-[200px] shrink-0 min-w-0">
        <p className="font-medium truncate" title={r.label}>{r.label}</p>
        <p className="text-[12px] text-ink-muted num"><LocalTime iso={r.createdAt} withTime={false} /></p>
      </div>
      <p className="flex-1 min-w-0 truncate text-ink-secondary" title={r.studio ?? r.url} data-invite-url>{r.studio ?? r.url}</p>
      <span className={`pill ${PILL[r.state]} shrink-0`}>{SAYS[r.state]}</span>
      {r.state === "waiting" && (sure ? (
        <form action={cancelInvite} className="flex items-center gap-2 shrink-0">
          <input type="hidden" name="id" value={r.id} />
          <button type="button" className="btn-quiet" onClick={() => setSure(false)}>Keep it</button>
          <Submit className="btn-quiet btn-danger" busy="Closing…">Yes, close the link</Submit>
        </form>
      ) : (
        <div className="flex items-center gap-2 shrink-0">
          <button type="button" className="btn-quiet" onClick={() => setSure(true)}>Take back</button>
          <CopyButton text={r.url} />
        </div>
      ))}
    </li>
  );
}
