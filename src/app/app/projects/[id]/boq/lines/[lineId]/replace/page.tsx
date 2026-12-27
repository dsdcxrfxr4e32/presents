import Link from "next/link";
import { IconBack } from "@/components/icons";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { ProjectHeader } from "@/components/project-header";
import { getPermissions } from "@/lib/access";
import { candidates, draftOf } from "@/lib/boq";
import { requireSession } from "@/lib/session";
import { replaceLine } from "../../../actions";
import { ProductOption } from "../../../product-option";
import { Submit } from "@/components/submit";

export const metadata = { title: "Replace a product · presents.design" };

/** Spec 3.6.3: swap a BOQ line's product for another of the project's products. */
export default async function ReplaceLinePage({ params }: { params: Promise<{ id: string; lineId: string }> }) {
  const { id, lineId } = await params;
  if (!z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(lineId).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [p] = await tx.select({ id: schema.projects.id, name: schema.projects.name, code: schema.projects.projectCode, status: schema.projects.status, clientName: schema.projects.clientName })
      .from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
    if (!p) return null;
    const draft = await draftOf(tx, id);
    if (!draft) return { p, line: null, options: [] };
    const [line] = await tx.select({ id: schema.boqLines.id, title: schema.boqLines.productTitle, quantity: schema.boqLines.quantity })
      .from(schema.boqLines).where(and(eq(schema.boqLines.id, lineId), eq(schema.boqLines.boqId, draft.id))).limit(1);
    return { p, line: line ?? null, options: line && perms.boq.canEdit ? await candidates(tx, id, draft.id) : [] };
  });
  if (!data) notFound();
  const { p, line, options } = data;
  const back = `/app/projects/${p.id}/boq${line ? `?line=${line.id}#line-${line.id}` : ""}`;
  const blocked = !perms.boq.canEdit ? "You don't have permission to change the final list. Ask your admin."
    : p.status === "completed" ? "This project is archived, so its final list can't change."
    : !line ? "That line is no longer on the draft." : null;

  return (
    <div className="max-w-[920px] mx-auto space-y-6">
      <ProjectHeader p={p} current="boq" />
      <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
        <div className="p-5 border-b border-hairline">
          <Link href={back} className="text-xs text-ink-muted hover:text-ink"><IconBack /> Final list</Link>
          <h2 className="section-title mt-1">{line ? `Replace ${line.title}` : "Replace a product"}</h2>
          <p className="text-xs text-ink-muted mt-0.5">
            The product you choose takes the line&apos;s place, quantity, who orders and notes. The one it replaces leaves the final list and moves to the project archive.
          </p>
        </div>
        {blocked ? <p className="p-5 text-sm text-ink-secondary">{blocked}</p>
          : options.length === 0 ? <p className="p-5 text-sm text-ink-secondary">No other product in this project can take its place. Add the replacement to the project first.</p>
          : line && (
            <form action={replaceLine.bind(null, p.id, line.id)} data-replace-form>
              <div className="divide-y divide-[var(--border-hairline)]">
                {options.map((o) => <ProductOption key={o.id} o={o} type="radio" name="with" />)}
              </div>
              <div className="p-5 border-t border-hairline flex items-center gap-3">
                <Submit busy="Replacing…" className="btn-primary">Replace it</Submit>
                <Link href={back} className="text-sm text-ink-secondary hover:text-ink">Cancel</Link>
              </div>
            </form>
          )}
      </section>
    </div>
  );
}
