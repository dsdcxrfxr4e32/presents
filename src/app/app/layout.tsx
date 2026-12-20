import Link from "next/link";
import { requireSession } from "@/lib/session";
import { signOut } from "@/app/login/actions";

const NAV = [
  { href: "/app", label: "Projects" },
  { href: "/app/library", label: "Library & Archive" },
  { href: "/app/suppliers", label: "Suppliers" },
  { href: "/app/tracking", label: "Tracking" },
  { href: "/app/inbox", label: "Inbox Triage" },
];

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const { user, firm } = await requireSession();
  return (
    <div className="min-h-screen flex">
      <aside className="w-[232px] shrink-0 border-r border-hairline bg-surface flex flex-col">
        <div className="h-14 px-4 flex items-center gap-2.5 border-b border-hairline">
          {firm.logoBlobUrl ? (
            // The studio's logo usually carries its name, so it stands alone.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={firm.logoBlobUrl} alt={firm.name} className="h-8 w-auto max-w-[196px] object-contain object-left" />
          ) : (
            <>
              <span className="h-7 w-7 rounded-[7px] grid place-items-center text-[11px] font-semibold text-white" style={{ background: firm.brandPrimaryColor }}>{firm.name.slice(0, 1)}</span>
              <span className="font-display text-[19px] leading-none truncate">{firm.name}</span>
            </>
          )}
        </div>
        <nav className="p-2 flex-1 space-y-0.5">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className="block rounded-[8px] px-3 py-2 text-sm text-ink-secondary hover:bg-hover hover:text-ink">{n.label}</Link>
          ))}
          {user.role === "admin" && (
            <Link href="/app/settings/studio" className="block rounded-[8px] px-3 py-2 text-sm text-ink-secondary hover:bg-hover hover:text-ink">Settings</Link>
          )}
        </nav>
        <div className="p-3 border-t border-hairline">
          <p className="text-sm font-medium truncate">{user.fullName}</p>
          <p className="text-xs text-ink-muted truncate">{user.email}</p>
          <form action={signOut} className="mt-2"><button className="text-xs text-ink-secondary hover:text-ink underline underline-offset-4">Sign out</button></form>
        </div>
      </aside>
      <div className="flex-1 min-w-0">
        <header className="h-14 border-b border-hairline bg-surface/70 backdrop-blur px-6 flex items-center">
          <div className="mx-auto w-full max-w-[520px] h-9 rounded-[10px] border border-hairline bg-subtle px-3 flex items-center justify-between text-sm text-ink-muted">
            <span>Search projects, products, suppliers, quotes</span>
            <kbd className="font-mono text-[11px] border border-hairline rounded px-1.5 bg-surface">⌘K</kbd>
          </div>
        </header>
        <main className="p-8">{children}</main>
      </div>
    </div>
  );
}
