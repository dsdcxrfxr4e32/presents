import Link from "next/link";
import { IconBack } from "@/components/icons";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { ProjectHeader } from "@/components/project-header";
import { getPermissions } from "@/lib/access";
import { candidates, currentBoq } from "@/lib/boq";
import { requireSession } from "@/lib/session";
import { addProducts } from "../actions";
import { ProductOption } from "../product-option";
import { Submit } from "@/components/submit";

export const metadata = { title: "Add to the final list · presents.design" };

/** Products added to the draft by hand (spec 4.8.1). On a project's first BOQ, the client's approvals come ticked. */
export default async function AddToBoqPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [p] = await tx.select({ id: schema.projects.id, name: schema.projects.name, code: schema.projects.projectCode, status: schema.projects.status, clientName: schema.projects.clientName })
      .from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
    if (!p) return null;
    const cur = await currentBoq(tx, id);
    return { p, cur, options: perms.boq.canCreate ? await candidates(tx, id, cur?.id ?? null) : [] };
  });
  if (!data) notFound();
  const { p, cur, options } = data;
  const back = `/app/projects/${p.id}/boq`;
  const blocked = !perms.boq.canCreate ? "You don't have permission to add to the final list. Ask your admin."
    : p.status === "completed" ? "This project is archived, so its final list can't change." : null;

  return (
    <div className="max-w-[920px] mx-auto space-y-6">
      <ProjectHeader p={p} current="boq" />
      <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
        <div className="p-5 border-b border-hairline">
          <Link href={back} className="text-xs text-ink-muted hover:text-ink"><IconBack /> Final list</Link>
          <h2 className="section-title mt-1">Add products to the final list</h2>
          <p className="text-xs text-ink-muted mt-0.5">
            {cur?.status === "final"
              ? `Adding opens version ${cur.versionNumber + 1} as a draft, starting from the final.`
              : "Each product goes on the draft with the project's quantity, client price, supplier and quote."}
          </p>
        </div>
        {blocked ? <p className="p-5 text-sm text-ink-secondary">{blocked}</p>
          : options.length === 0 ? <p className="p-5 text-sm text-ink-secondary">Every product in this project is already on the final list, or is out of play in the archive.</p>
          : (
            <form action={addProducts.bind(null, p.id)} data-add-form>
              <div className="divide-y divide-[var(--border-hairline)]">
                {options.map((o) => <ProductOption key={o.id} o={o} type="checkbox" name="link" checked={!cur && o.status === "approved"} />)}
              </div>
              <div className="p-5 border-t border-hairline flex items-center gap-3">
                <Submit busy="Adding…" className="btn-primary">Add to the final list</Submit>
                <Link href={back} className="text-sm text-ink-secondary hover:text-ink">Cancel</Link>
              </div>
            </form>
          )}
      </section>
    </div>
  );
}
