import Link from "next/link";
import { IconBack } from "@/components/icons";
import { notFound } from "next/navigation";
import { alias } from "drizzle-orm/pg-core";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { Notice } from "@/components/auth-card";
import { AutoRefresh } from "@/components/auto-refresh";
import { LocalTime } from "@/components/local-time";
import { Submit } from "@/components/submit";
import { getPermissions } from "@/lib/access";
import { READ_ERROR_TEXT } from "@/lib/inbound";
import { AI_PER_PERSON_HOUR } from "@/lib/ai-limits";
import { errorCode, REPLY_STATE, replyState } from "@/lib/inbox";
import { requireSession } from "@/lib/session";
import { putBackAction, readReplyAction, setAsideAction } from "../actions";
import { requestName, requestNo } from "@/lib/request-name";

export const metadata = { title: "Email reply · presents.design" };
/** Reading a reply into a quote waits for the AI, which can take up to two minutes. */
export const maxDuration = 300;

const ERR: Record<string, string> = {
  permission: "You don't have permission to add quotes. Ask your admin.",
  missing: "That quotation request no longer exists.",
  decided: "This reply was already turned into a quotation or set aside.",
  limit: `You have reached the limit of ${AI_PER_PERSON_HOUR} AI readings an hour. Read it into a quotation a little later.`,
};
const OK: Record<string, string> = { back: "Reply put back to sort." };
const SKIPPED: Record<string, string> = {
  type: "not kept: only PDF, JPEG and PNG files are kept",
  too_big: "not kept: larger than 25 MB",
  limit: "not kept: only the first five files are kept",
};
const size = (n?: number) => (n ? (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`) : "");

/** One supplier reply that came by email: what it says, its files, and the steps to make a quote of it (OD-09). */
export default async function ReplyPage({ params, searchParams }: { params: Promise<{ eid: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { eid } = await params;
  const sp = await searchParams;
  if (!z.string().uuid().safeParse(eid).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.quotes.canView && !perms.rfq.canView) notFound();

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const ie = schema.inboundEmails;
    const handler = alias(schema.users, "handler");
    const [m] = await tx.select({
      id: ie.id, from: ie.fromEmail, to: ie.toEmail, subject: ie.subject, text: ie.bodyText, files: ie.attachmentBlobUrls, receivedAt: ie.receivedAt,
      status: ie.matchStatus, readError: ie.readError, rfqId: ie.rfqId, projectId: ie.projectId, supplierId: ie.supplierId,
      handledAt: ie.handledAt, handledBy: handler.fullName, supplier: schema.suppliers.name, code: schema.projects.projectCode, project: schema.projects.name,
    }).from(ie).leftJoin(handler, eq(handler.id, ie.handledBy)).leftJoin(schema.suppliers, eq(schema.suppliers.id, ie.supplierId))
      .leftJoin(schema.projects, eq(schema.projects.id, ie.projectId)).where(eq(ie.id, eid)).limit(1);
    if (!m) return null;
    const [quote] = await tx.select({ id: schema.quotes.id, projectId: schema.quotes.projectId }).from(schema.quotes).where(eq(schema.quotes.inboundEmailId, eid)).limit(1);
    const r = schema.rfqs;
    const requests = await tx.select({
      id: r.id, number: r.rfqNumber, supplierId: r.supplierId, projectId: r.projectId, supplier: schema.suppliers.name, code: schema.projects.projectCode, project: schema.projects.name,
    }).from(r).innerJoin(schema.suppliers, eq(schema.suppliers.id, r.supplierId)).innerJoin(schema.projects, eq(schema.projects.id, r.projectId))
      .where(eq(schema.projects.status, "active")).orderBy(desc(r.createdAt)).limit(300);
    return { m, quote, requests };
  });
  if (!data) notFound();
  const { m, quote, requests } = data;
  const state = replyState(m);
  const open = m.status === "matched" || m.status === "unmatched_needs_triage";
  // The requests most likely to be the one it answers come first: its own, then the same supplier's, then the project's.
  const score = (x: (typeof requests)[number]) => (x.id === m.rfqId ? 0 : x.supplierId === m.supplierId ? 1 : x.projectId === m.projectId ? 2 : 3);
  const options = [...requests].sort((a, b) => score(a) - score(b));
  const current = requests.find((x) => x.id === m.rfqId);
  const code = errorCode(m.readError);
  const flash = sp.error ? ERR[sp.error] ?? READ_ERROR_TEXT[errorCode(sp.error) ?? "failed"] : undefined;

  return (
    <div className="max-w-[1040px] mx-auto space-y-6">
      {state === "reading" && <AutoRefresh />}
      <div>
        <Link href="/app/inbox" className="text-xs text-ink-muted hover:text-ink"><IconBack /> Inbox Triage</Link>
        <div className="flex items-start gap-4 mt-3">
          <div className="flex-1 min-w-0">
            <h1 className="page-title break-words">{m.subject}</h1>
            <p className="text-sm text-ink-secondary mt-1.5 break-words">
              From <span className="font-mono text-[13px]">{m.from || "an unknown sender"}</span>{m.supplier && <> ({m.supplier})</>} · <LocalTime iso={m.receivedAt.toISOString()} />
            </p>
            <p className="text-xs text-ink-muted mt-0.5 break-all">To {m.to}</p>
          </div>
          <span className={REPLY_STATE[state].pill} data-reply-state={state}>{REPLY_STATE[state].label}</span>
        </div>
      </div>
      <Notice error={flash} ok={sp.ok ? OK[sp.ok] : undefined} />

      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_340px] items-start">
        <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-5 space-y-4 min-w-0">
          <h2 className="section-title">Their email</h2>
          {m.files.length > 0 && (
            <ul className="space-y-1.5" data-attachments>
              {m.files.map((f, n) => (
                <li key={n} className="text-sm flex items-center gap-2 min-w-0">
                  {f.url ? (
                    <a href={`/api/inbox/${m.id}/file/${n}`} target="_blank" rel="noopener" className="underline underline-offset-4 truncate" data-attachment={n}>{f.filename}</a>
                  ) : <span className="text-ink-secondary truncate">{f.filename}</span>}
                  <span className="text-xs text-ink-muted whitespace-nowrap num">{f.skipped ? SKIPPED[f.skipped] : size(f.size)}</span>
                </li>
              ))}
            </ul>
          )}
          {m.text ? (
            <pre className="whitespace-pre-wrap break-words font-sans text-sm text-ink-secondary leading-relaxed max-h-[calc(70vh/var(--ui,1))] overflow-auto border-t border-hairline pt-4" data-email-text>{m.text}</pre>
          ) : <p className="text-sm text-ink-muted">The email has no text.</p>}
        </section>

        <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-5 space-y-4">
          <h2 className="section-title">What it answers</h2>
          {current ? (
            <p className="text-sm text-ink-secondary">
              Quotation request <Link href={`/app/projects/${current.projectId}/quotes/requests/${current.id}`} className="font-mono underline underline-offset-4">{current.number}</Link> to {current.supplier},
              {" "}<span className="font-mono">{current.code}</span> · {current.project}
            </p>
          ) : m.code ? (
            <p className="text-sm text-ink-secondary">Project <span className="font-mono">{m.code}</span> · {m.project}. Which of its quotation requests it answers isn&apos;t clear.</p>
          ) : (
            <p className="text-sm text-ink-secondary">The app couldn&apos;t tell which quotation request this answers.</p>
          )}

          {m.status === "processed" ? (
            quote ? <Link href={`/app/projects/${quote.projectId}/quotes/${quote.id}`} className="btn-primary inline-flex" data-open-quote>Open the quotation</Link>
              : <p className="text-sm text-ink-muted">Its quotation was removed.</p>
          ) : m.status === "ignored" ? (
            <>
              <p className="text-sm text-ink-secondary">
                {m.handledBy ? <>Set aside by {m.handledBy}{m.handledAt && <> on <LocalTime iso={m.handledAt.toISOString()} /></>}.</>
                  : "Set aside by the app: it was an automatic answer, or a message from your own team."}
              </p>
              {(perms.quotes.canCreate || perms.quotes.canEdit) && (
                <form action={putBackAction}>
                  <input type="hidden" name="emailId" value={m.id} />
                  <Submit busy="Putting it back…" className="btn-quiet border border-hairline">Put it back to sort</Submit>
                </form>
              )}
            </>
          ) : (
            <>
              {state === "reading" && <p className="text-sm text-ink-secondary" data-reading>The AI is reading it. This usually takes under a minute.</p>}
              {code && code !== "no_request" && <p className="notice" data-read-error={code}>{READ_ERROR_TEXT[code]}</p>}
              {perms.quotes.canCreate ? (
                requests.length === 0 ? (
                  <p className="text-sm text-ink-muted">There are no quotation requests in active projects to match it to.</p>
                ) : (
                  <form action={readReplyAction} className="space-y-3" data-read-form>
                    <input type="hidden" name="emailId" value={m.id} />
                    <label className="block">
                      <span className="field-label">Quotation request it answers</span>
                      <select name="rfqId" className="input" defaultValue={m.rfqId ?? ""} required>
                        {!m.rfqId && <option value="" disabled>Choose a request</option>}
                        {options.map((x) => (
                          <option key={x.id} value={x.id}>{requestName(x.number)} · {x.supplier} · {x.code} {x.project}</option>
                        ))}
                      </select>
                    </label>
                    <Submit busy="Reading it… up to a minute" className="btn-primary" disabled={state === "reading"}>
                      {m.readError || state === "unread" ? "Read it again into a quotation" : "Read it into a quotation"}
                    </Submit>
                    <p className="text-xs text-ink-muted">The AI reads its files and text against that request&apos;s products. You check the quotation before accepting it.</p>
                    {current && (
                      <p className="text-xs text-ink-muted">
                        Or <Link href={`/app/projects/${current.projectId}/quotes/requests/${current.id}/enter`} className="underline underline-offset-4">type the prices in yourself</Link>.
                      </p>
                    )}
                  </form>
                )
              ) : <p className="text-xs text-ink-muted">Someone with permission to add quotations turns it into a quote.</p>}
              {open && (perms.quotes.canCreate || perms.quotes.canEdit) && (
                <form action={setAsideAction} className="pt-3 border-t border-hairline">
                  <input type="hidden" name="emailId" value={m.id} />
                  <Submit busy="Setting it aside…" className="btn-quiet border border-hairline">Set it aside</Submit>
                  <p className="text-xs text-ink-muted mt-1.5">For a reply with no quotation in it. You can put it back later.</p>
                </form>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
