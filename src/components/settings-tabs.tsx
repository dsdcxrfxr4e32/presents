import Link from "next/link";

const TABS = [
  { key: "studio", href: "/app/settings/studio", label: "Studio" },
  { key: "team", href: "/app/settings/team", label: "Team" },
  { key: "notifications", href: "/app/settings/notifications", label: "Notifications" },
  { key: "tags", href: "/app/settings/tags", label: "Document tags" },
] as const;

export function SettingsTabs({ current }: { current: (typeof TABS)[number]["key"] }) {
  return (
    <nav className="flex gap-1 border-b border-hairline" aria-label="Settings">
      {TABS.map((t) => (
        <Link key={t.key} href={t.href} aria-current={t.key === current ? "page" : undefined}
          className={`-mb-px px-3 py-2 text-sm border-b-2 ${t.key === current ? "border-ink text-ink" : "border-transparent text-ink-secondary hover:text-ink"}`}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
