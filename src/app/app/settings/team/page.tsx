import { desc, eq } from "drizzle-orm";
import { withTenantContext, schema } from "@/db";
import { requireAdmin } from "@/lib/session";
import { Notice } from "@/components/auth-card";
import { SettingsTabs } from "@/components/settings-tabs";
import { inviteUser } from "./actions";
import { RevokeButton, RoleMenu, RoleSwitch } from "./person";
import { ROLE_LABEL, ROLE_SAYS, type TeamRole } from "./roles";

export const metadata = { title: "Team · presents.design" };

const MSG: Record<string, string> = {
  invite: "Enter a name and a valid email.",
  taken: "That email already belongs to a studio. Each person signs in to one studio only.",
  self: "You can't remove yourself. Make somebody else an admin first.",
  lastadmin: "A studio needs one admin. Make somebody else an admin first.",
  invited: "Invitation sent. They join as a Designer.", role: "Role changed.", revoked: "Removed from the studio and logged off everywhere.",
};
const SAID: Record<string, string> = { user_invited: "invited", user_revoked: "removed", role_admin: "made admin", role_designer: "made designer", role_view: "made view only", admin_transferred: "made admin", permissions_updated: "changed what they may do" };
const STATUS_PILL: Record<string, string> = { active: "pill pill-green", invited: "pill pill-yellow", revoked: "pill pill-red" };

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; look?: string }> }) {
  const { error, ok, look } = await searchParams;
  const { user: me, firm } = await requireAdmin();
  const { users, perms, audit } = await withTenantContext(firm.id, async (tx) => ({
    users: await tx.select().from(schema.users).orderBy(schema.users.createdAt),
    perms: await tx.select().from(schema.userModulePermissions),
    audit: await tx.select({ log: schema.permissionAuditLogs, actor: schema.users.fullName })
      .from(schema.permissionAuditLogs).innerJoin(schema.users, eq(schema.users.id, schema.permissionAuditLogs.actorUserId))
      .orderBy(desc(schema.permissionAuditLogs.createdAt)).limit(20),
  }));
  // View only: nothing but looking, anywhere. Everybody else who is not an admin is a Designer.
  const roleOf = (u: (typeof users)[number]): TeamRole => u.role === "admin" ? "admin"
    : perms.some((p) => p.userId === u.id && (p.canCreate || p.canEdit || p.canDelete || p.canApprove || p.canSendExternal)) ? "designer" : "view";
  const admins = users.filter((u) => u.role === "admin" && u.status === "active").length;
  const nameOf = (uid: string) => users.find((u) => u.id === uid)?.fullName ?? "Unknown";

  return (
    <div className="max-w-[1040px] mx-auto space-y-8">
      <div>
        <h1 className="page-title">Settings</h1>
        <p className="text-sm text-ink-secondary mt-1">Everyone signs in with their own work email, on one computer at a time.</p>
      </div>
      <SettingsTabs current="team" />
      <Notice error={error ? MSG[error] : undefined} ok={ok ? MSG[ok] : undefined} />

      <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-6">
        <h2 className="text-sm font-semibold">Invite a team member</h2>
        <form action={inviteUser} className="mt-4 flex gap-3 items-end">
          <label className="flex-1"><span className="field-label">Full name</span><input className="input" name="fullName" required /></label>
          <label className="flex-1"><span className="field-label">Work email</span><input className="input" type="email" name="email" required /></label>
          <button className="btn-primary">Send invite</button>
        </form>
      </section>

      {look === "c" ? (
        <section className="rounded-[24px] bg-surface border border-hairline shadow-card" data-team-table>
          <div className="px-6 py-4 border-b border-hairline grid grid-cols-3 gap-6">
            {(Object.keys(ROLE_LABEL) as TeamRole[]).map((r) => (
              <p key={r} className="text-xs text-ink-secondary"><span className="block font-display text-[19px] text-ink mb-0.5">{ROLE_LABEL[r]}</span>{ROLE_SAYS[r]}</p>
            ))}
          </div>
          <ul className="divide-y divide-[var(--border-hairline)]">
            {users.map((u) => (
              <li key={u.id} className="px-6 h-[64px] flex items-center gap-4">
                <div className="flex-1 min-w-0"><p className="text-sm font-semibold truncate">{u.fullName}</p><p className="text-xs text-ink-muted truncate">{u.email}</p></div>
                {u.status === "revoked" ? <span className="text-sm text-ink-muted w-[132px]">Removed</span> : u.status === "invited" && false ? null
                  : <RoleMenu userId={u.id} name={u.fullName} role={roleOf(u)} locked={u.role === "admin" && admins < 2} />}
                <span className="w-[72px] text-right">{u.id !== me.id && u.status !== "revoked" && <RevokeButton userId={u.id} name={u.fullName} />}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : look === "b" ? (
        <div className="grid grid-cols-3 gap-5 items-start" data-team-groups>
          {(Object.keys(ROLE_LABEL) as TeamRole[]).map((r) => { const here = users.filter((u) => u.status !== "revoked" && roleOf(u) === r); return (
            <section key={r} className="rounded-[24px] bg-surface border border-hairline shadow-card">
              <div className="p-5 border-b border-hairline">
                <h2 className="font-display text-[24px] leading-tight">{ROLE_LABEL[r]} <span className="num text-sm text-ink-muted ml-1">{here.length}</span></h2>
                <p className="text-xs text-ink-secondary mt-1.5 min-h-[48px]">{ROLE_SAYS[r]}</p>
              </div>
              <ul className="divide-y divide-[var(--border-hairline)]">
                {here.length === 0 && <li className="p-5 text-sm text-ink-muted">Nobody yet.</li>}
                {here.map((u) => (
                  <li key={u.id} className="p-5">
                    <p className="text-sm font-semibold truncate">{u.fullName}</p><p className="text-xs text-ink-muted truncate">{u.email}</p>
                    <div className="mt-3 flex items-center gap-2">
                      <RoleMenu userId={u.id} name={u.fullName} role={r} locked={u.role === "admin" && admins < 2} />
                      {u.id !== me.id && <RevokeButton userId={u.id} name={u.fullName} />}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ); })}
        </div>
      ) : users.map((u) => (
        <section key={u.id} className="rounded-[24px] bg-surface border border-hairline shadow-card">
          <div className="p-5 flex items-center gap-3 border-b border-hairline">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold">{u.fullName}</p>
              <p className="text-xs text-ink-muted">{u.email}</p>
            </div>
            {u.status !== "active" && <span className={STATUS_PILL[u.status]}>{u.status === "revoked" ? "Removed" : "Invited"}</span>}
            {u.id !== me.id && u.status !== "revoked" && <RevokeButton userId={u.id} name={u.fullName} />}
          </div>
          {u.status !== "revoked" && (
            <RoleSwitch userId={u.id} name={u.fullName} role={roleOf(u)}
              locked={u.role === "admin" && admins < 2 ? "The studio's only admin. Make somebody else an admin to change this." : null} />
          )}
        </section>
      ))}

      <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-6">
        <h2 className="text-sm font-semibold">Access history</h2>
        <ul className="mt-3 divide-y divide-[var(--border-hairline)] text-sm">
          {audit.length === 0 && <li className="py-2 text-ink-muted">No changes yet.</li>}
          {audit.map(({ log, actor }) => (
            <li key={log.id} className="py-2 flex justify-between gap-4">
              <span>{actor} · {SAID[log.action] ?? log.action.replace(/_/g, " ")} · {nameOf(log.targetUserId)}</span>
              <span className="text-ink-muted num">{log.createdAt.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Athens" })}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
