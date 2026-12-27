import { schema, withTenantContext } from "@/db";
import { Notice } from "@/components/auth-card";
import { SettingsTabs } from "@/components/settings-tabs";
import { Submit } from "@/components/submit";
import { NOTIFICATION_EVENTS } from "@/lib/notifications";
import { MODULE_LABELS } from "@/lib/permissions";
import { requireAdmin } from "@/lib/session";
import { saveRules } from "./actions";

export const metadata = { title: "Notifications · Settings · presents.design" };

/** Which events reach the team, in the app and by email (spec 5.3.4, notification_rules). */
export default async function NotificationSettingsPage({ searchParams }: { searchParams: Promise<{ ok?: string }> }) {
  const { ok } = await searchParams;
  const { firm } = await requireAdmin();
  const rules = await withTenantContext(firm.id, (tx) => tx.select().from(schema.notificationRules));
  const rule = (key: string) => rules.find((r) => r.eventKey === key);
  const modules = [...new Set(NOTIFICATION_EVENTS.map((e) => e.module))];

  return (
    <div className="max-w-[1040px] mx-auto space-y-8">
      <div>
        <h1 className="page-title">Settings</h1>
        <p className="text-sm text-ink-secondary mt-1">Choose what your team hears about, in the app and by email.</p>
      </div>
      <SettingsTabs current="notifications" />
      <Notice ok={ok === "saved" ? "Saved. New events follow these choices." : undefined} />

      <form action={saveRules} className="rounded-[24px] bg-surface border border-hairline shadow-card" data-rules>
        <div className="p-6 pb-4">
          <h2 className="text-sm font-semibold">Who hears about what</h2>
          <p className="text-sm text-ink-secondary mt-1 max-w-[640px]">
            Each event goes to the project&apos;s team and to whoever sent the client link or request it concerns. Nobody is
            told about a change they made themselves. Email goes to the address each person signs in with.
          </p>
        </div>
        <div className="grid grid-cols-[1fr_96px_96px] gap-x-3 px-6 py-2.5 border-t border-hairline text-[11px] font-medium text-ink-muted" role="row">
          <span>Event</span><span className="text-center">In the app</span><span className="text-center">By email</span>
        </div>
        {modules.map((m) => (
          <div key={m} className="border-t border-hairline">
            <p className="px-6 pt-4 pb-1 text-xs font-medium text-ink-muted">{MODULE_LABELS[m]}</p>
            {NOTIFICATION_EVENTS.filter((e) => e.module === m).map((e) => {
              const r = rule(e.key);
              return (
                <div key={e.key} className="grid grid-cols-[1fr_96px_96px] gap-x-3 items-center px-6 py-2.5" data-rule={e.key}>
                  <span className="text-sm">{e.label}</span>
                  <span className="text-center">
                    <input type="checkbox" name={`app:${e.key}`} defaultChecked={r ? r.notifyInApp : true} aria-label={`${e.label}: in the app`} className="h-4 w-4 accent-[var(--ink-primary)]" />
                  </span>
                  <span className="text-center">
                    <input type="checkbox" name={`email:${e.key}`} defaultChecked={r ? r.notifyEmail : false} aria-label={`${e.label}: by email`} className="h-4 w-4 accent-[var(--ink-primary)]" />
                  </span>
                </div>
              );
            })}
          </div>
        ))}
        <div className="p-6 border-t border-hairline">
          <Submit busy="Saving…" className="btn-primary">Save</Submit>
        </div>
      </form>
    </div>
  );
}
