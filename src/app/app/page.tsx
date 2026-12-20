import Link from "next/link";
import { count, desc, eq } from "drizzle-orm";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { STATUS_LABEL, STATUS_PILL, type ProjectStatus } from "@/lib/projects";

const TABS: Array<ProjectStatus | "mine"> = ["active", "upcoming", "completed", "mine"];

export default async function ProjectsHome({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: rawTab } = await searchParams;
  const tab = (TABS as string[]).includes(rawTab ?? "") ? (rawTab as (typeof TABS)[number]) : "active";
  const { user, firm } = await requireSession();

  const { rows, counts } = await withTenantContext(firm.id, async (tx) => {
    const base = tx.select({ p: schema.projects }).from(schema.projects);
    const rows = tab === "mine"
      ? await tx.selectDistinct({ p: schema.projects }).from(schema.projects)
          .innerJoin(schema.projectTeamMembers, eq(schema.projectTeamMembers.projectId, schema.projects.id))
          .where(eq(schema.projectTeamMembers.userId, user.id)).orderBy(desc(schema.projects.updatedAt))
      : await base.where(eq(schema.projects.status, tab)).orderBy(desc(schema.projects.updatedAt));
    const counts = await tx.select({ status: schema.projects.status, n: count() }).from(schema.projects).groupBy(schema.projects.status);
    const zoneCounts = await tx.select({ projectId: schema.zones.projectId, n: count() }).from(schema.zones).groupBy(schema.zones.projectId);
    return { rows: rows.map((r) => ({ ...r.p, zones: zoneCounts.find((z) => z.projectId === r.p.id)?.n ?? 0 })), counts };
  });
  const n = (s: string) => counts.find((c) => c.status === s)?.n ?? 0;
  const total = counts.reduce((a, c) => a + c.n, 0);

  return (
    <div className="max-w-[1040px]">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="page-title">Projects</h1>
          <p className="text-sm text-ink-secondary mt-1">Every product, quote and presentation lives inside a project.</p>
        </div>
        <Link href="/app/projects/new" className="btn-primary">New project</Link>
      </div>

      <nav className="mt-6 flex gap-1 border-b border-hairline">
        {TABS.map((t) => (
          <Link key={t} href={`/app?tab=${t}`}
            className={`px-3 py-2 text-sm -mb-px border-b-2 ${t === tab ? "border-ink text-ink font-medium" : "border-transparent text-ink-secondary hover:text-ink"}`}>
            {t === "mine" ? "My projects" : STATUS_LABEL[t]}
            {t !== "mine" && <span className="num ml-1.5 text-ink-muted">{n(t)}</span>}
          </Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <div className="mt-8 rounded-[24px] border border-dashed border-strong bg-surface p-14 text-center">
          <p className="section-title">{total === 0 ? "No projects yet" : "Nothing here"}</p>
          <p className="text-sm text-ink-secondary mt-1">
            {total === 0 ? "Start your first project. You can add its areas and your team straight away."
              : tab === "mine" ? "Projects where you're on the team will show here." : `No ${STATUS_LABEL[tab as ProjectStatus].toLowerCase()} projects.`}
          </p>
          {total === 0 && <Link href="/app/projects/new" className="btn-primary mt-5 inline-flex">New project</Link>}
        </div>
      ) : (
        <div className="mt-6 rounded-[24px] bg-surface border border-hairline shadow-card divide-y divide-[var(--border-hairline)]">
          {rows.map((p) => (
            <Link key={p.id} href={`/app/projects/${p.id}`} className="flex items-center gap-4 px-6 py-5 hover:bg-hover first:rounded-t-[24px] last:rounded-b-[24px]">
              <span className="font-mono text-xs text-ink-muted w-[72px] shrink-0">{p.projectCode}</span>
              <div className="flex-1 min-w-0">
                <p className="font-display text-[21px] leading-tight truncate">{p.name}</p>
                <p className="text-xs text-ink-muted truncate">{p.clientName ?? "No client name yet"}</p>
              </div>
              <span className="text-xs text-ink-muted num">{p.zones} {p.zones === 1 ? "area" : "areas"}</span>
              <span className={STATUS_PILL[p.status]}>{STATUS_LABEL[p.status]}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
