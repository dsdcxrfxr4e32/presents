"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { linkToProject } from "../actions";

type Area = { id: string; name: string };
export type LinkableProject = { id: string; code: string; name: string; areas: Area[] };

/** Adds the card to a project as a frozen snapshot, placed in any of that project's areas. */
/** One press adds once: the button waits while it saves, and says so when it is done (it used to say nothing in the pop-up, and a second and third press added the product again). */
function AddButton({ off, added }: { off: boolean; added: boolean }) {
  const { pending } = useFormStatus();
  return (
    <div className="flex items-center gap-3">
      <button className="btn-primary" disabled={off || pending} data-add-to-project>{pending ? "Adding…" : "Add to project"}</button>
      {added && !pending && <p className="text-sm font-medium text-[#1F5A38]" role="status" data-added>Added to the project.</p>}
    </div>
  );
}

export function AddToProject({ cardId, projects, defaultProjectId, canPickAreas, added = false }: {
  cardId: string; projects: LinkableProject[]; defaultProjectId: string | null; canPickAreas: boolean; added?: boolean;
}) {
  const [projectId, setProjectId] = useState(defaultProjectId ?? "");
  const project = projects.find((p) => p.id === projectId) ?? null;
  if (projects.length === 0) {
    return <p className="text-sm text-ink-secondary">There are no open projects to add it to. Completed projects are read-only.</p>;
  }
  return (
    <form action={linkToProject} className="space-y-4">
      <input type="hidden" name="cardId" value={cardId} />
      {defaultProjectId && projectId === defaultProjectId && <input type="hidden" name="returnTo" value="project" />}
      <div className="grid sm:grid-cols-[minmax(0,3fr)_minmax(0,1fr)] gap-3">
        <label className="block">
          <span className="field-label">Project</span>
          <select name="projectId" required value={projectId} onChange={(e) => setProjectId(e.target.value)} className="input">
            <option value="" disabled>Choose a project</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="field-label">Quantity</span>
          <input name="quantity" inputMode="decimal" defaultValue="1" className="input num" required />
        </label>
      </div>
      {project && canPickAreas && (
        project.areas.length > 0 ? (
          <fieldset>
            <legend className="field-label">Areas</legend>
            <div className="flex flex-wrap gap-2">
              {project.areas.map((a) => (
                <label key={a.id} className="inline-flex items-center gap-2 rounded-full border border-strong bg-surface px-3 py-1.5 text-sm cursor-pointer has-[:checked]:bg-ink has-[:checked]:text-ink-inverse has-[:checked]:border-ink">
                  <input type="checkbox" name="zoneId" value={a.id} className="sr-only" />
                  {a.name}
                </label>
              ))}
            </div>
          </fieldset>
        ) : (
          <p className="text-[13px] text-ink-muted">This project has no areas yet. The product will sit in the project until you place it.</p>
        )
      )}
      <AddButton off={!project} added={added} />
    </form>
  );
}
