import { productHref } from "@/lib/links";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { alias } from "drizzle-orm/pg-core";
import { asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { LocalTime } from "@/components/local-time";
import { ProjectHeader } from "@/components/project-header";
import { getPermissions } from "@/lib/access";
import { BOQ_STATUS, WHO_ORDERS, notesFor, subtotals } from "@/lib/boq";
import { formatMoney } from "@/lib/money";
import { FINISH } from "@/lib/quote-labels";
import { requireSession } from "@/lib/session";
import { addLineNote, keepPrice, removeLine, saveLine, startDraft, usePendingPrice } from "./actions";
import { ExportLink } from "@/components/export-link";
import { Submit } from "@/components/submit";

export const metadata = { title: "Final list · presents.design" };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const amount = (v: string) => new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v));
const qty = (v: string) => String(Number(v));

/** The 11 columns of spec 4.8.1, in one grid shared by the header and every line. */
const GRID = "grid grid-cols-[minmax(156px,2fr)_36px_80px_88px_minmax(88px,1fr)_96px_96px_72px_64px_52px_36px] gap-x-2 items-center";

const OK: Record<string, (q: Record<string, string | undefined>) => string> = {
  added: (q) => Number(q.n) > 0 ? `Added ${plural(Number(q.n), "product", "products")} to the draft.` : "Those products are already on the draft.",
  draft: (q) => `Version ${q.v} is open as a draft. Change it, then promote it when it's settled.`,
  saved: () => "Line saved.",
  unchanged: () => "Nothing to change.",
  price_used: () => "The line now uses the newer quote's price.",
  price_kept: () => "The line keeps its price.",
  removed: () => "The line came off the final list. The product stays in the project.",
  noted: () => "Note added.",
  replaced: () => "Product replaced. The old one is in the project archive.",
  promoted: (q) => `Version ${q.v} is final.${Number(q.closed) > 0 ? ` ${plural(Number(q.closed), "open client link", "open client links")} closed.` : ""}`,
};

const ERROR: Record<string, string> = {
  permission: "You don't have permission to do that. Ask your admin.",
  archived: "This project is archived, so its final list can't change.",
  missing: "That final list no longer exists.",
  not_draft: "Only the draft can change. Use Make changes to open a new version.",
  line_missing: "That line is no longer on the draft.",
  quantity: "Type a quantity above zero, with up to two decimals.",
  price: "Type the unit price, for example 1,250.00.",
  currency: "Use a three-letter currency code, such as EUR.",
  who: "Choose who orders it.",
  no_new_price: "The newer quote has no client price yet. Type the price on the line.",
  note_empty: "Write the note first.",
  note_long: "Keep a note under 2,000 characters.",
  none_chosen: "Choose at least one product.",
  already_on: "That product is already on the final list.",
  project_locked: "Make the project active before promoting the final list.",
  empty: "Add at least one line before promoting.",
  stale: "The draft changed while you were looking. Check it again, then promote.",
};

const CURRENCIES = ["EUR", "USD", "GBP", "CHF", "SEK", "DKK", "NOK", "PLN", "CZK", "HUF", "RON", "BGN", "TRY", "AED", "JPY", "CNY"];

