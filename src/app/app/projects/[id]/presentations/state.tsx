import { LocalTime } from "@/components/local-time";
import type { LinkState } from "@/lib/presentations";

const PILL: Record<LinkState, { cls: string; label: string }> = {
  live: { cls: "pill pill-green", label: "Link open" },
  submitted: { cls: "pill pill-neutral", label: "Client answered" },
  finalized: { cls: "pill pill-neutral", label: "Closed by the final list" },
  expired: { cls: "pill pill-yellow", label: "Expired" },
  revoked: { cls: "pill pill-red", label: "Link revoked" },
};

export function StatePill({ state }: { state: LinkState }) {
  return <span className={PILL[state].cls} data-link-state={state}>{PILL[state].label}</span>;
}

/** One line on where the link stands, with the date that matters for that state. */
export function StateLine({ state, expiresAt, submittedAt, killedAt }: { state: LinkState; expiresAt: Date; submittedAt: Date | null; killedAt: Date | null }) {
  if (state === "submitted" && submittedAt) return <>The client sent their choices on <LocalTime iso={submittedAt.toISOString()} /></>;
  if (state === "finalized") return <>Closed when the project&apos;s final list became final</>;
  if (state === "revoked") return killedAt ? <>Revoked on <LocalTime iso={killedAt.toISOString()} /></> : <>Revoked</>;
  if (state === "expired") return <>Expired on <LocalTime iso={expiresAt.toISOString()} /></>;
  return <>Open until <LocalTime iso={expiresAt.toISOString()} /></>;
}
