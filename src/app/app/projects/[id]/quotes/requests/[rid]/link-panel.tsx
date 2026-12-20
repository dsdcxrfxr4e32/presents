"use client";
import { startTransition, useActionState } from "react";
import { CopyButton } from "@/components/copy-button";
import { newRfqLink, type LinkResult } from "../../actions";

/**
 * Only the link's fingerprint is kept, so a lost link can't be shown again. A new one replaces it, and can go
 * straight to the supplier by email.
 */
export function LinkPanel({ projectId, rfqId, email, canEmail }: { projectId: string; rfqId: string; email: string | null; canEmail: boolean }) {
  const [state, run, pending] = useActionState<LinkResult | null, FormData>(newRfqLink.bind(null, projectId, rfqId), null);
  const go = (sendIt: boolean) => {
    const fd = new FormData();
    if (sendIt) fd.set("email", "1");
    startTransition(() => run(fd));
  };
  return (
    <div className="space-y-3" data-link-panel>
      <div className="flex flex-wrap gap-2">
        {email && canEmail && <button type="button" className="btn-primary" disabled={pending} onClick={() => go(true)}>{pending ? "Working…" : `Email a new link to ${email}`}</button>}
        <button type="button" className="btn-quiet border border-hairline" disabled={pending} onClick={() => go(false)}>Make a new link</button>
      </div>
      <p className="text-xs text-ink-muted">A new link stops the old one from working and stays open for 30 days. The supplier&apos;s answers so far are kept.</p>
      {state && !state.ok && <p className="notice" role="alert">{state.error}</p>}
      {state?.ok && (
        <div className="space-y-2" data-new-link>
          {state.emailed ? <p className="notice notice-ok">Emailed to {state.to}.</p>
            : state.emailFailed ? <p className="notice">The email didn&apos;t go out. Send this link yourself.</p> : null}
          <div className="flex flex-wrap items-center gap-2">
            <input readOnly value={state.link} className="input font-mono text-xs flex-1 min-w-[260px]" data-rfq-link onFocus={(e) => e.currentTarget.select()} />
            <CopyButton text={state.link} />
            <CopyButton text={`${state.subject}\n\n${state.message}`} label="Copy subject and message" className="btn-quiet border border-hairline min-h-[36px] text-[13px] px-4" />
          </div>
        </div>
      )}
    </div>
  );
}
