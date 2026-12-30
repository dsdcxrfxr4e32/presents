import { EscapeBack } from "@/components/escape-back";
import { IconBack, IconNext, IconPencil } from "@/components/icons";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { getPermissions } from "@/lib/access";
import { logView } from "@/lib/cards";
import { checksFromColumns, FIELD_LABEL, type CheckField } from "@/lib/capture/fields";
import { FORMULA_LABEL, formatMoney } from "@/lib/money";
import { STATUS_LABEL, STATUS_PILL } from "@/lib/projects";
import { formatDay } from "@/lib/tracking";
import { FROM_TABS, type FromTab } from "@/lib/links";
import { FINISH, QUOTE_STATUS } from "@/lib/quote-labels";
import { Notice } from "@/components/auth-card";
import { LocalTime } from "@/components/local-time";
import { acknowledgeChecks, archiveCard, restoreCard, unlinkFromProject } from "../actions";
import { AddToProject } from "./add-to-project";
import { findAlternatives } from "@/app/app/projects/[id]/alternatives/actions";
import { FIND_ALTERNATIVES } from "@/lib/features";
import { FactLine } from "./fact-line";
import { NameLine } from "./name-line";
import { PriceTrail } from "./price-trail";
import { priceHistory } from "@/lib/price-history";
import type { EditField } from "../field-actions";
import { Submit } from "@/components/submit";

export const metadata = { title: "Product · presents.design" };

const OK: Record<string, string> = {
  created: "Saved to the library.", updated: "Changes saved.", checked: "Checks cleared.", archived: "Moved to the Library Archive.",
  restored: "Back in the library.", linked: "Added to the project.", unlinked: "Removed from the project.",
};
const ERR: Record<string, string> = {
  permission: "You don't have permission for that. Ask your studio admin.",
  missing: "That no longer exists.",
  project: "Choose a project first.",
  quantity: "Quantity must be a positive number.",
  project_missing: "That project no longer exists.",
  archived_project: "That project is completed, so it's read-only.",
  card_archived: "Archived products can't be added to projects. Restore it first.",
  in_use: "That project item has already been presented, quoted or ordered, so it stays in the project.",
};
/** A product out of play in a project, as its Archive tab lists it (spec 6.7). */
const LINK_NOTE: Partial<Record<string, string>> = { rejected: "declined by the client", substituted: "replaced by another product" };

const CHANGE_LABEL: Record<string, string> = {
  title: "name", brand: "brand", skuCode: "product code", description: "description", dimensionsText: "dimensions",
  materialsText: "materials", finishSpecText: "finish", selectionGroupId: "group", styleTags: "style words", currency: "currency",
  publicPrice: "retail price", tradePrice: "supplier price", pricingFormulaType: "client price", pricingFormulaValue: "client price",
  clientPrice: "client price", designerComments: "notes", supplierId: "supplier", sourceUrl: "source link",
  primaryImageBlobUrl: "photos", galleryImageBlobUrls: "photos", aiNeedsCheckFields: "checks",
};

type SP = Promise<{ ok?: string; error?: string; photos?: string; to?: string; from?: string; at?: string }>;

// Find Alternatives can be started from a product's page and searches after the response; it needs the longer limit.
export const maxDuration = 300;