/** The project's bill of quantities: the draft or final in use, earlier versions, and each line's notes (spec 4.8). */
export default async function BoqPage({ params, searchParams }: {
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
    if (!perms.boq.canView) return { p, versions: [], boq: null, lines: [], areas: [], notes: [] };
    const b = schema.boqs, promoter = alias(schema.users, "promoter");
    const versions = await tx.select({
      id: b.id, version: b.versionNumber, status: b.status, promotedAt: b.promotedAt, updatedAt: b.updatedAt, createdAt: b.createdAt, promotedBy: promoter.fullName,
    }).from(b).leftJoin(promoter, eq(promoter.id, b.promotedBy)).where(eq(b.projectId, id)).orderBy(desc(b.versionNumber));
    const current = versions.find((v) => v.status === "draft") ?? versions.find((v) => v.status === "final") ?? null;
    const boq = (q.v && versions.find((v) => String(v.version) === q.v)) || current;
    if (!boq) return { p, versions, boq: null, lines: [], areas: [], notes: [] };

    const bl = schema.boqLines, L = schema.projectLinks, ql = schema.quoteLines, qt = schema.quotes;
    const lines = await tx.select({
      line: bl, image: L.snapshotImageBlobUrl, sku: L.snapshotSkuCode, linkStatus: L.linkStatus,
      linkPrice: L.snapshotClientPrice, linkCurrency: L.currency,
      pendingTrade: ql.unitTradePrice, pendingCurrency: ql.currency, pendingNumber: qt.quoteNumber, pendingDate: qt.quoteDate, pendingSupplier: schema.suppliers.name,
    }).from(bl).innerJoin(L, eq(L.id, bl.projectLinkId))
      .leftJoin(ql, eq(ql.id, bl.pendingQuoteLineId)).leftJoin(qt, eq(qt.id, ql.quoteId)).leftJoin(schema.suppliers, eq(schema.suppliers.id, qt.supplierId))
      .where(eq(bl.boqId, boq.id)).orderBy(asc(bl.sortOrder), asc(bl.createdAt));
    const linkIds = lines.map((x) => x.line.projectLinkId);
    const areas = linkIds.length ? await tx.select({ linkId: schema.projectLinkZones.projectLinkId, name: schema.zones.name })
      .from(schema.projectLinkZones).innerJoin(schema.zones, eq(schema.zones.id, schema.projectLinkZones.zoneId))
      .where(inArray(schema.projectLinkZones.projectLinkId, linkIds)).orderBy(asc(schema.zones.sortOrder), asc(schema.zones.name)) : [];
    const notes = await notesFor(tx, lines.map((x) => x.line.id));
    return { p, versions, boq, current, lines, areas, notes };
  });
  if (!data) notFound();
  const { p, versions, boq, lines, areas, notes } = data;
  const current = "current" in data ? data.current : null;

  const archived = p.status === "completed";
  const isCurrent = !!boq && boq.id === current?.id;
  const editable = isCurrent && boq?.status === "draft" && !archived;
  const sums = subtotals(lines.map((x) => x.line));
  const flagged = lines.filter((x) => x.line.priceChangedFlag).length;
  const unpriced = lines.filter((x) => Number(x.line.unitPrice) === 0).length;
  const declined = lines.filter((x) => x.linkStatus === "rejected").length;
  const unquoted = lines.filter((x) => !x.line.quoteId).length;
  const ok = q.ok && OK[q.ok] ? OK[q.ok](q) : null;
  const error = q.error ? ERROR[q.error] ?? "That didn't work. Try again." : null;
  const draftExists = versions.some((v) => v.status === "draft");

  return (
    <div className="max-w-[1280px] mx-auto space-y-6">
      <ProjectHeader p={p} current="boq" />

      {ok && <p className="notice notice-ok" role="status" data-flash="ok">{ok}</p>}
      {error && <p className="notice" role="alert" data-flash="error">{error}</p>}

      {!perms.boq.canView ? (
        <p className="text-sm text-ink-secondary">Your admin hasn&apos;t given you access to the final list.</p>
      ) : !boq ? (
        <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-8 text-center" data-boq-empty>
          <h2 className="section-title">No final list yet</h2>
          <p className="text-sm text-ink-secondary mt-2 max-w-[520px] mx-auto">
            Products the client approves in a client link go onto the draft final list by themselves. You can also add products by hand.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {perms.presentations.canView && <Link href={`/app/projects/${p.id}/presentations`} className="btn-quiet border border-hairline">Go to client links</Link>}
            {perms.boq.canCreate && !archived && <Link href={`/app/projects/${p.id}/boq/add`} className="btn-primary">Add products</Link>}
          </div>
        </section>
      ) : (
        <>
          <section className="rounded-[24px] bg-surface border border-hairline shadow-card" data-boq={boq.id} data-boq-version={boq.version} data-boq-status={boq.status}>
            <div className="p-5 flex flex-wrap items-start gap-4">
              <div className="flex-1 min-w-[260px]">
                <div className="flex items-center gap-3">
                  <h2 className="section-title">Version {boq.version}</h2>
                  <span className={BOQ_STATUS[boq.status].pill}>{BOQ_STATUS[boq.status].label}</span>
                </div>
                <p className="text-xs text-ink-muted mt-1">
                  {boq.status === "draft" ? <>Changes as clients approve products and as you edit it. Last change <LocalTime iso={boq.updatedAt.toISOString()} /></>
                    : boq.status === "final" ? <>Final since <LocalTime iso={(boq.promotedAt ?? boq.updatedAt).toISOString()} />{boq.promotedBy ? `, promoted by ${boq.promotedBy}` : ""}. It can&apos;t change; a new version starts from it.</>
                    : <>Replaced by a later version. Promoted <LocalTime iso={(boq.promotedAt ?? boq.updatedAt).toISOString()} />{boq.promotedBy ? ` by ${boq.promotedBy}` : ""}.</>}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {editable && perms.boq.canCreate && <Link href={`/app/projects/${p.id}/boq/add`} className="btn-quiet">Add products</Link>}
                {isCurrent && boq.status === "final" && !draftExists && !archived && (perms.boq.canEdit || perms.boq.canCreate) && (
                  <form action={startDraft.bind(null, p.id)}><Submit busy="Opening…">Make changes</Submit></form>
                )}
                {perms.boq.canExport && <ExportLink href={`/api/boq/${boq.id}/xlsx`} />}
                {editable && perms.boq.canApprove && (
                  p.status === "active" && lines.length > 0
                    ? <Link href={`/app/projects/${p.id}/boq/promote`} className="btn-primary" data-promote>Promote to final</Link>
                    : <span className="text-xs text-ink-muted max-w-[220px]">{p.status !== "active" ? "Make the project active to promote the final list." : "Add a line to promote the final list."}</span>
                )}
                {!isCurrent && current && <Link href={`/app/projects/${p.id}/boq`} className="btn-quiet">Back to the current final list</Link>}
              </div>
            </div>

            {versions.length > 1 && (
              <nav aria-label="Versions" className="px-5 pb-4 -mt-1 flex flex-wrap items-center gap-1.5 text-xs" data-versions>
                <span className="text-ink-muted mr-1">Versions</span>
                {versions.map((v) => v.id === boq.id ? (
                  <span key={v.id} aria-current="page" className="px-2.5 py-1 rounded-full bg-ink text-ink-inverse num">{v.version} {BOQ_STATUS[v.status].label}</span>
                ) : (
                  <Link key={v.id} href={`/app/projects/${p.id}/boq${v.id === current?.id ? "" : `?v=${v.version}`}`} className="px-2.5 py-1 rounded-full border border-hairline text-ink-secondary hover:text-ink num">
                    {v.version} {BOQ_STATUS[v.status].label}
                  </Link>
                ))}
              </nav>
            )}

            <div className="px-5 py-4 border-t border-hairline flex flex-wrap items-end gap-x-8 gap-y-3">
              {sums.length === 0 ? <p className="text-sm text-ink-secondary">No lines yet.</p> : sums.map((t) => (
                <div key={t.currency} data-subtotal={t.currency}>
                  <p className="eyebrow">Total in {t.currency}</p>
                  <p className="font-display text-[28px] leading-none mt-1.5 num">{formatMoney(t.total, t.currency)}</p>
                  <p className="text-xs text-ink-muted mt-1 num">{plural(t.lines, "line", "lines")}</p>
                </div>
              ))}
              <div className="flex flex-wrap gap-2 ml-auto">
                {flagged > 0 && <span className="pill pill-yellow" data-flag-count>{plural(flagged, "price to check", "prices to check")}</span>}
                {unpriced > 0 && <span className="pill pill-neutral">{plural(unpriced, "line without a price", "lines without a price")}</span>}
                {declined > 0 && <span className="pill pill-red">{plural(declined, "product the client declined", "products the client declined")}</span>}
                {isCurrent && unquoted > 0 && p.status === "active" && perms.rfq.canCreate && (
                  <Link href={`/app/projects/${p.id}/quotes/new`} className="text-xs underline underline-offset-4 text-ink-secondary hover:text-ink self-center" data-to-quotes>
                    {plural(unquoted, "line has", "lines have")} no supplier quote. Request quotes
                  </Link>
                )}
                {isCurrent && boq.status === "final" && perms.tracking.canView && (
                  <Link href={`/app/projects/${p.id}/tracking`} className="text-xs underline underline-offset-4 text-ink-secondary hover:text-ink self-center" data-to-tracking>Follow the orders in Tracking</Link>
                )}
              </div>
            </div>

            {lines.length > 0 && (
              <div className="border-t border-hairline overflow-x-auto">
                <div className="min-w-[976px]">
                  <div className={`${GRID} px-4 py-2.5 text-[11px] font-medium text-ink-muted`} role="row">
                    <span>Product</span><span className="text-right">Qty</span><span className="text-right">Unit price</span><span className="text-right">Total</span>
                    <span className="pl-2">Supplier</span><span>Quote</span><span>Finishes</span><span>Lead time</span><span>Who orders</span><span>Currency</span><span className="text-right">Notes</span>
                  </div>
                  {lines.map((x) => {
                    const l = x.line;
                    const mine = notes.filter((n) => n.lineId === l.id);
                    const where = areas.filter((a) => a.linkId === l.projectLinkId).map((a) => a.name);
                    const noPrice = Number(l.unitPrice) === 0;
                    return (
                      <details key={l.id} id={`line-${l.id}`} open={q.line === l.id} className="border-t border-hairline" data-boq-line={l.id} data-link={l.projectLinkId}>
                        <summary className={`${GRID} px-4 py-3 cursor-pointer list-none [&::-webkit-details-marker]:hidden hover:bg-hover`}>
                          <span className="flex items-center gap-2.5 min-w-0">
                            <span className="relative h-10 w-10 shrink-0 rounded-[10px] bg-matte overflow-hidden">
                              {x.image && <Image src={x.image} alt="" fill sizes="40px" className="object-contain p-1 mix-blend-multiply" />}
                            </span>
                            <span className="min-w-0">
                              <span className="flex items-start gap-1.5 min-w-0">
                                {l.priceChangedFlag && (
                                  <span className="shrink-0 mt-px inline-grid place-items-center h-[18px] w-[18px] rounded-full bg-[var(--pill-yellow-bg)] text-[var(--pill-yellow-ink)] text-[11px] font-semibold" title="A newer quote changed this price" data-price-flag>!</span>
                                )}
                                <span className="text-sm min-w-0 line-clamp-2 [overflow-wrap:anywhere]" title={l.productTitle}>{l.productTitle}</span>
                              </span>
                              <span className="block text-xs text-ink-muted truncate">
                                {x.linkStatus === "rejected" ? <span className="text-[var(--pill-red-ink)]" data-declined>Client declined · </span> : null}
                                {where.length ? where.join(", ") : x.sku ? <span className="font-mono">{x.sku}</span> : "Not in an area"}
                              </span>
                            </span>
                          </span>
                          <span className="text-sm text-right num" data-qty>{qty(l.quantity)}</span>
                          <span className={`text-sm text-right num ${noPrice ? "text-ink-muted" : ""}`} data-unit>{noPrice ? "No price" : amount(l.unitPrice)}</span>
                          <span className="text-sm text-right num" data-total>{noPrice ? "" : amount(l.lineTotal ?? "0")}</span>
                          <span className="text-sm pl-2 min-w-0 line-clamp-2 [overflow-wrap:anywhere]" title={l.supplierName ?? undefined}>{l.supplierName ?? <span className="text-ink-muted">None yet</span>}</span>
                          <span className="text-[11px] font-mono truncate" title={l.quoteNumber ?? undefined}>{l.quoteNumber ?? <span className="font-sans text-xs text-ink-muted">None yet</span>}</span>
                          <span>{l.finishStatus ? <span className={FINISH[l.finishStatus].pill}>{FINISH[l.finishStatus].label}</span> : <span className="text-xs text-ink-muted">Not asked</span>}</span>
                          <span className="text-xs text-ink-secondary truncate" title={l.leadTimeText ?? undefined}>{l.leadTimeText ?? <span className="text-ink-muted">Not known</span>}</span>
                          <span className="text-xs" data-who>{WHO_ORDERS[l.whoOrders]}</span>
                          <span className="text-xs font-mono">{l.currency}</span>
                          <span className="text-xs text-right text-ink-muted num">{mine.length || ""}</span>
                        </summary>

                        <div className="px-4 pb-5 pt-2 bg-subtle grid gap-5 md:grid-cols-[1.1fr_1fr]">
                          <div className="space-y-4">
                            {l.priceChangedFlag && (
                              <div className="rounded-[14px] border border-[var(--pill-yellow-bg)] bg-surface p-4" data-price-check>
                                <p className="text-sm font-medium">A newer quote changed this price</p>
                                <p className="text-sm text-ink-secondary mt-1">
                                  {x.pendingSupplier ? `${x.pendingSupplier}'s quote ${x.pendingNumber}` : "A newer quote"}
                                  {x.pendingTrade && x.pendingCurrency ? <> at a supplier price of <span className="num">{formatMoney(x.pendingTrade, x.pendingCurrency)}</span></> : null}
                                  {x.linkPrice ? <> puts the client price at <span className="num">{formatMoney(x.linkPrice, x.linkCurrency)}</span>.</> : <>. The project has no client price for it yet.</>}
                                  {" "}This line shows <span className="num">{noPrice ? "no price" : formatMoney(l.unitPrice, l.currency)}</span>.
                                </p>
                                {editable && perms.boq.canEdit && (
                                  <div className="mt-3 flex flex-wrap gap-2">
                                    {x.linkPrice && (
                                      <form action={usePendingPrice.bind(null, p.id, l.id)}>
                                        <Submit busy="Saving…" className="btn-primary">Use {formatMoney(x.linkPrice, x.linkCurrency)}</Submit>
                                      </form>
                                    )}
                                    <form action={keepPrice.bind(null, p.id, l.id)}>
                                      <Submit busy="Saving…">{noPrice ? "Dismiss" : `Keep ${formatMoney(l.unitPrice, l.currency)}`}</Submit>
                                    </form>
                                  </div>
                                )}
                              </div>
                            )}

                            {editable && perms.boq.canEdit ? (
                              <form action={saveLine.bind(null, p.id, l.id)} className="flex flex-wrap items-end gap-3" data-line-form>
                                <label className="block">
                                  <span className="field-label">Quantity</span>
                                  <span className="block w-[96px]"><input className="input num text-right" name="quantity" inputMode="decimal" defaultValue={qty(l.quantity)} /></span>
                                </label>
                                <label className="block">
                                  <span className="field-label">Unit price for the client</span>
                                  <span className="block w-[150px]"><input className="input num text-right" name="unitPrice" inputMode="decimal" defaultValue={noPrice ? "" : amount(l.unitPrice)} placeholder="0.00" /></span>
                                </label>
                                <label className="block">
                                  <span className="field-label">Currency</span>
                                  <span className="block w-[84px]"><input className="input font-mono uppercase" name="currency" maxLength={3} list="boq-currencies" defaultValue={l.currency} autoComplete="off" /></span>
                                </label>
                                <label className="block">
                                  <span className="field-label">Who orders</span>
                                  <span className="block w-[120px]">
                                    <select className="input" name="whoOrders" defaultValue={l.whoOrders}>
                                      <option value="firm">{WHO_ORDERS.firm}</option>
                                      <option value="client">{WHO_ORDERS.client}</option>
                                    </select>
                                  </span>
                                </label>
                                <Submit busy="Saving…">Save</Submit>
                              </form>
                            ) : null}

                            {l.finishNotes && <p className="text-sm text-ink-secondary"><span className="text-ink">Supplier&apos;s note on availability:</span> {l.finishNotes}</p>}

                            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                              <Link href={productHref(l.productCardId, p.id, "boq")} className="text-ink-secondary hover:text-ink underline underline-offset-4">Open the product card</Link>
                              {l.quoteId && <Link href={`/app/projects/${p.id}/quotes/${l.quoteId}`} className="text-ink-secondary hover:text-ink underline underline-offset-4">Open the quote</Link>}
                              {editable && perms.boq.canEdit && (
                                <Link href={`/app/projects/${p.id}/boq/lines/${l.id}/replace`} className="text-ink-secondary hover:text-ink underline underline-offset-4">Replace with another product</Link>
                              )}
                              {editable && perms.boq.canDelete && (
                                <form action={removeLine.bind(null, p.id, l.id)} className="ml-auto">
                                  <Submit busy="Removing…" className="btn-quiet btn-danger">Remove from the final list</Submit>
                                </form>
                              )}
                            </div>
                          </div>

                          <div>
                            <p className="text-sm font-medium">Notes</p>
                            {mine.length === 0 ? <p className="text-sm text-ink-muted mt-1">No notes yet.</p> : (
                              <ol className="mt-2 space-y-2.5" data-notes>
                                {mine.map((n) => (
                                  <li key={n.id} className="text-sm">
                                    <p className="text-xs text-ink-muted"><span className="text-ink-secondary">{n.author}</span> · <LocalTime iso={n.createdAt.toISOString()} /></p>
                                    <p className="whitespace-pre-wrap break-words mt-0.5">{n.body}</p>
                                  </li>
                                ))}
                              </ol>
                            )}
                            {editable && perms.boq.canCreate && (
                              <form action={addLineNote.bind(null, p.id, l.id)} className="mt-3 space-y-2" data-note-form>
                                <textarea className="input" name="body" rows={2} maxLength={2000} placeholder="For example: confirm the fabric sample before ordering" />
                                <Submit busy="Adding…">Add note</Submit>
                              </form>
                            )}
                          </div>
                        </div>
                      </details>
                    );
                  })}
                  <datalist id="boq-currencies">{CURRENCIES.map((c) => <option key={c} value={c} />)}</datalist>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
