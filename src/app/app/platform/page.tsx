import { notFound } from "next/navigation";
import { readPlatformUsage } from "@/db";
import { LocalTime } from "@/components/local-time";
import { ROOT_DOMAIN } from "@/lib/hosts";
import { SEAT_FLOOR_EUR, isFounder } from "@/lib/platform";
import { requireSession } from "@/lib/session";
import { FREE_PLAN, inviteUrl, listInvites } from "@/lib/studio-invites";
import { StudioInvites, type InviteRow } from "./invites";

export const metadata = { title: "Platform · presents.design" };

const PLAN: Record<string, string> = { per_seat: "Per seat", per_active_project: "Per active project", [FREE_PLAN]: "Free" };
const eur = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(n);

/**
 * Spec 7.5 and OD-11: every studio's usage for invoicing by hand. Only the founder's account reaches it (his decision,
 * 21 Dec 2026); anyone else gets a plain 404. Counts only: no client, product or price data leaves a studio here.
 */
export default async function PlatformPage() {
  const s = await requireSession();
  if (!isFounder(s)) notFound();
  const [rows, invites] = await Promise.all([readPlatformUsage(), listInvites()]);
  const inviteRows: InviteRow[] = invites.map((i) => {
    const firm = rows.find((r) => r.firmId === i.firmId);
    return {
      id: i.id, label: i.label, url: inviteUrl(i.token), createdAt: (i.emailedAt ?? i.createdAt).toISOString(),
      email: !!i.email, sent: !!i.emailedAt,
      state: !i.usedAt ? "waiting" : firm?.lastSignInAt ? "in" : "started", studio: firm?.name ?? null,
    };
  });
  const perSeat = rows.filter((r) => r.billingPlanModel === "per_seat");
  const sum = (list: typeof rows, f: (r: (typeof rows)[number]) => number) => list.reduce((a, r) => a + f(r), 0);
  const kpis = [
    { label: "Studios", value: String(rows.length), key: "studios" },
    { label: "Active people", value: String(sum(rows, (r) => r.activeUserCount)), key: "people" },
    { label: "Active projects", value: String(sum(rows, (r) => r.activeProjectCount)), key: "projects" },
    { label: `Seats at ${eur(SEAT_FLOOR_EUR)} a month`, value: eur(sum(perSeat, (r) => r.activeUserCount) * SEAT_FLOOR_EUR), key: "floor" },
  ];

  return (
    <div className="max-w-[1180px] mx-auto space-y-6">
      <div>
        <p className="eyebrow">Only your account sees this page</p>
        <h1 className="page-title mt-1">Platform</h1>
        <p className="text-sm text-ink-secondary mt-1 max-w-[720px]">
          Each studio&apos;s people and projects as they stand now, for invoicing by hand. Active people are the seats. Invited
          people and upcoming projects show under the counts; removed people and completed projects don&apos;t count.
        </p>
      </div>

      <StudioInvites rows={inviteRows} />

      <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {kpis.map((k) => (
          <div key={k.key} className="rounded-[16px] bg-surface border border-hairline shadow-card px-4 py-3" data-kpi={k.key}>
            <dt className="text-[12px] text-ink-muted">{k.label}</dt>
            <dd className="font-display text-[28px] leading-tight num mt-0.5">{k.value}</dd>
          </div>
        ))}
      </dl>

      <div className="rounded-[20px] bg-surface border border-hairline shadow-card overflow-hidden">
        <table className="w-full text-[13px]">
          <thead className="text-left text-[12px] text-ink-muted bg-subtle">
            <tr>
              <th className="font-medium px-4 py-2.5">Studio</th>
              <th className="font-medium px-4 py-2.5">Plan</th>
              <th className="font-medium px-4 py-2.5 text-right">Active people</th>
              <th className="font-medium px-4 py-2.5 text-right">Active projects</th>
              <th className="font-medium px-4 py-2.5 text-right">AI readings this month</th>
              <th className="font-medium px-4 py-2.5">Last sign-in</th>
              <th className="font-medium px-4 py-2.5 text-right">At {eur(SEAT_FLOOR_EUR)} a seat</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {rows.length === 0 && <tr><td colSpan={7} className="px-4 py-6 text-ink-secondary">No studios yet.</td></tr>}
            {rows.map((r) => (
              <tr key={r.firmId} data-studio={r.slug} className="align-top">
                <td className="px-4 py-3">
                  <p className="font-medium">{r.name}</p>
                  <p className="text-[12px] text-ink-muted whitespace-nowrap">{r.slug}.{ROOT_DOMAIN} · since <LocalTime iso={r.createdAt.toISOString()} withTime={false} /></p>
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {PLAN[r.billingPlanModel] ?? r.billingPlanModel}
                  {r.billingSeatLimit != null && <p className="text-[12px] text-ink-muted num">{r.billingSeatLimit} seats agreed</p>}
                </td>
                <td className="px-4 py-3 text-right">
                  <span className="num" data-active-people>{r.activeUserCount}</span>
                  {r.invitedUserCount > 0 && <p className="text-[12px] text-ink-muted num" data-invited>{r.invitedUserCount} invited</p>}
                </td>
                <td className="px-4 py-3 text-right">
                  <span className="num" data-active-projects>{r.activeProjectCount}</span>
                  {r.upcomingProjectCount > 0 && <p className="text-[12px] text-ink-muted num" data-upcoming>{r.upcomingProjectCount} upcoming</p>}
                </td>
                <td className="px-4 py-3 text-right num" data-ai>{r.aiRequestsThisMonth}</td>
                <td className="px-4 py-3 whitespace-nowrap">{r.lastSignInAt ? <LocalTime iso={r.lastSignInAt.toISOString()} /> : <span className="text-ink-muted">Never</span>}</td>
                <td className="px-4 py-3 text-right" data-floor>
                  {r.billingPlanModel === "per_seat"
                    ? <span className="num">{eur(r.activeUserCount * SEAT_FLOOR_EUR)}</span>
                    : <span className="text-ink-muted">{r.billingPlanModel === FREE_PLAN ? "Free" : "Priced per project"}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