export default async function CardPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.capture.canView) {
    return <p className="text-sm text-ink-secondary">Your admin hasn&apos;t given you access to the product library.</p>;
  }

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [row] = await tx.select({ card: schema.productCards, group: schema.selectionGroups.name, supplier: schema.suppliers })
      .from(schema.productCards)
      .leftJoin(schema.selectionGroups, eq(schema.selectionGroups.id, schema.productCards.selectionGroupId))
      .leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.productCards.supplierId))
      .where(eq(schema.productCards.id, id)).limit(1);
    if (!row) return null;
    // An accepted AI alternative points back to the product it was found for (spec 3.4.5).
    const [alternativeOf] = row.card.alternativeOfCardId
      ? await tx.select({ id: schema.productCards.id, title: schema.productCards.title }).from(schema.productCards)
        .where(eq(schema.productCards.id, row.card.alternativeOfCardId)).limit(1)
      : [];
    const links = await tx.select({
      id: schema.projectLinks.id, quantity: schema.projectLinks.quantity, status: schema.projectLinks.linkStatus, notes: schema.projectLinks.notes,
      projectId: schema.projects.id, code: schema.projects.projectCode, name: schema.projects.name, projectStatus: schema.projects.status,
    }).from(schema.projectLinks).innerJoin(schema.projects, eq(schema.projects.id, schema.projectLinks.projectId))
      .where(eq(schema.projectLinks.productCardId, id)).orderBy(desc(schema.projectLinks.linkedAt));
    const linkAreas = links.length
      ? await tx.select({ linkId: schema.projectLinkZones.projectLinkId, name: schema.zones.name }).from(schema.projectLinkZones)
        .innerJoin(schema.zones, eq(schema.zones.id, schema.projectLinkZones.zoneId))
        .where(inArray(schema.projectLinkZones.projectLinkId, links.map((l) => l.id))).orderBy(asc(schema.zones.sortOrder))
      : [];
    const projects = await tx.select({ id: schema.projects.id, code: schema.projects.projectCode, name: schema.projects.name })
      .from(schema.projects).where(ne(schema.projects.status, "completed")).orderBy(desc(schema.projects.updatedAt));
    const areas = projects.length
      ? await tx.select({ id: schema.zones.id, name: schema.zones.name, projectId: schema.zones.projectId }).from(schema.zones)
        .where(inArray(schema.zones.projectId, projects.map((p) => p.id))).orderBy(asc(schema.zones.sortOrder), asc(schema.zones.name))
      : [];
    const activity = await tx.select({ log: schema.cardActivityLogs, code: schema.projects.projectCode })
      .from(schema.cardActivityLogs).leftJoin(schema.projects, eq(schema.projects.id, schema.cardActivityLogs.projectId))
      .where(eq(schema.cardActivityLogs.productCardId, id)).orderBy(desc(schema.cardActivityLogs.createdAt), desc(schema.cardActivityLogs.id)).limit(400);
    // Client notes show on the card everywhere in the workspace (spec 4.7), with the presentation they came from.
    const c = schema.cardClientComments;
    const clientNotes = await tx.select({
      id: c.id, author: c.clientAuthorLabel, body: c.body, createdAt: c.createdAt, projectId: c.projectId, code: schema.projects.projectCode,
      presentationId: schema.presentations.id, presentation: schema.presentations.title,
    }).from(c).innerJoin(schema.projects, eq(schema.projects.id, c.projectId))
      .leftJoin(schema.presentations, eq(schema.presentations.id, c.presentationId))
      .where(eq(c.productCardId, id)).orderBy(desc(c.createdAt), desc(c.id)).limit(100);
    // Every quote for this product across projects and suppliers, side by side (spec 4.6 step 5).
    const ql = schema.quoteLines, qq = schema.quotes;
    const quoteLines = perms.quotes.canView || perms.rfq.canView ? await tx.select({
      id: ql.id, quoteId: qq.id, projectId: qq.projectId, code: schema.projects.projectCode, supplier: schema.suppliers.name, date: qq.quoteDate,
      status: qq.status, sent: qq.updatedAt, accepted: ql.acceptedAt, turnedDown: ql.rejectedAt, price: ql.unitTradePrice, currency: ql.currency, lead: ql.leadTimeText, finish: ql.finishStatus, winning: ql.isWinningLine,
    }).from(ql).innerJoin(qq, eq(qq.id, ql.quoteId)).innerJoin(schema.projects, eq(schema.projects.id, qq.projectId))
      .innerJoin(schema.suppliers, eq(schema.suppliers.id, qq.supplierId))
      .where(eq(ql.productCardId, id)).orderBy(desc(qq.quoteDate), desc(qq.updatedAt)).limit(120) : [];
    const suppliers = await tx.select({ id: schema.suppliers.id, name: schema.suppliers.name }).from(schema.suppliers).orderBy(schema.suppliers.name);
    const prices = await priceHistory(tx, id, row.card.currency);
    return {
      suppliers, prices,
      ...row, alternativeOf: alternativeOf ?? null, links, linkAreas, activity, clientNotes, quoteLines,
      projects: projects.map((p) => ({ ...p, areas: areas.filter((a) => a.projectId === p.id).map(({ id: aid, name }) => ({ id: aid, name })) })),
    };
  });
  if (!data) notFound();
  await logView(s, id);

  const { card, supplier } = data;
  const photos = [card.primaryImageBlobUrl, ...card.galleryImageBlobUrls].filter((u): u is string => !!u);
  const checks = Object.entries(checksFromColumns(card.aiNeedsCheckFields)).filter(([, v]) => v).map(([k]) => FIELD_LABEL[k as CheckField].toLowerCase());
  const archived = card.status === "archived";
  // A pencil on every line of the facts (founder, 27 Dec 2026), for whoever may edit a product that is in the library.
  const editIn = perms.capture.canEdit && !archived ? { cardId: card.id, from: sp.from ?? null } : null;
  const pickFor = data.projects.find((p) => p.id === sp.to) ?? null;
  // Opened from a project: lead back to the tab it was opened from.
  const cameFrom = data.links.find((l) => l.projectId === sp.from) ?? null;
  const fromTab: FromTab = sp.at && sp.at in FROM_TABS ? (sp.at as FromTab) : "overview";
  const ok = sp.ok ? OK[sp.ok] : undefined;
  const okWithPhotos = ok && sp.photos === "failed" ? `${ok} Some photos couldn't be copied from the shop; add them again from your computer.` : ok;
  const activity = data.activity.flatMap(({ log, code }) => { const m = kept(log.eventType, log.metadata); return m ? [{ log, code, m }] : []; }).slice(0, 60);
  const money = (v: string | null) => (v ? formatMoney(v, card.currency) : null);
  // The price before the one it has now, and the list behind "Price history".
  const before = data.prices.find((p) => p.currency === card.currency && card.tradePrice != null && Number(p.price) !== Number(card.tradePrice));
  const priceTrail = data.prices.length > 0 ? (
    <PriceTrail was={before ? `Was ${formatMoney(before.price, before.currency)} on ${formatDay(before.at)}` : null}
      rows={data.prices.map((p) => ({ day: formatDay(p.at), what: p.what, price: formatMoney(p.price, p.currency) }))} />
  ) : null;
  const source = (() => { try { return card.sourceUrl ? new URL(card.sourceUrl).hostname.replace(/^www\./, "") : null; } catch { return null; } })();

  return (
    <div className="max-w-[620px] mx-auto space-y-6" data-product-column>
      <div className="flex items-center gap-3">
        {cameFrom && <EscapeBack href={`/app/projects/${cameFrom.projectId}${FROM_TABS[fromTab]}`} />}
        {cameFrom && <Link href={`/app/projects/${cameFrom.projectId}${FROM_TABS[fromTab]}`} className="text-xs text-ink-muted hover:text-ink" data-back-to-project><IconBack /> {cameFrom.code} {cameFrom.name}</Link>}
        <Link href={archived ? "/app/library?view=archive" : "/app/library"} className="text-xs text-ink-muted hover:text-ink">{!cameFrom && <><IconBack /> </>}{archived ? "Library Archive" : "Library"}</Link>
        {pickFor && <Link href={`/app/projects/${pickFor.id}`} className="text-xs text-ink-muted hover:text-ink"><IconBack /> {pickFor.code} {pickFor.name}</Link>}
      </div>
      <Notice error={sp.error ? ERR[sp.error] ?? "Something went wrong." : undefined} ok={okWithPhotos} />

      <div className="space-y-7">
        <section className="group/photos relative space-y-3" data-product-photos>
          {/* One box only: the photo itself, in its own shape (founder, 27 Dec 2026: "three box in a box. It doesn't make sense."). */}
          {photos[0] ? (
            <Image src={photos[0]} alt={card.title} width={0} height={0} priority sizes="(max-width: 1024px) 100vw, 640px" className="block h-auto max-h-[760px] w-full rounded-[20px] border border-hairline bg-white object-contain shadow-card" data-product-cover />
          ) : (
            <div className="grid aspect-[4/3] place-items-center rounded-[20px] border border-hairline bg-surface font-display italic text-[19px] text-ink-muted shadow-card">No photo yet</div>
          )}
          {perms.capture.canEdit && !archived && (
            <Link replace href={`/app/library/${card.id}/edit${cameFrom ? `?from=${cameFrom.projectId}${fromTab !== "overview" ? `&at=${fromTab}` : ""}` : ""}`} aria-label="Edit the photos" title="Edit the photos"
              className="absolute right-3 top-3 !mt-0 grid h-9 w-9 place-items-center rounded-full border border-hairline bg-surface text-ink-secondary opacity-0 shadow-card transition-opacity hover:text-ink focus-visible:opacity-100 group-hover/photos:opacity-100" data-photos-edit>
              <IconPencil size={16} />
            </Link>
          )}
          {photos.length > 1 && (
            <ul className="grid grid-cols-4 sm:grid-cols-6 gap-2">
              {photos.slice(1).map((u) => (
                <li key={u} className="relative aspect-square rounded-[12px] bg-white overflow-hidden border border-hairline">
                  <Image src={u} alt="" fill sizes="120px" className="object-cover" />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="min-w-0">
          <p className="eyebrow">{data.group ?? "Product"}</p>
          {perms.capture.canEdit && !archived ? <NameLine cardId={card.id} name={card.title} from={cameFrom?.projectId ?? null} /> : <h1 className="page-title font-name mt-2">{card.title}</h1>}
          <p className="mt-1.5 text-[15px] text-ink-secondary">{card.brand ? <>by {card.brand}</> : <span className="text-ink-muted">Brand not set</span>}</p>
          {card.isAiAlternative && (FIND_ALTERNATIVES || data.alternativeOf) && (
            <p className="mt-2 text-[13px] text-ink-secondary" data-alternative-of>
              {/* While the feature is out of the app, the line says only what the product is. */}
              {FIND_ALTERNATIVES ? <>Found by Find Alternatives{data.alternativeOf ? " as an alternative to " : null}</> : "An alternative to "}
              {data.alternativeOf && <Link href={`/app/library/${data.alternativeOf.id}`} className="underline underline-offset-4 hover:text-ink">{data.alternativeOf.title}</Link>}.
            </p>
          )}
          {perms.capture.canEdit && !archived && (
            <div className="mt-3" data-edit-product-top>
              <Link replace href={`/app/library/${card.id}/edit${cameFrom ? `?from=${cameFrom.projectId}${fromTab !== "overview" ? `&at=${fromTab}` : ""}` : ""}`} className="btn-quiet">Edit product</Link>
              {/* Found in a photo, no shop page yet (founder, 30 Dec 2026): one click looks the photo up with Google Lens in a new tab. */}
              {!card.sourceUrl && /^https:\/\//.test(card.primaryImageBlobUrl ?? "") && (
                <a href={`https://lens.google.com/uploadbyurl?url=${encodeURIComponent(card.primaryImageBlobUrl ?? "")}`} target="_blank" rel="noopener noreferrer"
                  className="btn-quiet ml-2" data-find-online title="Looks this photo up with Google Lens, in a new tab">Find it on the internet</a>
              )}
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {archived && <span className="pill">Archived</span>}
            {checks.length > 0 && <span className="pill pill-yellow">Check</span>}
            {card.styleTags.map((t) => <span key={t} className="pill pill-neutral">{t}</span>)}
          </div>

          {checks.length > 0 && (
            <div className="mt-5 rounded-[16px] border border-hairline bg-subtle px-4 py-3 text-sm">
              <p>The reader wasn&apos;t sure about the {checks.join(", ")}. Edit them, or confirm they&apos;re right.</p>
              {perms.capture.canEdit && (
                <div className="mt-3 flex gap-2">
                  <Link replace href={`/app/library/${card.id}/edit${cameFrom ? `?from=${cameFrom.projectId}${fromTab !== "overview" ? `&at=${fromTab}` : ""}` : ""}`} className="btn-quiet">Edit</Link>
                  <form action={acknowledgeChecks}><input type="hidden" name="cardId" value={card.id} /><button className="btn-quiet">They&apos;re right</button></form>
                </div>
              )}
            </div>
          )}

          <dl className="mt-6 rounded-[24px] bg-surface border border-hairline shadow-card divide-y divide-[var(--border-hairline)] text-sm">
            <Fact label="Supplier" value={supplier ? supplier.name : null}
              link={supplier?.websiteUrl ?? undefined} edit={editIn && { ...editIn, field: "supplierId", raw: card.supplierId ?? "", options: data.suppliers }} />
            <Fact label="Brand" value={card.brand} edit={editIn && { ...editIn, field: "brand", raw: card.brand ?? "" }} />
            <Fact label="Retail price" value={money(card.publicPrice)} edit={editIn && { ...editIn, field: "publicPrice", raw: card.publicPrice ?? "" }} />
            <Fact label="Supplier price" value={money(card.tradePrice)} under={priceTrail} edit={editIn && { ...editIn, field: "tradePrice", raw: card.tradePrice ?? "" }} />
            <Fact label="Client price" value={money(card.clientPrice)} strong note={card.isCustomPrice ? "Typed by hand" : FORMULA_LABEL[card.pricingFormulaType] + (card.pricingFormulaValue ? ` (${Number(card.pricingFormulaValue)}${card.pricingFormulaType === "trade_plus_fixed" ? "" : "%"})` : "")}
              edit={editIn && { ...editIn, field: "clientPrice", raw: card.clientPrice ?? "" }} />
            <Fact label="Product code" value={card.skuCode} mono edit={editIn && { ...editIn, field: "skuCode", raw: card.skuCode ?? "" }} />
            <Fact label="Dimensions" value={card.dimensionsText} edit={editIn && { ...editIn, field: "dimensionsText", raw: card.dimensionsText ?? "" }} />
            <Fact label="Materials" value={card.materialsText} edit={editIn && { ...editIn, field: "materialsText", raw: card.materialsText ?? "" }} />
            <Fact label="Finish or colour" value={card.finishSpecText} edit={editIn && { ...editIn, field: "finishSpecText", raw: card.finishSpecText ?? "" }} />
            <Fact label="Product page" value={source} link={card.sourceUrl ?? undefined} edit={editIn && { ...editIn, field: "sourceUrl", raw: card.sourceUrl ?? "" }} />
          </dl>

          {card.description && <p className="mt-5 text-[15px] leading-relaxed text-ink-secondary whitespace-pre-line">{card.description}</p>}
          {card.designerComments && (
            <div className="mt-5 rounded-[16px] border border-hairline bg-subtle px-4 py-3">
              <p className="eyebrow">Notes for the team</p>
              <p className="mt-1.5 text-sm whitespace-pre-line">{card.designerComments}</p>
            </div>
          )}

          {/* Opened from a project: the note the studio wrote on it for that project only (founder, 24 Dec 2026). */}
          {cameFrom?.notes && (
            <div className="mt-3 rounded-[16px] border border-hairline bg-subtle px-4 py-3" data-project-note>
              <p className="eyebrow">Note for {cameFrom.code} {cameFrom.name}</p>
              <p className="mt-1.5 text-sm whitespace-pre-line">{cameFrom.notes}</p>
            </div>
          )}

          <div className="mt-6 flex flex-wrap gap-2">
            {perms.capture.canDelete && (
              archived ? (
                <form action={restoreCard}><input type="hidden" name="cardId" value={card.id} /><button className="btn-quiet">Restore to the library</button></form>
              ) : (
                <form action={archiveCard}><input type="hidden" name="cardId" value={card.id} /><button className="btn-quiet">Move to the Library Archive</button></form>
              )
            )}
          </div>
        </section>
      </div>

      {data.quoteLines.length > 0 && (
        <section className="rounded-[24px] bg-surface border border-hairline shadow-card overflow-hidden" data-card-quotes>
          <div className="p-5 border-b border-hairline flex items-baseline justify-between">
            <div>
              <h2 className="section-title">Quotations</h2>
              <p className="text-xs text-ink-muted mt-0.5">Every quotation received for this product, newest first, with what became of it. In use marks the price a project works with.</p>
            </div>
            <span className="text-xs text-ink-muted num">{data.quoteLines.length}</span>
          </div>
          <table className="w-full text-sm">
            <tbody>
              {data.quoteLines.map((q) => (
                <tr key={q.id} className="border-t border-hairline first:border-t-0 align-top">
                  <td className="pl-5 pr-3 py-2.5">
                    <Link href={`/app/projects/${q.projectId}/quotes/${q.quoteId}`} className="hover:underline underline-offset-4">{q.supplier}</Link>
                    <span className="block text-xs text-ink-muted whitespace-nowrap"><span className="font-mono">{q.code}</span> · <LocalTime iso={`${q.date}T12:00:00Z`} withTime={false} /></span>
                  </td>
                  <td className="px-3 py-2.5 text-right num whitespace-nowrap">
                    {formatMoney(q.price, q.currency)}
                    <span className="block text-xs text-ink-muted font-normal">{[q.lead, FINISH[q.finish].label].filter(Boolean).join(" · ")}</span>
                  </td>
                  <td className="pl-3 pr-5 py-2.5 text-right whitespace-nowrap">{(() => {
                    const o = q.winning ? { label: "In use", pill: "pill pill-approved" }
                      : q.status === "superseded" ? { label: "Replaced", pill: "pill pill-neutral before:hidden" }
                      : q.turnedDown || q.status === "rejected" ? { label: "Rejected", pill: "pill pill-rejected" }
                      : q.accepted || q.status === "confirmed" ? { label: "Accepted", pill: "pill pill-approved" }
                      : { label: "To review", pill: "pill pill-waiting" };
                    return <span className={`${o.pill} whitespace-nowrap`} data-quote-outcome>{o.label}</span>;
                  })()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {data.clientNotes.length > 0 && (
        <section className="rounded-[24px] bg-surface border border-hairline shadow-card" data-client-notes>
          <div className="p-5 border-b border-hairline flex items-baseline justify-between">
            <div>
              <h2 className="section-title">Client notes</h2>
              <p className="text-xs text-ink-muted mt-0.5">What clients wrote about this piece on their presentations, newest first.</p>
            </div>
            <span className="text-xs text-ink-muted num">{data.clientNotes.length}</span>
          </div>
          <ul className="divide-y divide-[var(--border-hairline)]">
            {data.clientNotes.map((n) => (
              <li key={n.id} className="px-5 py-3.5">
                <p className="text-xs text-ink-muted">
                  <span className="text-ink-secondary">{n.author}</span>
                  {" · "}
                  {n.presentationId
                    ? <Link href={`/app/projects/${n.projectId}/presentations/${n.presentationId}`} className="hover:text-ink underline-offset-4 hover:underline"><span className="font-mono">{n.code}</span> {n.presentation}</Link>
                    : <span className="font-mono">{n.code}</span>}
                  {" · "}
                  <LocalTime iso={n.createdAt.toISOString()} />
                </p>
                <p className="mt-1 text-sm whitespace-pre-line leading-relaxed">{n.body}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="space-y-6">
        <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
          <div className="p-5 border-b border-hairline flex items-baseline justify-between">
            <h2 className="section-title">In projects</h2>
            <span className="text-xs text-ink-muted num">{data.links.length}</span>
          </div>
          {data.links.length === 0 ? (
            <p className="p-5 text-sm text-ink-secondary">Not in any project yet.</p>
          ) : (
            <ul className="divide-y divide-[var(--border-hairline)]">
              {data.links.map((l) => {
                const areas = data.linkAreas.filter((a) => a.linkId === l.id).map((a) => a.name);
                const removable = perms.capture.canDelete && l.projectStatus !== "completed" && (l.status === "dump" || l.status === "active");
                return (
                  <li key={l.id} className="px-5 py-3 flex items-center gap-3">
                    <Link href={`/app/projects/${l.projectId}${LINK_NOTE[l.status] ? "/archive" : "/board"}`} className="flex-1 min-w-0 hover:underline underline-offset-4">
                      <p className="text-sm truncate"><span className="font-mono text-xs text-ink-muted mr-2">{l.code}</span>{l.name}</p>
                      <p className="text-xs text-ink-muted mt-0.5">
                        <span className="num">Quantity {Number(l.quantity)}</span>
                        {archived ? (areas.length === 0 && " · Not placed in an area") : areas.length > 0 ? ` · ${areas.join(", ")}` : " · Not placed in an area"}
                        {LINK_NOTE[l.status] && ` · ${LINK_NOTE[l.status]}`}
                      </p>
                      {archived && areas.length > 0 && (
                        <p className="mt-1.5 flex flex-wrap gap-1.5" aria-label="Areas it was in" data-area-labels>
                          {areas.map((a) => <span key={a} className="area-label">{a}</span>)}
                        </p>
                      )}
                    </Link>
                    <span className={STATUS_PILL[l.projectStatus]}>{STATUS_LABEL[l.projectStatus]}</span>
                    {FIND_ALTERNATIVES && perms.capture.canCreate && !archived && l.projectStatus !== "completed" && (l.status === "dump" || l.status === "active" || l.status === "approved") && (
                      <form action={findAlternatives}>
                        <input type="hidden" name="projectId" value={l.projectId} /><input type="hidden" name="linkId" value={l.id} />
                        <input type="hidden" name="back" value={`/app/library/${card.id}`} />
                        <Submit busy="Starting…" className="btn-quiet">Find alternatives</Submit>
                      </form>
                    )}
                    {removable && (
                      <form action={unlinkFromProject}>
                        <input type="hidden" name="cardId" value={card.id} /><input type="hidden" name="linkId" value={l.id} />
                        <button className="btn-quiet btn-danger">Remove</button>
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {perms.capture.canCreate && !archived && (
            <div className={`p-5 border-t border-hairline ${pickFor ? "bg-subtle rounded-b-[24px]" : ""}`}>
              <h3 className="text-sm font-medium mb-3">{pickFor ? `Add to ${pickFor.code} ${pickFor.name}` : "Add to a project"}</h3>
              <AddToProject cardId={card.id} projects={data.projects} defaultProjectId={pickFor?.id ?? null} canPickAreas={perms.zones.canEdit} added={sp.ok === "linked"} />
            </div>
          )}
        </section>

        {/* Folded until asked for (founder, 27 Dec 2026: "so it doesn't spam the screen. And it should by default be collapsed."). */}
        {activity.length > 0 && <details className="group/act rounded-[24px] bg-surface border border-hairline shadow-card overflow-hidden" data-activity>
          <summary className="flex cursor-pointer list-none items-center gap-3 p-5 [&::-webkit-details-marker]:hidden">
            <span className="flex-1 min-w-0">
              <span className="section-title block">Activity</span>
              <span className="block text-xs text-ink-muted mt-0.5">Prices, quotations, the client&apos;s answers and orders, newest first.</span>
            </span>
            <span className="num text-sm text-ink-muted">{activity.length}</span>
            <span className="grid h-8 w-8 place-items-center text-ink-muted transition-transform group-open/act:rotate-90"><IconNext size={16} /></span>
          </summary>
          <ol className="divide-y divide-[var(--border-hairline)] border-t border-hairline">
            {activity.map(({ log, code, m }) => (
              <li key={log.id} className="px-5 py-2.5 flex gap-3 text-sm">
                <span className="flex-1 min-w-0">
                  <span className="text-ink">{log.actorLabel}</span>{" "}
                  <span className="text-ink-secondary">{describe(log.eventType, m, code)}</span>
                </span>
                <LocalTime iso={log.createdAt.toISOString()} className="text-xs text-ink-muted whitespace-nowrap" />
              </li>
            ))}
          </ol>
        </details>}
      </div>
    </div>
  );
}

const BOQ_FIELD: Record<string, string> = { quantity: "quantity", price: "price", whoOrders: "who orders" };
const TRACK_STATE: Record<string, string> = {
  not_ordered: "not ordered", ordered: "ordered", in_production: "in production", in_transit: "in transit", delivered: "delivered", issue: "issue",
};
const TRACK_DATE: Record<string, string> = { order: "order date", ship: "ship date", delivery: "delivery date" };

/** Order, shipment and delivery changes on a project's tracking, with the dates and note that came with them. */
function trackingText(type: string, m: Record<string, unknown>, code: string | null) {
  const where = code ? ` in ${code}` : "";
  const dates = m.dates && typeof m.dates === "object" ? Object.entries(m.dates as Record<string, string | null>).filter(([k]) => TRACK_DATE[k]) : [];
  let text = type === "ordered" ? `marked it as ordered${where}`
    : type === "shipped" ? `marked it as shipped${where}`
    : type === "delivered" ? `marked it as delivered${where}`
    : m.from && m.tracking === "issue" ? `flagged an issue with it${where}`
    : m.from ? `set its tracking to ${TRACK_STATE[String(m.tracking)] ?? "a new status"}${where}`
    : dates.length ? `changed its tracking${where}` : `added a tracking note${where}`;
  if (dates.length) text += ` (${dates.map(([k, v]) => v ? `${TRACK_DATE[k]} ${formatDay(v)}` : `${TRACK_DATE[k]} cleared`).join(", ")})`;
  if (typeof m.note === "string" && m.note) text += `: ${quoted(m.note)}`;
  return text;
}

const quoted = (v: unknown) => (typeof v === "string" && v ? `\u201c${v}\u201d` : "for the client");

const PRICE_FIELDS = ["publicPrice", "tradePrice", "clientPrice"];
const KEPT_ROWS = ["supplier", "cost", "price", "rough", "quantity", "quote"];
const KEPT_TYPES = ["linked", "approved", "rejected", "boq_added", "substituted", "rfq_sent", "quote_received", "ordered", "shipped", "delivered"];

/**
 * What Activity shows (founder, 27 Dec 2026: "we spam it with too much information. Like, why should we care that
 * someone viewed it?"; his pick of three, "Only money and decisions"): prices, quotes, the client's answers, ready to
 * order, orders, the list of agreed products, and being added to or taken off a project. Views, moves between areas, edits of
 * details and photos and trips to the Library Archive are still saved and no longer shown. Returns the line's details,
 * trimmed to its prices, or null when the line is left out.
 */
function kept(type: string, m: Record<string, unknown>): Record<string, unknown> | null {
  if (KEPT_TYPES.includes(type)) return m;
  if (type !== "updated") return null;
  if (typeof m.tracking === "string" || m.clientAnswer || m.approvalTakenBack || typeof m.clientPrice === "string" || m.setAside
    || m.clientCleared || typeof m.removedFromBoq === "number" || Array.isArray(m.boqFields) || m.removedFromProject) return m;
  if (typeof m.row === "string") return KEPT_ROWS.includes(m.row) ? m : null;
  const prices = Array.isArray(m.fields) ? m.fields.filter((x) => PRICE_FIELDS.includes(String(x))) : [];
  return prices.length ? { fields: prices } : null;
}

function describe(type: string, m: Record<string, unknown>, code: string | null): string {
  switch (type) {
    case "viewed": return "viewed the product";
    case "created": return typeof m.alternativeOfTitle === "string"
      ? `accepted it as an alternative to ${quoted(m.alternativeOfTitle)}${m.origin === "library" ? ", copied from the library" : ""}${code ? ` in ${code}` : ""}${typeof m.reason === "string" && m.reason ? `. Why it fits: ${m.reason}` : ""}`
      : "added it to the library";
    case "ai_extracted": return m.source === "screenshot" ? "had the product filled in from a screenshot" : m.source === "alternatives" ? (m.read === false ? "had the product filled in from what Find Alternatives found, as the shop's page couldn't be read" : "had the product filled in from the page Find Alternatives proposed") : "had the product filled in from the shop's page";
    case "linked": {
      const n = Number(m.rooms ?? 0);
      return `added it to ${code ?? "a project"}${m.quantity ? `, quantity ${Number(m.quantity)}` : ""}${n ? `, in ${n} ${n === 1 ? "area" : "areas"}` : ""}`;
    }
    case "presented": return `put it in the client link ${quoted(m.presentation)}${code ? ` for ${code}` : ""}`;
    case "approved":
      // The studio's approval moves the product; a client's yes on a link (flag) only records what they said.
      if (m.byStudio) return `approved it${code ? ` for ${code}` : ""}${typeof m.boq === "number" ? `` : ""}`;
      if (m.flag) return `said yes to it on the client link ${quoted(m.presentation)}`;
      return `approved it on the client link ${quoted(m.presentation)}${typeof m.boq === "number" ? `` : ""}`;
    case "rejected":
      if (m.flag) return `said no to it on the client link ${quoted(m.presentation)}`;
      return `declined it on the client link ${quoted(m.presentation)}${m.boqRemoved ? "" : ""}`;
    case "updated": {
      if (typeof m.tracking === "string") return trackingText(type, m, code);
      if (m.clientAnswer === "yes" || m.clientAnswer === "no") return `recorded that the client said ${m.clientAnswer} to it${code ? ` in ${code}` : ""}`;
      if (m.clientAnswer === "cleared") return `cleared the client's answer recorded by the studio${code ? ` in ${code}` : ""}`;
      if (m.approvalTakenBack) return `took the approval back${code ? ` in ${code}` : ""}${m.boqRemoved ? "" : ""}`;
      if (typeof m.clientPrice === "string") return `set the client price${code ? ` for ${code}` : ""} to ${formatMoney(m.clientPrice, typeof m.currency === "string" ? m.currency : "EUR")}${m.how === "markup" && typeof m.pct === "number" ? `, the supplier price plus ${m.pct}%` : m.how === "retail" ? ", the retail price" : ""}`;
      if (typeof m.row === "string") {
        const where = code ? ` in ${code}` : "";
        if (m.row === "title" && typeof m.to === "string") return `renamed it to ${quoted(m.to)}${where}`;
        if (m.row === "supplier") return typeof m.to === "string" ? `set the supplier to ${m.to}${where}` : `cleared the supplier${where}`;
        if (m.row === "cost") return typeof m.supplierPrice === "string" ? `set the supplier price${where} to ${formatMoney(m.supplierPrice, typeof m.currency === "string" ? m.currency : "EUR")}` : `cleared the supplier price${where}`;
        if (m.row === "price" && m.clientPriceCleared) return `cleared the client price${where}`;
        if (m.row === "rough") return m.rough === "real" ? `marked the price as real${where}` : `marked the price as a rough estimate, plus or minus ${Number(m.rough)}%${where}`;
        if (m.row === "quantity" && typeof m.quantity === "string") return `changed the quantity${where} to ${Number(m.quantity)}`;
        if (m.row === "quote") return m.quote === "unneeded" ? `noted that it needs no supplier quotation${where}` : m.quote === "asked" ? `noted that the supplier was asked for a quotation${where}` : m.quote === "received" ? `noted that the supplier's quotation came${where}` : `cleared the supplier quotation${where}`;
        if (m.row === "link") return `${m.link === "set" ? "changed" : "removed"} its web link`;
        if (m.row === "notes") return `${m.note === "set" ? "wrote" : "cleared"} its note${where}`;
      }
      if (m.setAside) return `set it aside${code ? ` in ${code}` : ""}, off the board and into the project's archive`;
      if (m.clientCleared) return `took back their answer on the client link ${quoted(m.presentation)}${m.boqRemoved ? "" : ""}`;
      if (typeof m.removedFromBoq === "number") return `took it off the agreed products${code ? ` of ${code}` : ""}`;
      if (Array.isArray(m.boqFields)) {
        const what = m.boqFields.map((f) => BOQ_FIELD[String(f)]).filter(Boolean);
        const from = typeof m.quote === "string" ? ` from quotation ${m.quote}` : "";
        return `changed the ${what.join(", ") || "line"}${from} among the agreed products${code ? ` of ${code}` : ""}`;
      }
      if (m.removedFromProject) return `removed it from ${code ?? "a project"}`;
      const where = code ? ` in ${code}` : "";
      if (typeof m.removedFromArea === "string") return `took it out of ${m.removedFromArea}${where}`;
      if (typeof m.area === "string") {
        if (typeof m.fromArea === "string") return `moved it from ${m.fromArea} to ${m.area}${where}`;
        return `${m.also ? "also put it in" : "put it in"} ${m.area}${where}`;
      }
      if (Array.isArray(m.checked)) return "confirmed the fields marked Check";
      const fields = Array.isArray(m.fields) ? [...new Set(m.fields.map((f) => CHANGE_LABEL[String(f)]).filter(Boolean))] : [];
      return fields.length ? `changed the ${fields.join(", ")}` : "edited the product";
    }
    case "boq_added": return `added it to the agreed products${code ? ` of ${code}` : ""}${typeof m.replaced === "string" ? `, in place of ${quoted(m.replaced)}` : ""}`;
    case "substituted": return `replaced it with ${quoted(m.by)} ${code ? ` in ${code}` : ""}`;
    case "rfq_sent": return `asked for a quotation in ${typeof m.rfq === "string" ? m.rfq : "a request"}${code ? ` for ${code}` : ""}`;
    case "quote_received": {
      const what = m.sent ? `sent a quotation${typeof m.quote === "string" ? ` ${m.quote}` : ""}` : `accepted the quotation${typeof m.quote === "string" ? ` ${m.quote}` : ""}${typeof m.supplier === "string" ? ` from ${m.supplier}` : ""}`;
      const price = typeof m.price === "string" && typeof m.currency === "string" ? ` at ${formatMoney(m.price, m.currency)}` : "";
      return `${what}${price}${m.inUse ? ", now the price in use" : ", while a newer quotation stays in use"}`;
    }
    case "ordered": case "shipped": case "delivered": return trackingText(type, m, code);
    case "archived": return `moved it to the Library Archive${m.fromProject && code ? ` from the archive of ${code}` : ""}`;
    case "restored": return m.putBack ? `put it back on the board${code ? ` of ${code}` : ""}` : "restored it to the library";
    default: return type.replace(/_/g, " ");
  }
}

function Fact({ label, value, note, link, strong, mono, edit, under }: {
  label: string; value: string | null | undefined; note?: string; link?: string; strong?: boolean; mono?: boolean; under?: React.ReactNode;
  edit?: { cardId: string; from: string | null; field: EditField; raw: string; options?: { id: string; name: string }[] } | null;
}) {
  const shown = (
    <>
      {value ? (
        link ? <a href={link} target="_blank" rel="noreferrer" className="underline underline-offset-2 break-words">{value}</a>
          : <span className={`${strong ? "font-medium text-[15px]" : ""} ${mono ? "font-mono text-[13px]" : ""} num break-words`}>{value}</span>
      ) : <span className="text-ink-muted opacity-45" aria-label="Not set">—</span>}
      {note && value && <p className="text-xs text-ink-muted mt-0.5">{note}</p>}
      {under}
    </>
  );
  if (edit) return <FactLine label={label} empty={!value} {...edit}>{shown}</FactLine>;
  return (
    <div className="px-5 py-3 flex items-baseline gap-4" data-fact-empty={value ? undefined : ""}>
      <dt className={`w-[120px] shrink-0 text-ink-muted ${value ? "" : "opacity-55"}`}>{label}</dt>
      <dd className="flex-1 min-w-0">{shown}</dd>
    </div>
  );
}
