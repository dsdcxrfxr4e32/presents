"use client";
import { useFormStatus } from "react-dom";
import { findAlternatives } from "../alternatives/actions";

function Press({ title, className }: { title: string; className: string }) {
  const { pending } = useFormStatus();
  return (
    <button className={className} disabled={pending} aria-busy={pending || undefined}
      aria-label={`Find alternatives for ${title}`} title="Find alternatives">
      {pending ? "…" : "≈"}
    </button>
  );
}

/** Spec 4.4 step 1: Find Alternatives on a product in the project. Opens the review tray, which fills as the search runs. */
export function AltButton({ projectId, linkId, title, back, className = "tile-btn" }: {
  projectId: string; linkId: string; title: string; back: string; className?: string;
}) {
  return (
    <form action={findAlternatives} className="contents">
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="linkId" value={linkId} />
      <input type="hidden" name="back" value={back} />
      <Press title={title} className={className} />
    </form>
  );
}
