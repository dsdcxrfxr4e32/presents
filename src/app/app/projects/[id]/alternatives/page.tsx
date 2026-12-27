import Image from "next/image";
import { IconBack } from "@/components/icons";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { LocalTime } from "@/components/local-time";
import { ProjectHeader } from "@/components/project-header";
import { getPermissions } from "@/lib/access";
import { SEARCHES_PER_HOUR, SEARCH_STALE_MS } from "@/lib/alternatives/types";
import { AI_PER_PERSON_HOUR } from "@/lib/ai-limits";
import { requireSession } from "@/lib/session";
import { FIND_ALTERNATIVES } from "@/lib/features";

export const metadata = { title: "Alternatives · presents.design" };

const ERR: Record<string, string> = {
  permission: "Finding alternatives needs permission to add products. Ask your studio admin.",
  missing: "That project no longer exists.",
  archived: "This project is completed, so nothing can be added to it.",
  product: "That product is no longer in play on this project, so there is nothing to find alternatives for.",
  busy: `You have started ${SEARCHES_PER_HOUR} searches in the last hour. Try again a little later.`,
  limit: `You have reached the limit of ${AI_PER_PERSON_HOUR} AI readings an hour. Try again a little later.`,
};
const STATUS: Record<string, { label: string; pill: string }> = {
  searching: { label: "Searching", pill: "pill pill-neutral" },
  stopped: { label: "Stopped", pill: "pill pill-red" },
  failed: { label: "Couldn't finish", pill: "pill pill-red" },
  ready: { label: "Ready", pill: "pill pill-yellow" },
  closed: { label: "Closed", pill: "pill" },
};

const safeBack = (v: string | undefined) => (v && /^\/app\/[A-Za-z0-9/_\-?=&.%]*$/.test(v) && !v.includes("//") ? v : "");

/** Every Find Alternatives search in this project, newest first, and where a search that couldn't start says why. */
export default async function AlternativesIndex({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>>;
}) {
  if (!FIND_ALTERNATIVES) notFound();
  const { id } = await params;
  const q = await searchParams;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [p] = await tx.select({ id: schema.projects.id, name: schema.projects.name, code: schema.projects.projectCode, status: schema.projects.status, clientName: schema.projects.clientName })
      .from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
    if (!p) return null;
    if (!perms.capture.canView) return { p, trays: [], counts: [] };
    const T = schema.aiAlternativeTrays, L = schema.projectLinks;
    const trays = await tx.select({
      id: T.id, status: T.status, createdAt: T.createdAt, by: schema.users.fullName, title: L.snapshotTitle, image: L.snapshotImageBlobUrl,
    }).from(T).innerJoin(L, eq(L.id, T.sourceProjectLinkId)).leftJoin(schema.users, eq(schema.users.id, T.createdBy))
      .where(eq(T.projectId, id)).orderBy(desc(T.createdAt)).limit(40);
    const K = schema.aiAlternativeCandidates;
    const counts = trays.length ? await tx.select({
      trayId: K.trayId, all: sql<number>`count(*)::int`, accepted: sql<number>`count(*) filter (where ${K.decision} = 'accepted')::int`,
    }).from(K).where(and(inArray(K.trayId, trays.map((t) => t.id)))).groupBy(K.trayId) : [];
    return { p, trays, counts };
  });
  if (!data) notFound();
  const back = safeBack(q.back);
  const error = q.error ? ERR[q.error] ?? "That search couldn't start. Try again." : undefined;

  return (
    <div className="max-w-[1180px] mx-auto space-y-6">
      <ProjectHeader p={data.p} current="board" />
      {error && <p className="notice" role="alert" data-flash="error">{error}</p>}
      {back && <p><Link href={back} className="text-xs text-ink-muted hover:text-ink"><IconBack /> Back</Link></p>}
      <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
        <div className="p-5 border-b border-hairline">
          <h2 className="section-title">Alternatives searches</h2>
          <p className="text-sm text-ink-secondary mt-1">
            Start one from a product on the board with ≈, or from the product&apos;s page. Each search looks in your library first, then your suppliers&apos; websites, then the open web.
          </p>
        </div>
        {!perms.capture.canView ? (
          <p className="p-5 text-sm text-ink-secondary" data-no-access>Your admin hasn&apos;t given you access to products.</p>
        ) : data.trays.length === 0 ? (
          <p className="p-5 text-sm text-ink-secondary" data-empty>No searches on this project yet.</p>
        ) : (
          <ul className="divide-y divide-[var(--border-hairline)]">
            {data.trays.map((t) => {
              const n = data.counts.find((x) => x.trayId === t.id);
              const st = t.status === "searching" && Date.now() - t.createdAt.getTime() > SEARCH_STALE_MS ? "stopped" : t.status;
              return (
                <li key={t.id} data-tray-row={t.id}>
                  <Link href={`/app/projects/${data.p.id}/alternatives/${t.id}`} className="px-5 py-3 flex items-center gap-3 hover:bg-hover/60">
                    <span className="relative h-10 w-10 shrink-0 rounded-[8px] bg-matte overflow-hidden">
                      {t.image && <Image src={t.image} alt="" fill sizes="80px" className="object-contain p-1 mix-blend-multiply" />}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block font-display text-[17px] leading-tight truncate">Instead of {t.title}</span>
                      <span className="block text-[12px] text-ink-muted">
                        {t.by ?? "Someone in the studio"}, <LocalTime iso={t.createdAt.toISOString()} /> · <span className="num">{n?.all ?? 0}</span> found, <span className="num">{n?.accepted ?? 0}</span> added
                      </span>
                    </span>
                    <span className={STATUS[st]?.pill ?? "pill"}>{STATUS[st]?.label ?? st}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
