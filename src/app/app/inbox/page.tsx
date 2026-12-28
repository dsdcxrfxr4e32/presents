import Link from "next/link";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import { Notice } from "@/components/auth-card";
import { AutoRefresh } from "@/components/auto-refresh";
import { LocalTime } from "@/components/local-time";
import { getPermissions } from "@/lib/access";
import { studioInboxAddress } from "@/lib/inbound-address";
import { quotesToReview, REPLY_STATE, replyState } from "@/lib/inbox";
import { SOURCE_LABEL } from "@/lib/quotes";
import { requireSession } from "@/lib/session";

export const metadata = { title: "Inbox Triage · presents.design" };

const VIEWS = {
  sort: { label: "To sort", statuses: ["unmatched_needs_triage", "matched"] },
  aside: { label: "Set aside", statuses: ["ignored"] },
  done: { label: "Turned into quotations", statuses: ["processed"] },
} as const;
type View = keyof typeof VIEWS;
const OK: Record<string, string> = { aside: "Reply set aside.", back: "Reply put back to sort." };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Spec 6.7 Inbox Triage (OD-09): supplier replies by email that need a person, and every quote waiting for review. */
export default async function InboxPage({ searchParams }: { searchParams: Promise<{ show?: string; ok?: string }> }) {
  const sp = await searchParams;
  const view: View = sp.show === "aside" || sp.show === "done" ? sp.show : "sort";
  const s = await requireSession();
  const perms = await getPermissions(s);
  const canView = perms.quotes.canView || perms.rfq.canView;
  const inbox = studioInboxAddress(s.firm.slug);

  const data = canView ? await withTenantContext(s.firm.id, async (tx) => {
    const ie = schema.inboundEmails;
    const replies = await tx.select({
      id: ie.id, from: ie.fromEmail, subject: ie.subject, receivedAt: ie.receivedAt, status: ie.matchStatus, readError: ie.readError, rfqId: ie.rfqId,
      files: sql<number>`jsonb_array_length(${ie.attachmentBlobUrls})`,
      supplier: schema.suppliers.name, code: schema.projects.projectCode, rfq: schema.rfqs.rfqNumber,
    }).from(ie).leftJoin(schema.suppliers, eq(schema.suppliers.id, ie.supplierId)).leftJoin(schema.projects, eq(schema.projects.id, ie.projectId))
      .leftJoin(schema.rfqs, eq(schema.rfqs.id, ie.rfqId))
      .where(inArray(ie.matchStatus, [...VIEWS[view].statuses])).orderBy(desc(ie.receivedAt)).limit(100);
    const counts = await tx.select({ status: ie.matchStatus, n: sql<number>`count(*)::int` }).from(ie).groupBy(ie.matchStatus);
    const quotes = view === "sort" ? await quotesToReview(tx) : [];
    return { replies, counts, quotes };
  }) : null;

  const count = (v: View) => data?.counts.filter((c) => (VIEWS[v].statuses as readonly string[]).includes(c.status)).reduce((n, c) => n + c.n, 0) ?? 0;
  const reading = data?.replies.some((r) => replyState(r) === "reading");

  return (
    <div className="max-w-[1040px] mx-auto space-y-6">
      <div>
        <h1 className="page-title">Inbox Triage</h1>
        <p className="text-sm text-ink-secondary mt-1.5">Supplier replies that came by email, and every quotation waiting for someone to check it.</p>
      </div>
      <Notice ok={sp.ok ? OK[sp.ok] : undefined} />
      {!canView ? (
        <p className="text-sm text-ink-secondary">Your admin hasn&apos;t given you access to quotes.</p>
      ) : (
        <>
          {reading && <AutoRefresh />}
          <section className="rounded-[24px] bg-surface border border-hairline shadow-card" data-replies>
            <div className="p-5 border-b border-hairline space-y-3">
              <div>
                <h2 className="section-title">Email replies</h2>
                <p className="text-xs text-ink-muted mt-0.5" data-inbox-address>
                  {inbox ? <>Replies to quotation requests sent from presents.design arrive here by themselves. Forward a quotation that reached you directly to <span className="font-mono text-ink-secondary select-all">{inbox}</span>.</>
                    : "Replies to quotation requests will arrive here once the studio inbox is switched on. Until then they reach your own email."}
                </p>
              </div>
              <nav className="flex gap-1" aria-label="Replies">
                {(Object.keys(VIEWS) as View[]).map((v) => (
                  <Link key={v} href={v === "sort" ? "/app/inbox" : `/app/inbox?show=${v}`} aria-current={v === view ? "page" : undefined}
                    className={`rounded-[8px] px-3 py-1.5 text-sm ${v === view ? "bg-hover text-ink" : "text-ink-secondary hover:text-ink"}`} data-view={v}>
                    {VIEWS[v].label} <span className="num text-ink-muted">{count(v)}</span>
                  </Link>
                ))}
              </nav>
            </div>
            {data!.replies.length === 0 ? (
              <p className="p-5 text-sm text-ink-secondary" data-replies-empty>
                {view === "sort" ? "Nothing to sort. Replies the app can match to a request become quotations to review below." : view === "aside" ? "No replies set aside." : "No replies turned into quotations yet."}
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border-hairline)]">
                {data!.replies.map((r) => {
                  const state = replyState(r);
                  return (
                    <li key={r.id}>
                      <Link href={`/app/inbox/${r.id}`} className="px-5 py-3.5 flex items-center gap-4 hover:bg-hover" data-reply={r.id}>
                        <span className="flex-1 min-w-0">
                          <span className="block text-sm truncate">{r.subject}</span>
                          <span className="block text-xs text-ink-muted truncate">
                            {r.supplier ?? r.from} · <LocalTime iso={r.receivedAt.toISOString()} />
                            {r.files > 0 && <> · {plural(r.files, "file", "files")}</>}
                            {r.rfq && <> · <span className="font-mono">{r.rfq}</span></>}
                            {!r.rfq && r.code && <> · <span className="font-mono">{r.code}</span></>}
                          </span>
                        </span>
                        <span className={REPLY_STATE[state].pill} data-reply-state={state}>{REPLY_STATE[state].label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {view === "sort" && (
            <section className="rounded-[24px] bg-surface border border-hairline shadow-card" data-review-queue>
              <div className="p-5 border-b border-hairline">
                <h2 className="section-title">Quotations waiting for review</h2>
                <p className="text-xs text-ink-muted mt-0.5">From every active project. Check each one, then accept it to put its prices on the products.</p>
              </div>
              {data!.quotes.length === 0 ? (
                <p className="p-5 text-sm text-ink-secondary">No quotations are waiting.</p>
              ) : (
                <ul className="divide-y divide-[var(--border-hairline)]">
                  {data!.quotes.map((q) => (
                    <li key={q.id}>
                      <Link href={`/app/projects/${q.projectId}/quotes/${q.id}`} className="px-5 py-3.5 flex items-center gap-4 hover:bg-hover" data-review-quote={q.id}>
                        <span className="flex-1 min-w-0">
                          <span className="block text-sm truncate">{q.supplier}</span>
                          <span className="block text-xs text-ink-muted truncate">
                            <span className="font-mono">{q.code}</span> · {q.project} · {SOURCE_LABEL[q.source]} · {plural(q.lines, "product", "products")} priced
                          </span>
                        </span>
                        {q.marks > 0 && <span className="pill pill-yellow" data-marks={q.marks}>{plural(q.marks, "value", "values")} to check</span>}
                        <span className="text-xs text-ink-muted whitespace-nowrap"><LocalTime iso={q.updatedAt.toISOString()} /></span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
