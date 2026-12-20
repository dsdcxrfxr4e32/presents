"use client";
import { useActionState } from "react";
import Link from "next/link";
import { createProject, type NewProjectState } from "./actions";

export function NewProjectForm({ currency }: { currency: string }) {
  const [state, action, pending] = useActionState<NewProjectState, FormData>(createProject, {});
  const v = state.values ?? {};
  return (
    <form action={action} className="space-y-5">
      {state.error && <p className="notice">{state.error}</p>}
      <label className="block"><span className="field-label">Project name</span>
        <input className="input" name="name" required defaultValue={v.name} autoFocus /></label>
      <label className="block"><span className="field-label">Client (optional)</span>
        <input className="input" name="clientName" defaultValue={v.clientName} /></label>
      <label className="block"><span className="field-label">Short description (optional)</span>
        <textarea className="input min-h-[80px] py-2" name="description" defaultValue={v.description} /></label>
      <label className="block"><span className="field-label">Areas (optional)</span>
        <textarea className="input min-h-[96px] py-2" name="rooms" defaultValue={v.rooms} placeholder={"One per line, for example\nLiving room\nOutdoor spaces\nCurtains"} />
        <span className="mt-1.5 block text-xs text-ink-muted">Organise the project by room or by any other area. You can add, rename and remove areas later.</span></label>
      <label className="block w-40"><span className="field-label">Currency</span>
        <input className="input font-mono" name="currency" required defaultValue={v.currency ?? currency} maxLength={3} /></label>
      <div className="flex items-center gap-3 pt-2">
        <button className="btn-primary" disabled={pending}>{pending ? "Creating…" : "Create project"}</button>
        <Link href="/app" className="btn-quiet">Cancel</Link>
      </div>
    </form>
  );
}
