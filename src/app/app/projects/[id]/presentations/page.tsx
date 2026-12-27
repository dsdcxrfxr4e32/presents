import Link from "next/link";
import { IconBack } from "@/components/icons";
import { notFound } from "next/navigation";
import { count, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { getPermissions } from "@/lib/access";
import { linkState } from "@/lib/presentations";
import { ProjectTabs } from "@/components/project-tabs";
import { STATUS_LABEL, STATUS_PILL } from "@/lib/projects";
import { StateLine, StatePill } from "./state";

export const metadata = { title: "Client links · presents.design" };

/** The project's presentations, newest first (spec 4.7, 6.7). */
export default async function PresentationsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [p] = await tx.select({ id: schema.projects.id, name: schema.projects.name, code: schema.projects.projectCode, status: schema.projects.status, clientName: schema.projects.clientName })
      .from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
    if (!p) return null;
    if (!perms.presentations.canView) return { p, list: [], decisions: [], notes: [] };
    const t = schema.presentations;
    const list = await tx.select({
      id: t.id, title: t.title, isLinkActive: t.isLinkActive, expiresAt: t.expiresAt, submittedAt: t.submittedAt,
      isLockedBySubmission: t.isLockedBySubmission, killedAt: t.killedAt, createdAt: t.createdAt, by: schema.users.fullName,
    }).from(t).innerJoin(schema.users, eq(schema.users.id, t.createdBy))
      .where(eq(t.projectId, id)).orderBy(desc(t.presentationDate), desc(t.createdAt));
    const ids = list.map((x) => x.id);
    const decisions = ids.length
      ? await tx.select({ pid: schema.presentationItems.presentationId, decision: sql<string>`case when ${schema.presentationItems.clientRemark} is not null then 'remark' else ${schema.presentationItems.clientDecision}::text end`, n: count() })
        .from(schema.presentationItems).where(inArray(schema.presentationItems.presentationId, ids))
        .groupBy(sql`1, 2`)
      : [];
    const notes = ids.length
      ? await tx.select({ pid: schema.cardClientComments.presentationId, n: count() }).from(schema.cardClientComments)
        .where(inArray(schema.cardClientComments.presentationId, ids)).groupBy(schema.cardClientComments.presentationId)
      : [];
    return { p, list, decisions, notes };
  });
  if (!data) notFound();
  const { p, list, decisions, notes } = data;
  const canCreate = perms.presentations.canCreate && p.status !== "completed";
  const tally = (pid: string, d: string) => decisions.filter((x) => x.pid === pid && (d === "all" || x.decision === d)).reduce((a, x) => a + x.n, 0);

  return (
    <div className="max-w-[1040px] mx-auto space-y-6">
      <div>
        <Link href={`/app?tab=${p.status}`} className="text-xs text-ink-muted hover:text-ink"><IconBack /> Projects</Link>
        <div className="mt-2 flex items-start gap-4">
          <div className="flex-1 min-w-0">
            <p className="font-mono text-xs text-ink-muted mb-1.5">{p.code}</p>
            <h1 className="page-title">{p.name}</h1>
            {p.clientName && <p className="text-sm text-ink-secondary mt-1.5">{p.clientName}</p>}
          </div>
          <span className={STATUS_PILL[p.status]}>{STATUS_LABEL[p.status]}</span>
        </div>
        <ProjectTabs projectId={p.id} current="presentations" />
      </div>

      {!perms.presentations.canView ? (
        <p className="text-sm text-ink-secondary">Your admin hasn&apos;t given you access to presentations.</p>
      ) : (
        <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
          <div className="p-5 border-b border-hairline flex items-center gap-4">
            <div className="flex-1">
              <h2 className="section-title">Client links</h2>
              <p className="text-xs text-ink-muted mt-0.5">Each one is a private link where your client approves, declines and comments on the products you chose.</p>
            </div>
            {canCreate && <Link href={`/app/projects/${p.id}/presentations/new`} className="btn-primary">New client link</Link>}
          </div>
          {list.length === 0 ? (
            <p className="p-5 text-sm text-ink-secondary">
              No client links yet.{canCreate ? " Choose products from this project and send your client a link to answer from any phone or computer." : ""}
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border-hairline)]">
              {list.map((x) => {
                const state = linkState(x);
                const total = tally(x.id, "all"), yes = tally(x.id, "approved"), no = tally(x.id, "rejected"), rem = tally(x.id, "remark");
                const n = notes.find((c) => c.pid === x.id)?.n ?? 0;
                return (
                  <li key={x.id}>
                    <Link href={`/app/projects/${p.id}/presentations/${x.id}`} className="px-5 py-4 flex items-center gap-4 hover:bg-hover/60">
                      <div className="flex-1 min-w-0">
                        <p className="font-display text-[19px] leading-snug truncate">{x.title}</p>
                        <p className="text-xs text-ink-muted mt-1 num">
                          {total} {total === 1 ? "product" : "products"} · {yes} yes · {no} no{rem ? ` · ${rem} about the price` : ""} · {n} {n === 1 ? "note" : "notes"} · by {x.by}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <StatePill state={state} />
                        <p className="text-xs text-ink-muted mt-1.5"><StateLine state={state} expiresAt={x.expiresAt} submittedAt={x.submittedAt} killedAt={x.killedAt} /></p>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
