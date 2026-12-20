import Link from "next/link";
import { notFound } from "next/navigation";
import { count, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { getPermissions } from "@/lib/access";
import { Notice } from "@/components/auth-card";
import { NEXT_STATUS, ROLE_LABEL, STATUS_LABEL, STATUS_PILL, TRANSITION_LABEL } from "@/lib/projects";
import {
  addTeamMember, addZone, changeStatus, deleteZone, moveZone, removeTeamMember, renameZone, startNextPhase, updateDetails,
} from "./actions";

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
};
const LOCK_NOTE = {
  upcoming: "Upcoming: you can collect products, set up areas and add documents. Quotes, RFQs, the BOQ and tracking unlock once the client signs and you make the project active.",
  active: null,
  completed: "Completed: this project is a read-only archive. Client links that are still live keep working. Reopen it for a new phase of the same work, or start a new linked project.",
} as const;

export default async function ProjectPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }>;
}) {
  const { id } = await params;
  const { error, ok } = await searchParams;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [p] = await tx.select().from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
    if (!p) return null;
    const zones = await tx.select().from(schema.zones).where(eq(schema.zones.projectId, id)).orderBy(schema.zones.sortOrder, schema.zones.createdAt);
    const zoneItems = await tx.select({ zoneId: schema.projectLinkZones.zoneId, n: count() }).from(schema.projectLinkZones)
      .where(eq(schema.projectLinkZones.projectId, id)).groupBy(schema.projectLinkZones.zoneId);
    const team = await tx.select({ m: schema.projectTeamMembers, name: schema.users.fullName, email: schema.users.email })
      .from(schema.projectTeamMembers).innerJoin(schema.users, eq(schema.users.id, schema.projectTeamMembers.userId))
      .where(eq(schema.projectTeamMembers.projectId, id)).orderBy(schema.projectTeamMembers.createdAt);
    const people = await tx.select({ id: schema.users.id, name: schema.users.fullName, status: schema.users.status }).from(schema.users).orderBy(schema.users.fullName);
    const related = p.relatedProjectIds.length
      ? await tx.select({ id: schema.projects.id, code: schema.projects.projectCode, name: schema.projects.name, status: schema.projects.status })
          .from(schema.projects).where(inArray(schema.projects.id, p.relatedProjectIds))
      : [];
    return { p, zones, zoneItems, team, people: people.filter((u) => u.status !== "revoked"), related };
  });
  if (!data) notFound();
  const { p, zones, zoneItems, team, people, related } = data;
  const readOnly = p.status === "completed";
  const z_ = perms.zones;
  const itemsIn = (zoneId: string) => zoneItems.find((x) => x.zoneId === zoneId)?.n ?? 0;

  return (
    <div className="max-w-[1040px] space-y-6">
      <div>
        <Link href={`/app?tab=${p.status}`} className="text-xs text-ink-muted hover:text-ink">← Projects</Link>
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
              <button className={to === "active" && p.status === "upcoming" ? "btn-primary" : "btn-quiet border border-hairline"}>
                {TRANSITION_LABEL[`${p.status}>${to}`]}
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
      </div>

      <Notice error={error ? ERR[error] ?? "Something went wrong." : undefined} ok={ok ? OK[ok] : undefined} />
      {LOCK_NOTE[p.status] && <p className="text-sm text-ink-secondary rounded-[12px] bg-subtle border border-hairline px-4 py-3">{LOCK_NOTE[p.status]}</p>}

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
                  <li key={zn.id} className="px-5 py-3 flex items-center gap-2">
                    {z_.canEdit && !readOnly ? (
                      <form action={renameZone} className="flex-1 flex items-center gap-2">
                        <input type="hidden" name="projectId" value={p.id} /><input type="hidden" name="zoneId" value={zn.id} />
                        <input className="input h-9 flex-1" name="name" defaultValue={zn.name} aria-label="Area name" required maxLength={120} />
                        <button className="btn-quiet">Save</button>
                      </form>
                    ) : <span className="flex-1 text-sm">{zn.name}</span>}
                    <span className="text-xs text-ink-muted num w-[72px] text-right">{n} {n === 1 ? "product" : "products"}</span>
                    {z_.canEdit && !readOnly && (
                      <>
                        <form action={moveZone}><input type="hidden" name="projectId" value={p.id} /><input type="hidden" name="zoneId" value={zn.id} /><input type="hidden" name="dir" value="up" />
                          <button className="btn-quiet px-2" disabled={i === 0} aria-label="Move up">↑</button></form>
                        <form action={moveZone}><input type="hidden" name="projectId" value={p.id} /><input type="hidden" name="zoneId" value={zn.id} /><input type="hidden" name="dir" value="down" />
                          <button className="btn-quiet px-2" disabled={i === zones.length - 1} aria-label="Move down">↓</button></form>
                      </>
                    )}
                    {z_.canDelete && !readOnly && (
                      <form action={deleteZone}><input type="hidden" name="projectId" value={p.id} /><input type="hidden" name="zoneId" value={zn.id} />
                        <button className="btn-quiet btn-danger" disabled={n > 0} title={n > 0 ? "Only empty areas can be removed" : undefined}>Remove</button></form>
                    )}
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
