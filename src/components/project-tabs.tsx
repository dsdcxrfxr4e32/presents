import Link from "next/link";
import { LATER_STEPS } from "@/lib/features";

const TABS = [
  { key: "overview", label: "Overview", path: "" },
  { key: "board", label: "Board", path: "/board" },
  { key: "quotes", label: "Quotations", path: "/quotes" },
  { key: "presentations", label: "Client links", path: "/presentations" },
  { key: "boq", label: "Final list", path: "/boq" },
  { key: "tracking", label: "Tracking", path: "/tracking" },
  { key: "documents", label: "Documents", path: "/documents" },
  { key: "archive", label: "Archive", path: "/archive" },
] as const;

/** Tabs that wait for a later update (see `LATER_STEPS`). */
const LATER = new Set<string>(["quotes", "tracking", "documents", "archive"]);

/** The project workspace tabs (spec 6.7). The current tab is marked for screen readers too. */
export function ProjectTabs({ projectId, current }: { projectId: string; current: (typeof TABS)[number]["key"] }) {
  return (
    <nav aria-label="Project" className="mt-6 flex gap-1 border-b border-hairline">
      {TABS.filter((t) => LATER_STEPS || t.key === current || !LATER.has(t.key)).map((t) => t.key === current ? (
        <span key={t.key} aria-current="page" className="px-3 pb-2.5 -mb-px border-b-2 border-ink text-sm font-medium">{t.label}</span>
      ) : (
        <Link key={t.key} href={`/app/projects/${projectId}${t.path}`} className="px-3 pb-2.5 text-sm text-ink-secondary hover:text-ink">{t.label}</Link>
      ))}
    </nav>
  );
}
