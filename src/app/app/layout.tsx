import Link from "next/link";
import { withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { repliesToSortCount } from "@/lib/inbox";
import { unreadCount } from "@/lib/notifications";
import { requireSession } from "@/lib/session";
import { signOut } from "@/app/login/actions";
import { CommandBar } from "@/components/command-bar";
import { readTheme, type Theme } from "@/lib/theme";
import { isFounder } from "@/lib/platform";
import { setTheme } from "./appearance-actions";
import { desc, inArray, count } from "drizzle-orm";
import { schema } from "@/db";
import { UNNAMED_PROJECT } from "@/lib/projects";
import { readSideClosed } from "@/lib/side";
import { Shell, SideHide, SideProjects, SideShow } from "./shell";

/** How many projects the left panel lists before it points to the full page. */
const SIDE_PROJECTS = 30;

const THEME_LABEL: Record<Theme, string> = { light: "Light", dark: "Dark", system: "Auto" };

const NAV = [
  { href: "/app", label: "Projects" },
  { href: "/app/library", label: "Library & Archive" },
  { href: "/app/suppliers", label: "Suppliers" },
  { href: "/app/tracking", label: "Tracking" },
  { href: "/app/inbox", label: "Inbox Triage" },
];

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  const { user, firm } = session;
  const perms = await getPermissions(session);
  const seesQuotes = perms.quotes.canView || perms.rfq.canView;
  const { unread, toSort, projects, open } = await withTenantContext(firm.id, async (tx) => ({
    unread: await unreadCount(tx, user.id),
    toSort: seesQuotes ? await repliesToSortCount(tx) : 0,
    // The left panel lists the projects being worked on, the one touched last first. Finished ones stay on the Projects page.
    projects: await tx.select({ id: schema.projects.id, name: schema.projects.name }).from(schema.projects)
      .where(inArray(schema.projects.status, ["active", "upcoming"])).orderBy(desc(schema.projects.updatedAt)).limit(SIDE_PROJECTS),
    open: (await tx.select({ n: count() }).from(schema.projects).where(inArray(schema.projects.status, ["active", "upcoming"])))[0]?.n ?? 0,
  }));
  const theme = await readTheme();
  const side = (
      <aside className="hidden md:flex w-[232px] shrink-0 border-r border-hairline bg-surface flex-col md:sticky md:top-0 md:h-screen" data-side>
        <div className="h-14 shrink-0 px-4 flex items-center gap-2.5 border-b border-hairline">
          {firm.logoBlobUrl ? (
            // The studio's logo usually carries its name, so it stands alone. In dark mode it sits on a light tile,
            // since most logos are dark on a transparent background.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={firm.logoBlobUrl} alt={firm.name} className="h-8 w-auto max-w-[196px] object-contain object-left dark:h-10 dark:rounded-[8px] dark:bg-matte dark:px-2.5 dark:py-1.5" />
          ) : (
            <>
              <span className="h-7 w-7 rounded-[7px] grid place-items-center text-[11px] font-semibold text-white dark:ring-1 dark:ring-[var(--border-strong)]" style={{ background: firm.brandPrimaryColor }}>{firm.name.slice(0, 1)}</span>
              <span className="font-display text-[19px] leading-none truncate">{firm.name}</span>
            </>
          )}
          <SideHide />
        </div>
        <nav className="p-2 shrink-0 space-y-0.5">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className="flex items-center rounded-[8px] px-3 py-2 text-sm text-ink-secondary hover:bg-hover hover:text-ink">
              <span className="flex-1">{n.label}</span>
              {n.href === "/app/inbox" && toSort > 0 && (
                <span className="min-w-[20px] h-[18px] px-1.5 rounded-full bg-[var(--pill-yellow-bg)] text-[var(--pill-yellow-ink)] text-[11px] font-semibold grid place-items-center num"
                  aria-label={`${toSort} to sort`} data-inbox-count>{toSort > 99 ? "99+" : toSort}</span>
              )}
            </Link>
          ))}
          {user.role === "admin" && (
            <Link href="/app/settings/studio" className="block rounded-[8px] px-3 py-2 text-sm text-ink-secondary hover:bg-hover hover:text-ink">Settings</Link>
          )}
          {isFounder(session) && (
            <Link href="/app/platform" className="block rounded-[8px] px-3 py-2 text-sm text-ink-secondary hover:bg-hover hover:text-ink" data-platform-link>Platform</Link>
          )}
        </nav>
        <SideProjects projects={projects} more={Math.max(0, open - projects.length)} unnamed={UNNAMED_PROJECT} />
        <div className="p-3 shrink-0 border-t border-hairline">
          <p className="text-sm font-medium truncate">{user.fullName}</p>
          <p className="text-xs text-ink-muted truncate">{user.email}</p>
          <form action={setTheme} className="mt-2.5">
            <fieldset className="inline-flex rounded-full border border-hairline p-0.5" data-theme-switch>
              <legend className="sr-only">Appearance</legend>
              {(Object.keys(THEME_LABEL) as Theme[]).map((t) => (
                <button key={t} name="theme" value={t} aria-pressed={theme === t} title={t === "system" ? "Match my computer" : undefined}
                  className={`h-6 px-2.5 rounded-full text-[11px] font-medium ${theme === t ? "bg-ink text-ink-inverse" : "text-ink-secondary hover:text-ink"}`}>
                  {THEME_LABEL[t]}
                </button>
              ))}
            </fieldset>
          </form>
          <form action={signOut} className="mt-2"><button className="text-xs text-ink-secondary hover:text-ink underline underline-offset-4">Sign out</button></form>
        </div>
      </aside>
  );
  return (
    <Shell initialClosed={await readSideClosed()} theme={theme} side={side}>
      <div className="flex-1 min-w-0">
        <header className="relative h-14 border-b border-hairline bg-surface/70 backdrop-blur pl-3 md:pl-6 pr-16 md:pr-20 flex items-center gap-2">
          {/* On a phone the side menu folds into this button. */}
          <details className="md:hidden relative z-40" data-phone-menu>
            <summary className="list-none h-9 px-3 grid place-items-center rounded-[10px] border border-hairline bg-surface text-[13px] font-medium cursor-pointer [&::-webkit-details-marker]:hidden">Menu</summary>
            <nav className="absolute left-0 top-11 w-[240px] rounded-[14px] bg-surface border border-hairline shadow-lift p-1.5">
              {NAV.map((n) => <Link key={n.href} href={n.href} className="block rounded-[8px] px-3 py-2.5 text-sm text-ink-secondary hover:bg-hover hover:text-ink">{n.label}</Link>)}
              {user.role === "admin" && <Link href="/app/settings/studio" className="block rounded-[8px] px-3 py-2.5 text-sm text-ink-secondary hover:bg-hover hover:text-ink">Settings</Link>}
              <form action={signOut} className="border-t border-hairline mt-1 pt-1"><button className="w-full text-left rounded-[8px] px-3 py-2.5 text-sm text-ink-secondary hover:bg-hover hover:text-ink">Sign out</button></form>
            </nav>
          </details>
          <SideShow />
          <CommandBar />
          <Link href="/app/notifications" className="absolute right-5 top-1/2 -translate-y-1/2 h-9 w-9 grid place-items-center rounded-[10px] text-ink-secondary hover:text-ink hover:bg-hover"
            aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} data-bell>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
            </svg>
            {unread > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-ink text-ink-inverse text-[10px] font-semibold grid place-items-center num" data-unread-count>
                {unread > 99 ? "99+" : unread}
              </span>
            )}
          </Link>
        </header>
        <main className="p-4 md:p-8">{children}</main>
      </div>
    </Shell>
  );
}
