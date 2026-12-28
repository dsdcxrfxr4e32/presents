import Link from "next/link";
import { AreaName } from "./area-name";
import { IconBack, IconDown, IconNext, IconUp } from "@/components/icons";
import { notFound } from "next/navigation";
import { and, asc, count, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { getPermissions } from "@/lib/access";
import { Notice } from "@/components/auth-card";
import { ProjectTabs } from "@/components/project-tabs";
import { ARCHIVED_LINK, LIVE_LINK } from "@/lib/project-archive";
import { projectStanding, type Standing } from "@/lib/project-standing";
import { NEXT_STATUS, ROLE_LABEL, STATUS_LABEL, STATUS_PILL, TRANSITION_LABEL } from "@/lib/projects";
import {
  addTeamMember, addZone, changeStatus, deleteZone, moveZone, removeTeamMember, renameZone, startNextPhase, updateDetails,
} from "./actions";

export const metadata = { title: "Project · presents.design" };

const ERR: Record<string, string> = {
  permission: "You don't have permission for that. Ask your studio admin.",
  archived: "This project is completed, so it's read-only. Reopen it to make changes.",
  status: "That status change isn't allowed.",
  details: "Check the project details: the name needs at least 2 letters and the currency a 3-letter code.",
  zone: "Enter an area name.",
  duplicate: "An area with that name already exists in this project.",
  notempty: "That area still has products in it. Move or remove them first.",
};
const OK: Record<string, string> = {
  status: "Status updated.", details: "Details saved.", zone: "Areas updated.", zonedeleted: "Area removed.",
  team: "Team updated.", phase: "New phase created and linked to the previous project.",
  product: "Product added to the project.",
};
const LOCK_NOTE = {
  upcoming: null,
  active: null,
  completed: "Completed: this project is a read-only archive. Client links that are still live keep working. Reopen it for a new phase of the same work, or start a new linked project.",
} as const;

export default async function ProjectPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string; photos?: string; look?: string }>;
}) {
  const { id } = await params;
  const { error, ok, photos, look } = await searchParams;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [p] = await tx.select().from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
    if (!p) return null;
    const zones = await tx.select().from(schema.zones).where(eq(schema.zones.projectId, id)).orderBy(schema.zones.sortOrder, schema.zones.createdAt);
    // Counts and lists show the products still in play; declined and replaced ones live in the Archive tab.
    const zoneItems = await tx.select({ zoneId: schema.projectLinkZones.zoneId, n: count() }).from(schema.projectLinkZones)
      .innerJoin(schema.projectLinks, eq(schema.projectLinks.id, schema.projectLinkZones.projectLinkId))
      .where(and(eq(schema.projectLinkZones.projectId, id), inArray(schema.projectLinks.linkStatus, [...LIVE_LINK])))
      .groupBy(schema.projectLinkZones.zoneId);
    const team = await tx.select({ m: schema.projectTeamMembers, name: schema.users.fullName, email: schema.users.email })
      .from(schema.projectTeamMembers).innerJoin(schema.users, eq(schema.users.id, schema.projectTeamMembers.userId))
      .where(eq(schema.projectTeamMembers.projectId, id)).orderBy(schema.projectTeamMembers.createdAt);
    const people = await tx.select({ id: schema.users.id, name: schema.users.fullName, status: schema.users.status }).from(schema.users).orderBy(schema.users.fullName);
    const related = p.relatedProjectIds.length
      ? await tx.select({ id: schema.projects.id, code: schema.projects.projectCode, name: schema.projects.name, status: schema.projects.status })
          .from(schema.projects).where(inArray(schema.projects.id, p.relatedProjectIds))
      : [];
    const items = perms.capture.canView
      ? await tx.select({
        link: schema.projectLinks, supplierName: schema.suppliers.name, groupName: schema.selectionGroups.name,
      }).from(schema.projectLinks)
        .innerJoin(schema.productCards, eq(schema.productCards.id, schema.projectLinks.productCardId))
        .leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.projectLinks.snapshotSupplierId))
        .leftJoin(schema.selectionGroups, eq(schema.selectionGroups.id, schema.productCards.selectionGroupId))
        .where(and(eq(schema.projectLinks.projectId, id), inArray(schema.projectLinks.linkStatus, [...LIVE_LINK]))).orderBy(asc(schema.projectLinks.linkedAt))
      : [];
    const [{ n: archivedItems }] = perms.capture.canView
      ? await tx.select({ n: count() }).from(schema.projectLinks)
        .where(and(eq(schema.projectLinks.projectId, id), inArray(schema.projectLinks.linkStatus, [...ARCHIVED_LINK])))
      : [{ n: 0 }];
    const placements = items.length
      ? await tx.select({ linkId: schema.projectLinkZones.projectLinkId, zoneId: schema.projectLinkZones.zoneId }).from(schema.projectLinkZones)
        .where(eq(schema.projectLinkZones.projectId, id))
      : [];
    const standing = await projectStanding(tx, p, perms);
    return { p, zones, zoneItems, team, people: people.filter((u) => u.status !== "revoked"), related, items, placements, archivedItems, standing };
  });
  if (!data) notFound();
  const { p, zones, zoneItems, team, people, related, items, placements, archivedItems, standing } = data;
  const readOnly = p.status === "completed";
  const z_ = perms.zones;
  const itemsIn = (zoneId: string) => zoneItems.find((x) => x.zoneId === zoneId)?.n ?? 0;

  return (
    <div className="max-w-[1040px] mx-auto space-y-6">
      <div>
        <Link href={`/app?tab=${p.status === "completed" ? "completed" : "active"}`} className="text-xs text-ink-muted hover:text-ink"><IconBack /> Projects</Link>
        <div className="mt-2 flex items-start gap-4">
          <div className="flex-1 min-w-0">
            <p className="font-mono text-xs text-ink-muted mb-1.5">{p.projectCode}</p>
            <h1 className="page-title">{p.name}</h1>
            {p.clientName && <p className="text-sm text-ink-secondary mt-1.5">{p.clientName}</p>}
          </div>
          <span className={STATUS_PILL[p.status]} data-project-status={p.status}>{STATUS_LABEL[p.status]}</span>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {NEXT_STATUS[p.status].map((to) => (
            <form key={to} action={changeStatus}>
              <input type="hidden" name="projectId" value={p.id} /><input type="hidden" name="to" value={to} />
              <button className="btn-quiet border border-hairline">
                {TRANSITION_LABEL[`${p.status === "upcoming" ? "active" : p.status}>${to}`]}
              </button>
            </form>
          ))}
          {p.status === "completed" && (
            <form action={startNextPhase}>
              <input type="hidden" name="projectId" value={p.id} />
              <button className="btn-quiet border border-hairline">Start a new linked project</button>
            </form>
          )}
        </div>
        <ProjectTabs projectId={p.id} current="overview" />
      </div>

      <Notice error={error ? ERR[error] ?? "Something went wrong." : undefined}
        ok={ok ? `${OK[ok] ?? ""}${ok === "product" && photos === "failed" ? " Some photos couldn't be copied from the shop; add them on the product card." : ""}` || undefined : undefined} />
      {LOCK_NOTE[p.status] && <p className="text-sm text-ink-secondary rounded-[12px] bg-subtle border border-hairline px-4 py-3">{LOCK_NOTE[p.status]}</p>}

      <WhereItStands standing={standing} look={look} />

      {/* The products themselves live on the board (founder, 24 Dec 2026: this page no longer repeats them). */}
      {perms.capture.canView && (
        <p className="text-sm text-ink-secondary flex flex-wrap items-center gap-x-4 gap-y-2" data-to-board>
          <Link href={`/app/projects/${p.id}/board`} className="btn-primary min-h-[36px] text-[13px] px-4">Open the board</Link>
          {archivedItems > 0 && <Link href={`/app/projects/${p.id}/archive`} className="underline underline-offset-4 hover:text-ink" data-archive-count>{archivedItems} set aside, in the archive</Link>}
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-6 items-start">
        <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
          <div className="p-5 border-b border-hairline flex items-baseline justify-between">
            <h2 className="section-title">Areas</h2>
            <span className="text-xs text-ink-muted num">{zones.length}</span>
          </div>
          {zones.length === 0 ? (
            <p className="p-5 text-sm text-ink-secondary">No areas yet. Organise the project the way you work: by room, such as a living room or a kitchen, or by any other area, such as outdoor spaces or curtains.</p>
          ) : (
            <ul className="divide-y divide-[var(--border-hairline)]">
              {zones.map((zn, i) => {
                const n = itemsIn(zn.id);
                return (
                  <li key={zn.id} className="group px-5 py-3 flex items-center gap-2 hover:bg-[var(--bg-subtle)] focus-within:bg-[var(--bg-subtle)]">
                    {z_.canEdit && !readOnly ? (
                      <form action={renameZone} className="flex-1 flex items-center gap-2">
                        <input type="hidden" name="projectId" value={p.id} /><input type="hidden" name="zoneId" value={zn.id} />
                        <AreaName key={zn.name} name={zn.name} />
                      </form>
                    ) : <span className="flex-1 text-sm">{zn.name}</span>}
                    <span className="text-xs text-ink-muted num w-[104px] shrink-0 whitespace-nowrap text-right">{n} {n === 1 ? "product" : "products"}</span>
                    {/* The arrows and Remove show on the line under the pointer or in use; on a touch screen they always show. */}
                    <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100" data-area-tools>
                    {z_.canEdit && !readOnly && (
                      <>
                        <form action={moveZone}><input type="hidden" name="projectId" value={p.id} /><input type="hidden" name="zoneId" value={zn.id} /><input type="hidden" name="dir" value="up" />
                          <button className="btn-quiet px-2" disabled={i === 0} aria-label="Move up"><IconUp /></button></form>
                        <form action={moveZone}><input type="hidden" name="projectId" value={p.id} /><input type="hidden" name="zoneId" value={zn.id} /><input type="hidden" name="dir" value="down" />
                          <button className="btn-quiet px-2" disabled={i === zones.length - 1} aria-label="Move down"><IconDown /></button></form>
                      </>
                    )}
                    {z_.canDelete && !readOnly && (
                      <form action={deleteZone}><input type="hidden" name="projectId" value={p.id} /><input type="hidden" name="zoneId" value={zn.id} />
                        <button className="btn-quiet btn-danger" disabled={n > 0} title={n > 0 ? "Only empty areas can be removed" : undefined}>Remove</button></form>
                    )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {z_.canCreate && !readOnly && (
            <form action={addZone} className="p-5 border-t border-hairline flex gap-3 items-end">
              <input type="hidden" name="projectId" value={p.id} />
              <label className="flex-1"><span className="field-label">Add areas</span>
                <input className="input" name="name" placeholder="One area, or several separated by commas" required /></label>
              <button className="btn-primary">Add</button>
            </form>
          )}
        </section>

        <div className="space-y-6">
          <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
            <div className="p-5 border-b border-hairline"><h2 className="section-title">Team</h2>
              <p className="text-xs text-ink-muted mt-0.5">Decides who gets notified and whose “My projects” it shows in.</p></div>
            <ul className="divide-y divide-[var(--border-hairline)]">
              {team.length === 0 && <li className="px-5 py-3 text-sm text-ink-secondary">Nobody assigned yet.</li>}
              {team.map(({ m, name }) => (
                <li key={m.id} className="px-5 py-3 flex items-center gap-2">
                  <div className="flex-1 min-w-0"><p className="text-sm truncate">{name}</p><p className="text-xs text-ink-muted">{ROLE_LABEL[m.projectRole]}</p></div>
                  <form action={removeTeamMember}><input type="hidden" name="projectId" value={p.id} /><input type="hidden" name="memberId" value={m.id} />
                    <button className="btn-quiet btn-danger">Remove</button></form>
                </li>
              ))}
            </ul>
            <form action={addTeamMember} className="p-5 border-t border-hairline space-y-3">
              <input type="hidden" name="projectId" value={p.id} />
              <select className="input" name="userId" required defaultValue="">
                <option value="" disabled>Choose a person</option>
                {people.map((u) => <option key={u.id} value={u.id}>{u.name}{u.status === "invited" ? " (invited)" : ""}</option>)}
              </select>
              <div className="flex gap-2">
                <select className="input flex-1" name="role" defaultValue="design_lead">
                  {Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <button className="btn-primary">Add</button>
              </div>
            </form>
          </section>

          <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-5">
            <h2 className="section-title">Details</h2>
            <form action={updateDetails} className="mt-4 space-y-3">
              <input type="hidden" name="projectId" value={p.id} />
              <fieldset disabled={readOnly} className="space-y-3">
                <label className="block"><span className="field-label">Name</span><input className="input" name="name" defaultValue={p.name} required /></label>
                <label className="block"><span className="field-label">Client</span><input className="input" name="clientName" defaultValue={p.clientName ?? ""} /></label>
                <label className="block"><span className="field-label">Description</span><textarea className="input min-h-[72px] py-2" name="description" defaultValue={p.description ?? ""} /></label>
                <label className="block w-32"><span className="field-label">Currency</span><input className="input font-mono" name="currency" defaultValue={p.defaultCurrency} maxLength={3} required /></label>
                {!readOnly && <button className="btn-quiet border border-hairline">Save details</button>}
              </fieldset>
            </form>
          </section>

          {related.length > 0 && (
            <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-5">
              <h2 className="section-title">Related projects</h2>
              <ul className="mt-3 space-y-2">
                {related.map((r) => (
                  <li key={r.id}><Link href={`/app/projects/${r.id}`} className="flex items-center gap-2 text-sm hover:underline underline-offset-4">
                    <span className="font-mono text-xs text-ink-muted">{r.code}</span><span className="flex-1 truncate">{r.name}</span>
                    <span className={STATUS_PILL[r.status]}>{STATUS_LABEL[r.status]}</span></Link></li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

const TONE: Record<Standing["stages"][number]["tone"], string> = {
  quiet: "bg-[var(--border-strong)]", waiting: "bg-[var(--pill-yellow-ink)]", act: "bg-[var(--pill-red-ink)]", done: "bg-[var(--pill-green-ink)]",
};

const PILL: Record<Standing["stages"][number]["tone"], { background: string; color: string }> = { quiet: { background: "#EFEAE2", color: "#3D342C" }, waiting: { background: "#F1D684", color: "#4A3600" }, act: { background: "#EBB3A6", color: "#6E1D12" }, done: { background: "#B5D3BA", color: "#143F27" } };
const INK: Record<Standing["stages"][number]["tone"], string> = { quiet: "#6F6459", waiting: "#4A3600", act: "#93291B", done: "#143F27" };
/** "21 ready to order" reads as a number and its words. */
const split = (h: string) => { const m = /^(\d+)\s+(.*)$/.exec(h); return m ? { n: m[1], words: m[2] } : { n: "–", words: h }; };

/** Where the project stands, in five steps with counts; each opens the list narrowed to it. Under them, what waits first. */
function WhereItStands({ standing, look }: { standing: Standing; look?: string }) {
  if (standing.stages.length === 0) return null;
  const next = standing.next && (
    <div className="border-t border-hairline px-5 py-3.5 flex flex-wrap items-center gap-3" data-next-step>
      <p className="flex-1 min-w-[260px] text-sm"><span className="text-ink-muted">Next: </span>{standing.next.text}</p>
      {standing.next.action && <Link href={standing.next.href} className="btn-primary min-h-[36px] text-[13px] px-4">{standing.next.action}</Link>}
    </div>
  );
  if (look === "b") return (
    <section className="rounded-[24px] bg-surface border border-hairline shadow-card" data-standing>
      <ol className="grid grid-cols-5">
        {standing.stages.map((st, i) => { const h = split(st.headline); return (
          <li key={st.key} className="min-w-0 relative">
            <Link href={st.href} className="block h-full px-3 pt-6 pb-5 text-center hover:bg-hover" data-stage={st.key} data-tone={st.tone}>
              <p className="text-[13px] tracking-[0.08em] uppercase text-ink-secondary" style={{ fontFamily: "var(--font-logo)" }}>{st.label}</p>
              <p className="font-display leading-none mt-3 num" style={{ fontSize: 58, color: INK[st.tone] }}>{h.n}</p>
              <p className="text-[14px] font-medium mt-2" style={{ color: INK[st.tone] }}>{h.words}</p>
              <p className="text-xs text-ink-muted mt-1.5 px-2">{st.detail}</p>
            </Link>
            {i > 0 && <span aria-hidden className="absolute left-0 top-8 bottom-8 w-px bg-[var(--border-hairline)]" />}
          </li>
        ); })}
      </ol>
      {next}
    </section>
  );
  if (look === "c") return (
    <section className="rounded-[24px] bg-surface border border-hairline shadow-card" data-standing>
      <ol className="divide-y divide-[var(--border-hairline)]">
        {standing.stages.map((st, i) => (
          <li key={st.key}>
            <Link href={st.href} className="flex items-center gap-4 px-5 h-[60px] hover:bg-hover" data-stage={st.key} data-tone={st.tone}>
              <span className="num text-sm text-ink-muted w-4">{i + 1}</span>
              <span className="font-display text-[22px] w-[150px] shrink-0">{st.label}</span>
              <span className="flex-1 min-w-0 truncate text-sm text-ink-secondary">{st.detail}</span>
              <span className="shrink-0 inline-flex items-center justify-center font-semibold whitespace-nowrap" style={{ width: 190, height: 30, borderRadius: 8, fontSize: 13, ...PILL[st.tone] }}>{st.headline}</span>
              <span className="text-ink-muted shrink-0"><IconNext /></span>
            </Link>
          </li>
        ))}
      </ol>
      {next}
    </section>
  );
  return (
    <section className="rounded-[24px] bg-surface border border-hairline shadow-card" data-standing>
      <ol className="grid grid-cols-5 divide-x divide-[var(--border-hairline)]">
        {standing.stages.map((st, i) => (
          <li key={st.key} className="min-w-0">
            <Link href={st.href} className="block h-full px-5 py-4 hover:bg-hover" data-stage={st.key} data-tone={st.tone}>
              <p className="eyebrow flex items-center gap-2"><span className="num">{i + 1}</span>{st.label}<span className={`ml-auto h-2 w-2 rounded-full ${TONE[st.tone]}`} aria-hidden /></p>
              <p className="font-display text-[20px] leading-tight mt-2">{st.headline}</p>
              <p className="text-xs text-ink-muted mt-1">{st.detail}</p>
            </Link>
          </li>
        ))}
      </ol>
      {next}
    </section>
  );
}
