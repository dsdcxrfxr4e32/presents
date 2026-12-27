import Link from "next/link";
import { and, desc, eq, isNull } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import { LocalTime } from "@/components/local-time";
import { Submit } from "@/components/submit";
import { eventLabel, ruleJoin, unreadCount, visibleTo } from "@/lib/notifications";
import { requireSession } from "@/lib/session";
import { markAllRead } from "./actions";

export const metadata = { title: "Notifications · presents.design" };

/** The person's own notifications, newest first (spec 2.6.9). Opening one marks it read. */
export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const sp = await searchParams;
  const all = sp.show === "all";
  const s = await requireSession();
  const { rows, unread } = await withTenantContext(s.firm.id, async (tx) => {
    const n = schema.notifications, p = schema.projects;
    const rows = await tx.select({
      id: n.id, title: n.title, body: n.body, eventKey: n.eventKey, readAt: n.readAt, createdAt: n.createdAt,
      projectCode: p.projectCode, projectName: p.name,
    }).from(n).leftJoin(schema.notificationRules, ruleJoin()).leftJoin(p, eq(p.id, n.projectId))
      .where(and(visibleTo(s.user.id), all ? undefined : isNull(n.readAt)))
      .orderBy(desc(n.createdAt)).limit(100);
    return { rows, unread: await unreadCount(tx, s.user.id) };
  });
  const tab = (active: boolean) => `-mb-px px-3 py-2 text-sm border-b-2 ${active ? "border-ink text-ink" : "border-transparent text-ink-secondary hover:text-ink"}`;

  return (
    <div className="max-w-[860px] mx-auto space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex-1 min-w-[240px]">
          <h1 className="page-title">Notifications</h1>
          <p className="text-sm text-ink-secondary mt-1">What clients, suppliers and your team did on the projects you work on.</p>
        </div>
        {unread > 0 && (
          <form action={markAllRead}>
            {all && <input type="hidden" name="show" value="all" />}
            <Submit busy="Marking…">Mark all as read</Submit>
          </form>
        )}
      </div>

      <nav className="flex gap-1 border-b border-hairline" aria-label="Show">
        <Link href="/app/notifications" aria-current={!all ? "page" : undefined} className={tab(!all)}>Unread <span className="num">{unread}</span></Link>
        <Link href="/app/notifications?show=all" aria-current={all ? "page" : undefined} className={tab(all)}>All</Link>
      </nav>

      {rows.length === 0 ? (
        <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-8 text-center" data-notifications-empty>
          <h2 className="section-title">{all ? "Nothing yet" : "You're up to date"}</h2>
          <p className="text-sm text-ink-secondary mt-2">
            {all ? "Client answers, new quotes, final lists and shipments will show here." : "New client answers, quotes and shipments will show here."}
          </p>
        </section>
      ) : (
        <ul className="rounded-[24px] bg-surface border border-hairline shadow-card overflow-hidden" data-notifications>
          {rows.map((r, i) => (
            <li key={r.id} className={i ? "border-t border-hairline" : ""}>
              {/* A plain link: prefetching must not mark anything read. */}
              <a href={`/app/notifications/${r.id}`} className="flex gap-3 px-5 py-4 hover:bg-hover" data-notification={r.id} data-unread={r.readAt ? undefined : ""}>
                <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${r.readAt ? "bg-transparent" : "bg-[var(--pill-yellow-ink)]"}`} aria-hidden />
                <span className="flex-1 min-w-0">
                  <span className={`block text-sm ${r.readAt ? "" : "font-medium"}`}>
                    {!r.readAt && <span className="sr-only">Unread: </span>}{r.title}
                  </span>
                  <span className="block text-sm text-ink-secondary mt-0.5 [overflow-wrap:anywhere]">{r.body}</span>
                  <span className="block text-xs text-ink-muted mt-1">
                    {r.projectCode && <><span className="font-mono">{r.projectCode}</span> · {r.projectName} · </>}
                    {eventLabel(r.eventKey) && <>{eventLabel(r.eventKey)} · </>}
                    <LocalTime iso={r.createdAt.toISOString()} />
                  </span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
