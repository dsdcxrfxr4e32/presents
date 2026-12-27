import { desc, eq } from "drizzle-orm";
import { withTenantContext, schema } from "@/db";
import { requireAdmin } from "@/lib/session";
import { MODULES, MODULE_LABELS, ACTIONS, ACTION_LABELS, MODULE_ACTIONS } from "@/lib/permissions";
import { Notice } from "@/components/auth-card";
import { SettingsTabs } from "@/components/settings-tabs";
import { inviteUser, updatePermissions, revokeUser, transferAdmin } from "./actions";

export const metadata = { title: "Team · presents.design" };

const MSG: Record<string, string> = {
  invite: "Enter a name and a valid email.",
  taken: "That email already belongs to a studio. Each person signs in to one studio only.",
  self: "You can't revoke yourself. Transfer admin first.",
  invited: "Invitation sent.", saved: "Permissions saved.", revoked: "Access revoked and signed out everywhere.",
};
const STATUS_PILL: Record<string, string> = { active: "pill pill-green", invited: "pill pill-yellow", revoked: "pill pill-red" };

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const { error, ok } = await searchParams;
  const { user: me, firm } = await requireAdmin();
  const { users, perms, audit } = await withTenantContext(firm.id, async (tx) => ({
    users: await tx.select().from(schema.users).orderBy(schema.users.createdAt),
    perms: await tx.select().from(schema.userModulePermissions),
    audit: await tx.select({ log: schema.permissionAuditLogs, actor: schema.users.fullName })
      .from(schema.permissionAuditLogs).innerJoin(schema.users, eq(schema.users.id, schema.permissionAuditLogs.actorUserId))
      .orderBy(desc(schema.permissionAuditLogs.createdAt)).limit(20),
  }));
  const permFor = (uid: string, m: string) => perms.find((p) => p.userId === uid && p.module === m);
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

      {users.map((u) => (
        <section key={u.id} className="rounded-[24px] bg-surface border border-hairline shadow-card">
          <div className="p-5 flex items-center gap-3 border-b border-hairline">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold">{u.fullName} {u.role === "admin" && <span className="pill ml-2">Admin</span>}</p>
              <p className="text-xs text-ink-muted">{u.email}</p>
            </div>
            <span className={STATUS_PILL[u.status]}>{u.status}</span>
            {u.id !== me.id && u.status !== "revoked" && (
              <>
                {u.status === "active" && u.role !== "admin" && (
                  <form action={transferAdmin}><input type="hidden" name="userId" value={u.id} /><button className="btn-quiet">Make admin</button></form>
                )}
                <form action={revokeUser}><input type="hidden" name="userId" value={u.id} /><button className="btn-quiet btn-danger">Revoke</button></form>
              </>
            )}
          </div>
          {u.role === "admin" ? (
            <p className="p-5 text-sm text-ink-secondary">Admins have every permission in every module.</p>
          ) : u.status !== "revoked" && (
            <form action={updatePermissions} className="p-5">
              <input type="hidden" name="userId" value={u.id} />
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-ink-muted">
                  <th className="font-medium pb-2">Module</th>
                  {ACTIONS.map((a) => <th key={a} className="font-medium pb-2 text-center">{ACTION_LABELS[a]}</th>)}
                </tr></thead>
                <tbody>
                  {MODULES.map((m) => {
                    const p = permFor(u.id, m);
                    return (
                      <tr key={m} className="border-t border-hairline">
                        <td className="py-2">{MODULE_LABELS[m]}</td>
                        {ACTIONS.map((a) => (
                          <td key={a} className="py-2 text-center">
                            {MODULE_ACTIONS[m].includes(a)
                              ? <input type="checkbox" name={`${m}.${a}`} defaultChecked={!!p?.[a]} className="h-4 w-4 accent-[var(--ink-primary)]" aria-label={`${MODULE_LABELS[m]} ${ACTION_LABELS[a]}`} />
                              : <span className="text-ink-muted">·</span>}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="mt-4 flex justify-end"><button className="btn-quiet">Save permissions</button></div>
            </form>
          )}
        </section>
      ))}

      <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-6">
        <h2 className="text-sm font-semibold">Access history</h2>
        <ul className="mt-3 divide-y divide-[var(--border-hairline)] text-sm">
          {audit.length === 0 && <li className="py-2 text-ink-muted">No changes yet.</li>}
          {audit.map(({ log, actor }) => (
            <li key={log.id} className="py-2 flex justify-between gap-4">
              <span>{actor} · {log.action.replace(/_/g, " ")} · {nameOf(log.targetUserId)}</span>
              <span className="text-ink-muted num">{log.createdAt.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Athens" })}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
