"use client";
import { useActionState, useEffect, useState } from "react";
import { createWorkspace, type OnboardingState } from "./actions";
import { addressOf, currencyOfLocale } from "@/lib/studio-address";

/**
 * Starting a studio asks three things: the studio's name, the person's name and their email. The address clients
 * will see is made from the studio's name and shown as it forms, because it stays for good; she can change it here.
 * Logo, colour and contact details wait in Settings until her first client link needs them.
 */
export function StartStudioForm({ root, invite, email }: { root: string; invite?: string; email?: string }) {
  const [state, action, pending] = useActionState<OnboardingState, FormData>(createWorkspace, {});
  const v = state.values ?? {};
  const [name, setName] = useState(v.companyName ?? "");
  const [own, setOwn] = useState(v.slug ?? "");
  const [editing, setEditing] = useState(!!v.slug);
  const [currency, setCurrency] = useState(v.currency ?? "EUR");
  useEffect(() => { if (!v.currency) setCurrency(currencyOfLocale(navigator.language)); }, [v.currency]);
  const address = addressOf(editing ? own : name);

  return (
    <form action={action} className="space-y-4" data-start-studio>
      {state.error && <p className="notice" role="alert" data-flash="error">{state.error}</p>}
      <label className="block">
        <span className="field-label">Studio name</span>
        <input className="input" name="companyName" required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} autoComplete="organization" />
      </label>
      <label className="block">
        <span className="field-label">Your name</span>
        <input className="input" name="fullName" required minLength={2} maxLength={120} defaultValue={v.fullName} autoComplete="name" />
      </label>
      <label className="block">
        <span className="field-label">Your work email</span>
        <input className="input" type="email" name="email" required defaultValue={v.email ?? email} autoComplete="email" />
      </label>

      {editing ? (
        <label className="block">
          <span className="field-label">The address your clients will see</span>
          <span className="flex items-center gap-1.5">
            <input className="input font-mono text-[13px]" name="slug" value={own} onChange={(e) => setOwn(e.target.value)} maxLength={40} autoFocus spellCheck={false} autoCapitalize="none" />
            <span className="font-mono text-[13px] text-ink-secondary">.{root}</span>
          </span>
          <span className="mt-1.5 block text-xs text-ink-muted">Letters, digits and hyphens. It stays the same for good, so the links you send keep working.</span>
        </label>
      ) : (
        <p className="text-[13px] text-ink-secondary" data-address-line>
          {address ? (
            <>Your clients will open your links at <span className="font-mono text-ink [overflow-wrap:anywhere]" data-address>{address}.{root}</span>.{" "}
              <button type="button" className="underline underline-offset-2" onClick={() => { setOwn(address); setEditing(true); }}>Change</button></>
          ) : (
            <>Your clients will open your links at an address made from your studio&apos;s name.</>
          )}
        </p>
      )}
      {invite && <input type="hidden" name="invite" value={invite} />}
      <input type="hidden" name="currency" value={currency} />

      <button className="btn-primary w-full" disabled={pending} data-start-go>{pending ? "Starting your studio…" : "Start my studio"}</button>
      <p className="text-xs text-ink-muted">No password: we email you a 6-digit code. Your logo, colour and contact details can wait in Settings.</p>
    </form>
  );
}
