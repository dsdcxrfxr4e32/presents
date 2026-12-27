import Link from "next/link";
import { IconBack } from "@/components/icons";
import { notFound } from "next/navigation";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { ProjectHeader } from "@/components/project-header";
import { getPermissions } from "@/lib/access";
import { draftOf, subtotals } from "@/lib/boq";
import { formatMoney } from "@/lib/money";
import { linkState } from "@/lib/presentations";
import { requireSession } from "@/lib/session";
import { promote } from "../actions";
import { Submit } from "@/components/submit";

export const metadata = { title: "Promote the final list · presents.design" };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Spec 4.8.3: one last look at the draft before it becomes final, with what promoting changes. */
export default async function PromotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [p] = await tx.select({ id: schema.projects.id, name: schema.projects.name, code: schema.projects.projectCode, status: schema.projects.status, clientName: schema.projects.clientName })
      .from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
    if (!p) return null;
    const draft = await draftOf(tx, id);
    if (!draft) return { p, draft: null, lines: [], open: 0 };
    const bl = schema.boqLines, L = schema.projectLinks;
    const lines = await tx.select({ lineTotal: bl.lineTotal, currency: bl.currency, unitPrice: bl.unitPrice, flagged: bl.priceChangedFlag, linkStatus: L.linkStatus })
      .from(bl).innerJoin(L, eq(L.id, bl.projectLinkId)).where(eq(bl.boqId, draft.id));
    const pres = await tx.select({
      isLinkActive: schema.presentations.isLinkActive, expiresAt: schema.presentations.expiresAt,
      submittedAt: schema.presentations.submittedAt, isLockedBySubmission: schema.presentations.isLockedBySubmission,
    }).from(schema.presentations).where(and(eq(schema.presentations.projectId, id), isNull(schema.presentations.submittedAt)));
    return { p, draft, lines, open: pres.filter((x) => linkState(x) === "live").length };
  });
  if (!data) notFound();
  const { p, draft, lines, open } = data;
  const back = `/app/projects/${p.id}/boq`;
  const sums = subtotals(lines);
  const flagged = lines.filter((x) => x.flagged).length;
  const unpriced = lines.filter((x) => Number(x.unitPrice) === 0).length;
  const declined = lines.filter((x) => x.linkStatus === "rejected").length;
  const blocked = !perms.boq.canApprove ? "You don't have permission to promote the final list. Ask your admin."
    : p.status !== "active" ? "Make the project active before promoting the final list."
    : !draft ? "There is no draft to promote."
    : lines.length === 0 ? "Add at least one line before promoting." : null;

  return (
    <div className="max-w-[760px] mx-auto space-y-6">
      <ProjectHeader p={p} current="boq" />
      <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
        <div className="p-5 border-b border-hairline">
          <Link href={back} className="text-xs text-ink-muted hover:text-ink"><IconBack /> Final list</Link>
          <h2 className="section-title mt-1">{draft ? `Promote version ${draft.versionNumber} to final` : "Promote the final list"}</h2>
        </div>
        {blocked ? <p className="p-5 text-sm text-ink-secondary">{blocked}</p> : draft && (
          <div className="p-5 space-y-5">
            <div className="flex flex-wrap gap-x-8 gap-y-3">
              {sums.map((t) => (
                <div key={t.currency}>
                  <p className="eyebrow">Total in {t.currency}</p>
                  <p className="font-display text-[28px] leading-none mt-1.5 num">{formatMoney(t.total, t.currency)}</p>
                  <p className="text-xs text-ink-muted mt-1 num">{plural(t.lines, "line", "lines")}</p>
                </div>
              ))}
            </div>
            {(flagged > 0 || unpriced > 0 || declined > 0) && (
              <ul className="space-y-1.5 text-sm" data-promote-warnings>
                {flagged > 0 && <li><span className="pill pill-yellow">{plural(flagged, "price to check", "prices to check")}</span> <span className="text-ink-secondary">A newer quote changed {flagged === 1 ? "its price" : "their prices"} and nobody has decided yet.</span></li>}
                {unpriced > 0 && <li><span className="pill pill-neutral">{plural(unpriced, "line without a price", "lines without a price")}</span> <span className="text-ink-secondary">{unpriced === 1 ? "It counts" : "They count"} as zero in the totals.</span></li>}
                {declined > 0 && <li><span className="pill pill-red">{plural(declined, "product the client declined", "products the client declined")}</span> <span className="text-ink-secondary">{declined === 1 ? "It is" : "They are"} still on the draft.</span></li>}
              </ul>
            )}
            <div className="rounded-[14px] bg-subtle p-4 text-sm text-ink-secondary space-y-1.5">
              <p>Version {draft.versionNumber} becomes final and can&apos;t change. Any later change opens version {draft.versionNumber + 1} as a draft, starting from it.</p>
              {open > 0
                ? <p data-open-links>{plural(open, "client link", "client links")} for this project {open === 1 ? "is" : "are"} still open. Promoting closes {open === 1 ? "it" : "them"}, so the client&apos;s answers stay as they are.</p>
                : <p>No client link for this project is open.</p>}
            </div>
            <form action={promote.bind(null, p.id)} className="flex items-center gap-3">
              <input type="hidden" name="boqId" value={draft.id} />
              <input type="hidden" name="seen" value={draft.updatedAt.toISOString()} />
              <Submit busy="Promoting…" className="btn-primary">Promote to final</Submit>
              <Link href={back} className="text-sm text-ink-secondary hover:text-ink">Not yet</Link>
            </form>
          </div>
        )}
      </section>
    </div>
  );
}
