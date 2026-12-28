import Link from "next/link";
import { and, asc, count, desc, eq, inArray, type SQL } from "drizzle-orm";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { getPermissions } from "@/lib/access";
import { everyWord, productFields, searchTerms } from "@/lib/search";
import { countUnused, listUnused } from "@/lib/unused";
import { UnusedList } from "./unused-list";
import { ChooseGrid } from "./choose-grid";
import { TileSize } from "./tile-size";
import { SupplierMenu } from "./supplier-menu";

export const metadata = { title: "Library · presents.design" };

type SP = Promise<{ group?: string; q?: string; view?: string; to?: string; supplier?: string }>;


export default async function LibraryPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.capture.canView) {
    return (
      <div>
        <h1 className="page-title">Library</h1>
        <p className="mt-2 text-sm text-ink-secondary">Your admin hasn&apos;t given you access to the product library.</p>
      </div>
    );
  }
  // The check of products unused for two months is the admin's alone (founder, 27 Dec 2026).
  const admin = s.user.role === "admin";
  const unusedView = admin && sp.view === "unused";
  const archive = sp.view === "archive";
  const day = (d: Date) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) }).format(d);
  const q = (sp.q ?? "").trim().slice(0, 100);
  const pickFor = sp.to && /^[0-9a-f-]{36}$/i.test(sp.to) ? sp.to : null;

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const c = schema.productCards;
    const groups = await tx.select().from(schema.selectionGroups).orderBy(asc(schema.selectionGroups.sortOrder), asc(schema.selectionGroups.name));
    const group = groups.find((g) => g.slug === sp.group) ?? null;
    const where: SQL[] = [eq(c.status, archive ? "archived" : "active")];
    if (group) where.push(eq(c.selectionGroupId, group.id));
    // The suppliers that have products in this tab, the one with the most first.
    const bySupplier = await tx.select({ id: schema.suppliers.id, name: schema.suppliers.name, n: count() }).from(c)
      .innerJoin(schema.suppliers, eq(schema.suppliers.id, c.supplierId))
      .where(eq(c.status, archive ? "archived" : "active")).groupBy(schema.suppliers.id, schema.suppliers.name)
      .orderBy(desc(count()), asc(schema.suppliers.name));
    const supplier = bySupplier.find((x) => x.id === sp.supplier) ?? null;
    if (supplier) where.push(eq(c.supplierId, supplier.id));
    // The same matching as the top bar's search: every word, anywhere in the card's fields.
    if (q && searchTerms(q).length) where.push(everyWord(searchTerms(q), (like) => productFields(like))!);
    const cards = await tx.select({
      card: c, supplierName: schema.suppliers.name, groupName: schema.selectionGroups.name,
    }).from(c)
      .leftJoin(schema.suppliers, eq(schema.suppliers.id, c.supplierId))
      .leftJoin(schema.selectionGroups, eq(schema.selectionGroups.id, c.selectionGroupId))
      .where(and(...where)).orderBy(desc(c.updatedAt)).limit(150);
    const byGroup = await tx.select({ groupId: c.selectionGroupId, n: count() }).from(c)
      .where(eq(c.status, archive ? "archived" : "active")).groupBy(c.selectionGroupId);
    const [{ n: active }] = await tx.select({ n: count() }).from(c).where(eq(c.status, "active"));
    const [{ n: archived }] = await tx.select({ n: count() }).from(c).where(eq(c.status, "archived"));
    const [project] = pickFor
      ? await tx.select({ id: schema.projects.id, code: schema.projects.projectCode, name: schema.projects.name })
        .from(schema.projects).where(eq(schema.projects.id, pickFor)).limit(1)
      : [];
    // OD-03: an archived card shows the areas it was in, as grey read-only labels.
    const pastAreas = archive && cards.length
      ? await tx.selectDistinct({ cardId: schema.projectLinks.productCardId, code: schema.projects.projectCode, area: schema.zones.name })
        .from(schema.projectLinkZones)
        .innerJoin(schema.projectLinks, eq(schema.projectLinks.id, schema.projectLinkZones.projectLinkId))
        .innerJoin(schema.zones, eq(schema.zones.id, schema.projectLinkZones.zoneId))
        .innerJoin(schema.projects, eq(schema.projects.id, schema.projectLinks.projectId))
        .where(inArray(schema.projectLinks.productCardId, cards.map((x) => x.card.id)))
        .orderBy(asc(schema.projects.projectCode), asc(schema.zones.name))
      : [];
    // The open projects the chosen products can be added to, the one touched last first.
    const openProjects = !archive && !pickFor && perms.capture.canCreate
      ? await tx.select({ id: schema.projects.id, name: schema.projects.name }).from(schema.projects)
        .where(inArray(schema.projects.status, ["active", "upcoming"])).orderBy(desc(schema.projects.updatedAt)).limit(40)
      : [];
    const unusedCount = admin ? await countUnused(tx) : 0;
    const unused = unusedView ? await listUnused(tx) : [];
    return { groups, group, cards, byGroup, active, archived, project, pastAreas, unusedCount, unused, openProjects, bySupplier, supplier };
  });

  const total = data.byGroup.reduce((a, g) => a + g.n, 0);
  const qs = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const merged = { group: data.group?.slug ?? null, supplier: data.supplier?.id ?? null, q: q || null, view: unusedView ? "unused" : archive ? "archive" : null, to: data.project?.id ?? null, ...patch };
    Object.entries(merged).forEach(([k, v]) => v && p.set(k, v));
    const str = p.toString();
    return `/app/library${str ? `?${str}` : ""}`;
  };
  const addHref = data.project ? `/app/library/new?project=${data.project.id}` : "/app/library/new";

  return (
    <div className="max-w-[1552px] mx-auto">
      {data.project && (
        <div className="mb-6 rounded-[16px] border border-hairline bg-subtle px-4 py-3 text-sm flex items-center gap-3">
          <span className="flex-1">Choose a product to add to <span className="font-mono text-xs text-ink-muted">{data.project.code}</span> <span className="font-medium">{data.project.name}</span>.</span>
          <Link href={`/app/projects/${data.project.id}`} className="btn-quiet">Back to the project</Link>
        </div>
      )}
      <div className="flex items-end justify-between gap-6">
        <div>
          <h1 className="page-title">Library</h1>
          <p className="mt-1 text-sm text-ink-secondary">Every product your studio has captured, ready to reuse in any project.</p>
        </div>
        {perms.capture.canCreate && !unusedView && <Link href={addHref} className="btn-primary">Add product</Link>}
      </div>

      <div className="mt-7 flex items-center gap-6 border-b border-hairline">
        {[["Library", null, data.active], ["Library Archive", "archive", data.archived],
          ...(admin && (data.unusedCount > 0 || unusedView) ? [["Not used for 2 months", "unused", data.unusedCount]] : [])].map(([label, view, n]) => {
          const on = view === (unusedView ? "unused" : archive ? "archive" : null);
          return (
            <Link key={String(label)} href={qs({ view: view as string | null, group: null, supplier: null })}
              className={`-mb-px border-b-2 px-1 pb-2.5 text-sm ${on ? "border-ink text-ink font-medium" : "border-transparent text-ink-secondary hover:text-ink"}`}>
              {label} <span className="num text-ink-muted">{n}</span>
            </Link>
          );
        })}
        {!unusedView && data.bySupplier.length > 0 && <span className="ml-auto flex"><SupplierMenu on={data.supplier?.id ?? null} total={total} all={qs({ supplier: null })}
          options={data.bySupplier.map((x) => ({ id: x.id, name: x.name, n: x.n, href: qs({ supplier: x.id }) }))} /></span>}
        {!unusedView && <form action="/app/library" className={`${data.bySupplier.length > 0 ? "" : "ml-auto "}mb-2 flex items-center gap-2`}>
          {data.supplier && <input type="hidden" name="supplier" value={data.supplier.id} />}
          {archive && <input type="hidden" name="view" value="archive" />}
          {data.group && <input type="hidden" name="group" value={data.group.slug} />}
          {data.project && <input type="hidden" name="to" value={data.project.id} />}
          <input className="input h-9 w-64" name="q" defaultValue={q} placeholder="Search name, brand, code, material" aria-label="Search the library" />
        </form>}
      </div>

      {unusedView && (
        <>
          <p className="mt-5 max-w-[760px] text-sm text-ink-secondary">
            These products have been on no project for two months or more. Keep the ones you still want and delete the rest; a kept product is not shown here again for two months. Only you, as the admin, see this.
          </p>
          <UnusedList lines={data.unused.map((u) => ({
            id: u.id, title: u.title, imageUrl: u.imageUrl, by: [...new Set([u.brand, u.supplierName].filter(Boolean))].join(" · ") || null,
            why: u.keptAt && (!u.offProjectAt || u.keptAt > u.offProjectAt) ? `Kept on ${day(u.keptAt)}, not used since`
              : u.offProjectAt ? `Last on a project ${day(u.offProjectAt)}` : `Added ${day(u.createdAt)}, never on a project`,
          }))} />
        </>
      )}
      {!unusedView && <div className="mt-5 flex flex-wrap items-center gap-2">
        <Link href={qs({ group: null })} className={`rounded-full border px-3.5 py-1.5 text-[13px] ${!data.group ? "border-ink bg-ink text-ink-inverse" : "border-hairline bg-surface text-ink-secondary hover:text-ink"}`}>
          All <span className="num opacity-70">{total}</span>
        </Link>
        {data.groups.map((g) => {
          const n = data.byGroup.find((b) => b.groupId === g.id)?.n ?? 0;
          const on = data.group?.id === g.id;
          // A type with no products here is not shown (founder, 27 Dec 2026: "Do not display here the unavailable pills").
          if (n === 0 && !on) return null;
          return (
            <Link key={g.id} href={qs({ group: g.slug })}
              className={`rounded-full border px-3.5 py-1.5 text-[13px] ${on ? "border-ink bg-ink text-ink-inverse" : "border-hairline bg-surface text-ink-secondary hover:text-ink"} ${n === 0 && !on ? "opacity-60" : ""}`}>
              {g.name} <span className="num opacity-70">{n}</span>
            </Link>
          );
        })}
        <TileSize />
      </div>}

      {unusedView ? null : data.cards.length === 0 ? (
        <div className="mt-10 rounded-[24px] border border-dashed border-strong bg-surface/60 px-8 py-16 text-center">
          <p className="font-display text-[26px]">{q || data.group || data.supplier ? "Nothing matches" : archive ? "The Library Archive is empty" : "Your library is empty"}</p>
          <p className="mt-2 text-sm text-ink-secondary max-w-[440px] mx-auto">
            {q || data.group || data.supplier ? "Try another word, type or supplier."
              : archive ? "Products you archive stay here, searchable and ready to reuse in future projects."
                : "Every photo or link you drop into a project is kept here, ready for the next project."}
          </p>
          {!q && !data.group && !data.supplier && !archive && perms.capture.canCreate && <Link href={addHref} className="btn-quiet mt-6">Add a product by hand</Link>}
        </div>
      ) : (
        <ChooseGrid archive={archive} projects={data.openProjects} canArchive={!data.project && perms.capture.canDelete} canDelete={!data.project && admin}
          cards={data.cards.map(({ card, supplierName, groupName }) => ({
            href: data.project ? `/app/library/${card.id}?to=${data.project.id}` : `/app/library/${card.id}`,
            p: {
              id: card.id, title: card.title, brand: card.brand, imageUrl: card.primaryImageBlobUrl,
              supplierName, groupName, currency: card.currency, clientPrice: card.clientPrice, publicPrice: card.publicPrice,
              needsCheck: Object.values(card.aiNeedsCheckFields ?? {}).some(Boolean), archived: card.status === "archived",
              areaLabels: data.pastAreas.filter((a) => a.cardId === card.id).map((a) => `${a.code} · ${a.area}`),
            },
          }))} />
      )}
    </div>
  );
}
