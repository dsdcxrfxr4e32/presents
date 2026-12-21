import Link from "next/link";

const TABS = [
  { key: "overview", label: "Overview", path: "" },
  { key: "board", label: "Board", path: "/board" },
  { key: "presentations", label: "Presentations", path: "/presentations" },
  { key: "quotes", label: "Quotes", path: "/quotes" },
  { key: "boq", label: "BOQ", path: "/boq" },
  { key: "tracking", label: "Tracking", path: "/tracking" },
  { key: "documents", label: "Documents", path: "/documents" },
  { key: "archive", label: "Archive", path: "/archive" },
] as const;

/** The project workspace tabs (spec 6.7). The current tab is marked for screen readers too. */
export function ProjectTabs({ projectId, current }: { projectId: string; current: (typeof TABS)[number]["key"] }) {
  return (
    <nav aria-label="Project" className="mt-6 flex gap-1 border-b border-hairline">
      {TABS.map((t) => t.key === current ? (
        <span key={t.key} aria-current="page" className="px-3 pb-2.5 -mb-px border-b-2 border-ink text-sm font-medium">{t.label}</span>
      ) : (
        <Link key={t.key} href={`/app/projects/${projectId}${t.path}`} className="px-3 pb-2.5 text-sm text-ink-secondary hover:text-ink">{t.label}</Link>
      ))}
    </nav>
  );
}
