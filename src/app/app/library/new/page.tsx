import { asc, desc, inArray, isNull, ne } from "drizzle-orm";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { getPermissions } from "@/lib/access";
import { CaptureFlow } from "./capture-flow";

export const metadata = { title: "New product · presents.design" };

type SP = Promise<{ project?: string }>;

export default async function NewProductPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.capture.canCreate) {
    return (
      <div>
        <h1 className="page-title">Add a product</h1>
        <p className="mt-2 text-sm text-ink-secondary">Your admin hasn&apos;t given you permission to add products.</p>
      </div>
    );
  }

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const groups = await tx.select({ id: schema.selectionGroups.id, name: schema.selectionGroups.name }).from(schema.selectionGroups)
      .orderBy(asc(schema.selectionGroups.sortOrder), asc(schema.selectionGroups.name));
    const suppliers = await tx.select({ id: schema.suppliers.id, name: schema.suppliers.name }).from(schema.suppliers)
      .where(isNull(schema.suppliers.deletedAt)).orderBy(asc(schema.suppliers.name));
    const projects = await tx.select({ id: schema.projects.id, code: schema.projects.projectCode, name: schema.projects.name })
      .from(schema.projects).where(ne(schema.projects.status, "completed")).orderBy(desc(schema.projects.updatedAt));
    const areas = projects.length
      ? await tx.select({ id: schema.zones.id, name: schema.zones.name, projectId: schema.zones.projectId }).from(schema.zones)
        .where(inArray(schema.zones.projectId, projects.map((p) => p.id))).orderBy(asc(schema.zones.sortOrder), asc(schema.zones.name))
      : [];
    return {
      groups, suppliers,
      projects: projects.map((p) => ({ ...p, areas: areas.filter((a) => a.projectId === p.id).map(({ id, name }) => ({ id, name })) })),
    };
  });

  if (data.groups.length === 0) {
    return (
      <div>
        <h1 className="page-title">Add a product</h1>
        <p className="mt-2 text-sm text-ink-secondary">Your studio has no product groups yet, so there is nowhere to file a product. Ask your admin to set them up.</p>
      </div>
    );
  }
  const defaultProjectId = data.projects.some((p) => p.id === sp.project) ? sp.project! : null;

  return (
    <CaptureFlow
      groups={data.groups}
      suppliers={data.suppliers}
      projects={data.projects}
      defaultProjectId={defaultProjectId}
      canPickAreas={perms.zones.canEdit}
      currency={s.firm.defaultCurrency}
    />
  );
}
