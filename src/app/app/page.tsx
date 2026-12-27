import Link from "next/link";
import { count, desc, eq } from "drizzle-orm";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { STATUS_LABEL, STATUS_PILL, UNNAMED_PROJECT, type ProjectStatus } from "@/lib/projects";
import { FirstDrop } from "./first-drop";

export const metadata = { title: "Projects · presents.design" };

const TABS: Array<ProjectStatus | "mine"> = ["active", "upcoming", "completed", "mine"];

export default async function ProjectsHome({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: rawTab } = await searchParams;
  const { user, firm } = await requireSession();

  const { rows, counts, tab } = await withTenantContext(firm.id, async (tx) => {
    const counts = await tx.select({ status: schema.projects.status, n: count() }).from(schema.projects).groupBy(schema.projects.status);
    // With no tab asked for, open on the first one that has projects, so a new project is never hidden behind an empty tab.
    const tab = (TABS as string[]).includes(rawTab ?? "") ? (rawTab as (typeof TABS)[number])
      : (["active", "upcoming", "completed"] as const).find((t) => counts.some((c) => c.status === t && c.n > 0)) ?? "active";
    const base = tx.select({ p: schema.projects }).from(schema.projects);
    const rows = tab === "mine"
      ? await tx.selectDistinct({ p: schema.projects }).from(schema.projects)
          .innerJoin(schema.projectTeamMembers, eq(schema.projectTeamMembers.projectId, schema.projects.id))
          .where(eq(schema.projectTeamMembers.userId, user.id)).orderBy(desc(schema.projects.updatedAt))
      : await base.where(eq(schema.projects.status, tab)).orderBy(desc(schema.projects.updatedAt));
    const zoneCounts = await tx.select({ projectId: schema.zones.projectId, n: count() }).from(schema.zones).groupBy(schema.zones.projectId);
    return { rows: rows.map((r) => ({ ...r.p, zones: zoneCounts.find((z) => z.projectId === r.p.id)?.n ?? 0 })), counts, tab };
  });
  const n = (s: string) => counts.find((c) => c.status === s)?.n ?? 0;
  const total = counts.reduce((a, c) => a + c.n, 0);

  if (total === 0) return <FirstDrop />;

  return (
    <div className="max-w-[1040px] mx-auto">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="page-title">Projects</h1>
          <p className="text-sm text-ink-secondary mt-1">Every product, quote and client link lives inside a project.</p>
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
        <div className="mt-8 rounded-[24px] border border-dashed border-strong bg-surface p-10 text-center">
          <p className="text-sm text-ink-secondary">
            {tab === "mine" ? "You are not on a project's team yet." : `No ${STATUS_LABEL[tab as ProjectStatus].toLowerCase()} projects.`}
          </p>
        </div>
      ) : (
        <div className="mt-6 rounded-[24px] bg-surface border border-hairline shadow-card divide-y divide-[var(--border-hairline)]">
          {rows.map((p) => (
            <Link key={p.id} href={`/app/projects/${p.id}/board`} className="flex items-center gap-4 px-6 py-5 hover:bg-hover first:rounded-t-[24px] last:rounded-b-[24px]">
              <span className="font-mono text-xs text-ink-muted w-[72px] shrink-0">{p.projectCode}</span>
              <div className="flex-1 min-w-0">
                <p className={`font-display text-[21px] leading-tight truncate ${p.name === UNNAMED_PROJECT ? "text-ink-muted" : ""}`}>{p.name}</p>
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
