import { productHref } from "@/lib/links";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { LocalTime } from "@/components/local-time";
import { ProjectHeader } from "@/components/project-header";
import { Submit } from "@/components/submit";
import { getPermissions } from "@/lib/access";
import { formatMoney } from "@/lib/money";
import { ARCHIVED_LINK, ARCHIVE_ERRORS } from "@/lib/project-archive";
import { requireSession } from "@/lib/session";
import { archiveProduct, putBack } from "./actions";

export const metadata = { title: "Project archive · presents.design" };

const OK: Record<string, string> = {
  putback: "Back on the board.",
  archived: "Moved to the Library Archive, in the Library.",
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const quoted = (v: string) => `\u201c${v}\u201d`;

/** Spec 6.7 Project Archive: the products the client declined and the ones replaced on the BOQ, with their story. */
export default async function ProjectArchivePage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { id } = await params;
  const q = await searchParams;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [p] = await tx.select({ id: schema.projects.id, name: schema.projects.name, code: schema.projects.projectCode, status: schema.projects.status, clientName: schema.projects.clientName })
      .from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
    if (!p) return null;
    const none = { p, links: [], areas: [], declines: [], notes: [], replacements: [], swaps: [], aside: [], onBoq: [] };
    if (!perms.capture.canView) return none;

    const L = schema.projectLinks, C = schema.productCards;
    const links = await tx.select({
      id: L.id, cardId: L.productCardId, title: L.snapshotTitle, brand: L.snapshotBrand, image: L.snapshotImageBlobUrl,
      quantity: L.quantity, currency: L.currency, clientPrice: L.snapshotClientPrice, status: L.linkStatus,
      replacedBy: L.substitutedByLinkId, changedAt: L.updatedAt, cardStatus: C.status, supplier: schema.suppliers.name,
    }).from(L).innerJoin(C, eq(C.id, L.productCardId)).leftJoin(schema.suppliers, eq(schema.suppliers.id, L.snapshotSupplierId))
      .where(and(eq(L.projectId, id), inArray(L.linkStatus, [...ARCHIVED_LINK]))).orderBy(desc(L.updatedAt), asc(L.id));
    if (!links.length) return none;
    const ids = links.map((l) => l.id);

    const Z = schema.projectLinkZones;
    const areas = await tx.select({ linkId: Z.projectLinkId, name: schema.zones.name }).from(Z)
      .innerJoin(schema.zones, eq(schema.zones.id, Z.zoneId)).where(inArray(Z.projectLinkId, ids)).orderBy(asc(schema.zones.sortOrder), asc(schema.zones.name));

    // Where and when the client declined it, newest first, with what they wrote about it there.
    const PI = schema.presentationItems;
    const declines = await tx.select({ itemId: PI.id, linkId: PI.projectLinkId, at: PI.decidedAt, presentation: schema.presentations.title })
      .from(PI).innerJoin(schema.presentations, eq(schema.presentations.id, PI.presentationId))
      .where(and(inArray(PI.projectLinkId, ids), eq(PI.clientDecision, "rejected"))).orderBy(desc(PI.decidedAt));
    const CC = schema.cardClientComments;
    const notes = declines.length
      ? await tx.select({ itemId: CC.presentationItemId, author: CC.clientAuthorLabel, body: CC.body, at: CC.createdAt }).from(CC)
        .where(inArray(CC.presentationItemId, declines.map((d) => d.itemId))).orderBy(asc(CC.createdAt))
      : [];

    // What replaced it on the BOQ, and when.
    const replacedIds = links.flatMap((l) => (l.replacedBy ? [l.replacedBy] : []));
    const replacements = replacedIds.length
      ? await tx.select({ id: L.id, title: L.snapshotTitle, cardId: L.productCardId }).from(L).where(inArray(L.id, replacedIds))
      : [];
    const A = schema.cardActivityLogs;
    const swaps = await tx.select({ cardId: A.productCardId, at: A.createdAt, by: A.actorLabel, metadata: A.metadata }).from(A)
      .where(and(eq(A.projectId, id), eq(A.eventType, "substituted"), inArray(A.productCardId, links.map((l) => l.cardId))))
      .orderBy(desc(A.createdAt));
    const aside = links.some((l) => l.status === "set_aside")
      ? await tx.select({ cardId: A.productCardId, at: A.createdAt, by: A.actorLabel }).from(A)
        .where(and(eq(A.projectId, id), eq(A.eventType, "updated"), sql`${A.metadata} ->> 'setAside' = 'true'`, inArray(A.productCardId, links.map((l) => l.cardId))))
        .orderBy(desc(A.createdAt))
      : [];

    const BL = schema.boqLines;
    const onBoq = await tx.select({ linkId: BL.projectLinkId, version: schema.boqs.versionNumber, status: schema.boqs.status }).from(BL)
      .innerJoin(schema.boqs, eq(schema.boqs.id, BL.boqId)).where(and(inArray(BL.projectLinkId, ids), inArray(schema.boqs.status, ["draft", "final"])));
    return { p, links, areas, declines, notes, replacements, swaps, aside, onBoq };
  });
  if (!data) notFound();
  const { p, links } = data;

  const editable = p.status !== "completed";
  const canPutBack = editable && perms.capture.canCreate;
  const canArchive = perms.capture.canDelete;
  const ok = q.ok ? OK[q.ok] : undefined;
  const error = q.error ? ARCHIVE_ERRORS[q.error as keyof typeof ARCHIVE_ERRORS] ?? "Something went wrong." : undefined;

  const rows = links.map((l) => {
    const decline = data.declines.find((d) => d.linkId === l.id);
    const swap = data.swaps.find((x) => x.cardId === l.cardId);
    return {
      ...l,
      areas: data.areas.filter((a) => a.linkId === l.id).map((a) => a.name),
      decline,
      notes: decline ? data.notes.filter((n) => n.itemId === decline.itemId) : [],
      replacement: data.replacements.find((r) => r.id === l.replacedBy),
      swap,
      aside: data.aside.find((x) => x.cardId === l.cardId),
      boq: data.onBoq.find((b) => b.linkId === l.id),
    };
  });
  const declined = rows.filter((r) => r.status === "rejected");
  const replaced = rows.filter((r) => r.status === "substituted");
  const setAsideRows = rows.filter((r) => r.status === "set_aside");

  type Row = (typeof rows)[number];
  const Item = ({ r }: { r: Row }) => {
    const inOfficeArchive = r.cardStatus === "archived";
    const boqVersion = typeof r.swap?.metadata?.boq === "number" ? r.swap.metadata.boq : null;
    return (
      <li id={`item-${r.id}`} className="px-5 py-4 flex gap-4 scroll-mt-24" data-archive-item={r.id} data-archive-kind={r.status}>
        <span className="relative shrink-0 w-16 h-16 rounded-[12px] bg-matte overflow-hidden">
          {r.image && <Image src={r.image} alt="" fill sizes="64px" className="object-contain p-1.5 mix-blend-multiply" />}
        </span>
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <Link href={productHref(r.cardId, p.id, "archive")} className="font-display text-[19px] leading-tight hover:underline underline-offset-4">{r.title}</Link>
            {inOfficeArchive && <span className="pill" data-in-office-archive>In the Library Archive</span>}
            {r.boq && <span className="pill pill-yellow" data-on-boq>Still on the {r.boq.status === "final" ? "final" : "draft"} BOQ</span>}
          </div>
          <p className="mt-1 text-[13px] text-ink-secondary">
            {[r.brand, r.supplier].filter(Boolean).join(" · ") || <span className="text-ink-muted">Brand and supplier not set</span>}
            <span className="num"> · Quantity {Number(r.quantity)}</span>
            {r.clientPrice && <span className="num"> · {formatMoney(r.clientPrice, r.currency)} each</span>}
          </p>
          {r.areas.length > 0 && (
            <p className="mt-2 flex flex-wrap gap-1.5" aria-label="Areas it was in" data-archive-areas>
              {r.areas.map((a) => <span key={a} className="area-label">{a}</span>)}
            </p>
          )}
          {r.status === "set_aside" ? (
            <p className="mt-2 text-sm" data-archive-story>
              Set aside{r.aside ? <> by {r.aside.by} on <LocalTime iso={r.aside.at.toISOString()} withTime={false} /></> : " by the studio"} while narrowing down.
            </p>
          ) : r.status === "rejected" ? (
            <p className="mt-2 text-sm" data-archive-story>
              {r.decline ? (
                <>The client declined it{r.decline.at && <> on <LocalTime iso={r.decline.at.toISOString()} withTime={false} /></>} in the client link {quoted(r.decline.presentation)}.</>
              ) : "The client declined it."}
            </p>
          ) : (
            <p className="mt-2 text-sm" data-archive-story>
              Replaced by {r.replacement ? <Link href={`/app/library/${r.replacement.cardId}`} className="underline underline-offset-4">{r.replacement.title}</Link> : "another product"} on the final list
              {boqVersion ? <span className="num">, version {boqVersion}</span> : null}
              {r.swap && <>, by {r.swap.by} on <LocalTime iso={r.swap.at.toISOString()} withTime={false} /></>}.
            </p>
          )}
          {r.notes.map((n, i) => (
            <blockquote key={i} className="mt-2 border-l-2 border-hairline pl-3 text-sm text-ink-secondary" data-client-note>
              {quoted(n.body)} <span className="text-xs text-ink-muted">{n.author}</span>
            </blockquote>
          ))}
          {(canPutBack || canArchive) && (
            <div className="mt-3 flex flex-wrap gap-2">
              {canPutBack && !inOfficeArchive && (
                <form action={putBack.bind(null, p.id, r.id)}><Submit busy="Putting back…">Put back on the board</Submit></form>
              )}
              {canArchive && !inOfficeArchive && (
                <form action={archiveProduct.bind(null, p.id, r.id)}><Submit busy="Moving…">Move to the Library Archive</Submit></form>
              )}
              {inOfficeArchive && (
                <Link href={`/app/library/${r.cardId}`} className="btn-quiet">Open in the Library Archive</Link>
              )}
            </div>
          )}
        </div>
      </li>
    );
  };

  const Section = ({ title, intro, items, kind }: { title: string; intro: string; items: Row[]; kind: string }) => (
    <section className="rounded-[24px] bg-surface border border-hairline shadow-card" data-archive-section={kind}>
      <div className="p-5 border-b border-hairline flex items-baseline justify-between gap-3">
        <div>
          <h2 className="section-title">{title}</h2>
          <p className="text-xs text-ink-muted mt-0.5">{intro}</p>
        </div>
        <span className="text-xs text-ink-muted num">{items.length}</span>
      </div>
      <ul className="divide-y divide-[var(--border-hairline)]">{items.map((r) => <Item key={r.id} r={r} />)}</ul>
    </section>
  );

  return (
    <div className="max-w-[1040px] mx-auto space-y-6">
      <ProjectHeader p={p} current="archive" />

      {ok && <p className="notice notice-ok" role="status" data-flash="ok">{ok}</p>}
      {error && <p className="notice" role="alert" data-flash="error">{error}</p>}

      {!perms.capture.canView ? (
        <p className="text-sm text-ink-secondary" data-no-access>Your admin hasn&apos;t given you access to products.</p>
      ) : (
        <>
          <p className="text-sm text-ink-secondary" data-archive-intro>
            {rows.length
              ? `${plural(rows.length, "product", "products")} out of play: off the board, the client links and the quote requests, and kept here with their history.${editable ? " Put one back whenever minds change." : " This project is completed, so they stay as they are."}`
              : "Nothing here yet. When you set a product aside on the board, the client declines one in a client link, or one is replaced on the final list, it moves here with its history. Nothing is ever deleted."}
          </p>
          {setAsideRows.length > 0 && (
            <Section kind="set-aside" title="Set aside by the studio" items={setAsideRows}
              intro="Taken off the board while narrowing down. Put one back whenever you change your mind." />
          )}
          {declined.length > 0 && (
            <Section kind="declined" title="Declined by the client" items={declined}
              intro="Declined in a client link. Move the ones worth keeping to the Library Archive, so the studio can use them in future projects." />
          )}
          {replaced.length > 0 && (
            <Section kind="replaced" title="Replaced on the final list" items={replaced} intro="Swapped for another product on the final list." />
          )}
        </>
      )}
    </div>
  );
}
