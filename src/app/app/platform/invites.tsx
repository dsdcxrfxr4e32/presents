"use client";
import { useActionState, useState } from "react";
import { CopyButton } from "@/components/copy-button";
import { LocalTime } from "@/components/local-time";
import { Submit } from "@/components/submit";
import { cancelInvite, inviteStudio, type InviteSaid } from "./actions";

export type InviteRow = { id: string; label: string; url: string; createdAt: string; email: boolean; sent: boolean; state: "waiting" | "started" | "in"; studio: string | null };

const SAYS = { waiting: "Invited", started: "Set up, not signed in yet", in: "Studio is open" };
const PILL = { waiting: "pill-yellow", started: "pill-yellow", in: "pill-green" };

/** The founder's invitations for new studios: he types an email, presents sends it, and the list says what became of it. */
export function StudioInvites({ rows }: { rows: InviteRow[] }) {
  const [said, act] = useActionState<InviteSaid, FormData>(inviteStudio, {});
  return (
    <section className="rounded-[20px] bg-surface border border-hairline shadow-card overflow-hidden" data-invites>
      <div className="p-6">
        <h2 className="section-title">Invite a studio</h2>
        <p className="text-sm text-ink-secondary mt-1">Type a colleague&apos;s email. We send them a link to open their studio, free for them and for their whole team.</p>
        <form action={act} className="mt-4 flex flex-wrap items-end gap-3">
          <label className="flex-1 min-w-[240px]">
            <span className="field-label">Their email</span>
            <input className="input" type="email" name="email" required maxLength={200} autoComplete="off" defaultValue={said.typed ?? ""} />
          </label>
          <Submit className="btn-primary" busy="Sending…">Send the invitation</Submit>
        </form>
        {said.error && <p className="notice mt-4" role="alert" data-flash="error">{said.error}</p>}
        {said.ok && rows.some((r) => said.ok!.includes(r.label)) && <p className="notice notice-ok mt-4" role="status" data-flash="ok">{said.ok}</p>}
      </div>
      {rows.length > 0 && (
        <ul className="border-t border-hairline divide-y divide-[var(--border-hairline)]">
          {rows.map((r) => <Row key={r.id} r={r} act={act} />)}
        </ul>
      )}
    </section>
  );
}

function Row({ r, act }: { r: InviteRow; act: (d: FormData) => void }) {
  const [sure, setSure] = useState(false);
  const failed = r.state === "waiting" && r.email && !r.sent;
  return (
    <li className="px-6 py-3 min-h-[64px] flex items-center gap-4 text-sm" data-invite-row={r.state}>
      <div className="flex-1 min-w-0">
        <p className="font-medium truncate" title={r.label}>{r.label}</p>
        <p className="text-[12px] text-ink-muted truncate">{r.studio ? `${r.studio} · ` : ""}<span className="num"><LocalTime iso={r.createdAt} withTime={false} /></span></p>
      </div>
      <span className={`pill ${failed ? "pill-red" : PILL[r.state]} shrink-0`}>{failed ? "Email not sent" : SAYS[r.state]}</span>
      {r.state === "waiting" && (sure ? (
        <form action={cancelInvite} className="flex items-center gap-2 shrink-0">
          <input type="hidden" name="id" value={r.id} />
          <button type="button" className="btn-quiet" onClick={() => setSure(false)}>Keep it</button>
          <Submit className="btn-quiet btn-danger" busy="Closing…">Yes, take it back</Submit>
        </form>
      ) : (
        <div className="flex items-center gap-2 shrink-0">
          {r.email && <form action={act}><input type="hidden" name="id" value={r.id} /><Submit busy="Sending…">Send again</Submit></form>}
          <CopyButton text={r.url} className="btn-quiet" />
          <button type="button" className="btn-quiet" onClick={() => setSure(true)}>Take back</button>
        </div>
      ))}
    </li>
  );
}
