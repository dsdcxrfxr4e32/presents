import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { getPermissions } from "@/lib/access";
import { Notice } from "@/components/auth-card";
import { NewPresentationForm } from "./form";

export const metadata = { title: "New presentation · presents.design" };

const ERR: Record<string, string> = {
  permission: "You don't have permission to create presentations. Ask your studio admin.",
  description: "Give the presentation a short name, for example Living room, first round.",
  products: "Choose at least one product.",
  expiry: "Set how long the link stays open: at least one hour and at most 90 days.",
  archived: "This project is completed, so it's read-only.",
  missing: "That project no longer exists.",
};

export default async function NewPresentationPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; links?: string }>;
}) {
  const { id } = await params;
  const { error, links: chosenOnBoard } = await searchParams;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [p] = await tx.select({ id: schema.projects.id, name: schema.projects.name, code: schema.projects.projectCode, status: schema.projects.status })
      .from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
    if (!p) return null;
    const zones = await tx.select({ id: schema.zones.id, name: schema.zones.name }).from(schema.zones)
      .where(eq(schema.zones.projectId, id)).orderBy(schema.zones.sortOrder, schema.zones.createdAt);
    const l = schema.projectLinks;
    const links = await tx.select({
      linkId: l.id, title: l.snapshotTitle, brand: l.snapshotBrand, imageUrl: l.snapshotImageBlobUrl, clientPrice: l.snapshotClientPrice,
      currency: l.currency, quantity: l.quantity, status: l.linkStatus,
    }).from(l).where(and(eq(l.projectId, id), inArray(l.linkStatus, ["dump", "active", "approved"]))).orderBy(asc(l.linkedAt), asc(l.id));
    const placements = links.length
      ? await tx.select({ linkId: schema.projectLinkZones.projectLinkId, zoneId: schema.projectLinkZones.zoneId }).from(schema.projectLinkZones)
        .where(eq(schema.projectLinkZones.projectId, id))
      : [];
    return { p, zones, links, placements };
  });
  if (!data) notFound();
  const { p, zones, links, placements } = data;
  const back = `/app/projects/${p.id}/presentations`;

  if (!perms.presentations.canCreate || p.status === "completed") {
    return (
      <div className="max-w-[720px] space-y-4">
        <Link href={back} className="text-xs text-ink-muted hover:text-ink">← Presentations</Link>
        <p className="text-sm text-ink-secondary">
          {p.status === "completed" ? ERR.archived : ERR.permission}
        </p>
      </div>
    );
  }

  const live = new Set(links.map((x) => x.linkId));
  const areas = zones.map((zn) => ({ id: zn.id, name: zn.name, linkIds: placements.filter((pl) => pl.zoneId === zn.id && live.has(pl.linkId)).map((pl) => pl.linkId) }))
    .filter((a) => a.linkIds.length > 0);
  const placed = new Set(placements.map((pl) => pl.linkId));

  return (
    <div className="max-w-[880px] space-y-6">
      <div>
        <Link href={back} className="text-xs text-ink-muted hover:text-ink">← Presentations</Link>
        <p className="font-mono text-xs text-ink-muted mt-2 mb-1.5">{p.code}</p>
        <h1 className="page-title">New presentation</h1>
        <p className="text-sm text-ink-secondary mt-1.5">{p.name}</p>
      </div>
      <Notice error={error ? ERR[error] ?? "Something went wrong." : undefined} />
      {links.length === 0 ? (
        <p className="text-sm text-ink-secondary rounded-[12px] bg-subtle border border-hairline px-4 py-3">
          This project has no products to present yet.{" "}
          <Link href={`/app/library/new?project=${p.id}`} className="underline underline-offset-4 text-ink">Add a product</Link> or{" "}
          <Link href={`/app/library?to=${p.id}`} className="underline underline-offset-4 text-ink">pick from the library</Link> first.
        </p>
      ) : (
        <NewPresentationForm
          projectId={p.id}
          areas={areas}
          unplaced={links.filter((x) => !placed.has(x.linkId)).map((x) => x.linkId)}
          products={links.map((x) => ({ ...x, approved: x.status === "approved" }))}
          chosen={(chosenOnBoard ?? "").split(",").filter((x) => live.has(x))}
        />
      )}
    </div>
  );
}
