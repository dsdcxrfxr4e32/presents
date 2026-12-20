"use client";
import { useActionState, useState } from "react";
import { createWorkspace, type OnboardingState } from "./actions";

const slugPreview = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <label className="block">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs text-ink-muted">{hint}</span>}
    </label>
  );
}

function Colour({ name, label, initial }: { name: string; label: string; initial: string }) {
  const [v, setV] = useState(initial);
  return (
    <Field label={label}>
      <div className="flex items-center gap-2">
        <input type="color" value={v} onChange={(e) => setV(e.target.value.toUpperCase())}
          className="h-10 w-10 shrink-0 rounded-[10px] border border-strong bg-surface p-1 cursor-pointer" aria-label={label} />
        <input className="input font-mono num" name={name} value={v} onChange={(e) => setV(e.target.value)} />
      </div>
    </Field>
  );
}

export function OnboardingForm() {
  const [state, action, pending] = useActionState<OnboardingState, FormData>(createWorkspace, {});
  const v = state.values ?? {};
  const [name, setName] = useState(v.companyName ?? "");
  const [slug, setSlug] = useState(v.slug ?? "");
  const shownSlug = slugPreview(slug || name) || "yourstudio";

  return (
    <form action={action} className="space-y-8">
      {state.error && <p className="notice">{state.error}</p>}

      <section className="space-y-4">
        <h2 className="text-sm font-semibold">Your studio</h2>
        <Field label="Studio name">
          <input className="input" name="companyName" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Stones & Walls" />
        </Field>
        <Field label="Client link address" hint={<>Client links will look like <span className="font-mono text-ink">{shownSlug}.presents.design</span></>}>
          <input className="input font-mono" name="slug" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder={slugPreview(name) || "stonesandwalls"} />
        </Field>
        <Field label="Logo (optional)" hint="PNG, SVG, WebP or JPG, up to 2 MB">
          <input className="input pt-2 text-sm" type="file" name="logo" accept="image/png,image/svg+xml,image/webp,image/jpeg" />
        </Field>
      </section>

      <section className="space-y-4">
        <h2 className="text-sm font-semibold">Brand colours</h2>
        <div className="grid grid-cols-3 gap-3">
          <Colour name="primary" label="Primary" initial={v.primary ?? "#18181B"} />
          <Colour name="secondary" label="Secondary" initial={v.secondary ?? "#F4F4F5"} />
          <Colour name="accent" label="Accent" initial={v.accent ?? "#2563EB"} />
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-sm font-semibold">Shown to your clients</h2>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Phone"><input className="input" name="phone" defaultValue={v.phone} /></Field>
          <Field label="Email"><input className="input" type="email" name="contactEmail" defaultValue={v.contactEmail} /></Field>
        </div>
        <Field label="Website"><input className="input" name="website" defaultValue={v.website} placeholder="https://" /></Field>
        <Field label="Office address"><textarea className="input" name="address" rows={2} defaultValue={v.address} /></Field>
        <Field label="Default currency" hint="Any ISO code, e.g. EUR, USD, GBP. Each line can still use its own.">
          <input className="input font-mono w-28 uppercase" name="currency" defaultValue={v.currency ?? "EUR"} maxLength={3} required />
        </Field>
      </section>

      <section className="space-y-4">
        <h2 className="text-sm font-semibold">You (administrator)</h2>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Full name"><input className="input" name="fullName" required defaultValue={v.fullName} /></Field>
          <Field label="Work email"><input className="input" type="email" name="email" required defaultValue={v.email} /></Field>
        </div>
      </section>

      <button className="btn-primary w-full" disabled={pending}>{pending ? "Creating your workspace…" : "Create workspace"}</button>
    </form>
  );
}
