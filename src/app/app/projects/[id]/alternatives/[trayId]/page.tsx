import Image from "next/image";
import { IconClose } from "@/components/icons";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { AutoRefresh } from "@/components/auto-refresh";
import { LocalTime } from "@/components/local-time";
import { ProjectHeader } from "@/components/project-header";
import { Submit } from "@/components/submit";
import { getPermissions } from "@/lib/access";
import { FIELD_LABEL, type CheckField } from "@/lib/capture/fields";
import { formatMoney } from "@/lib/money";
import { hostOf } from "@/lib/alternatives/search";
import { MAX_CANDIDATES, SEARCH_STALE_MS, TIER_LABEL, type CandidateDraft, type TierKey, type TrayJson } from "@/lib/alternatives/types";
import { requireSession } from "@/lib/session";
import { FIND_ALTERNATIVES } from "@/lib/features";
import { AI_PER_PERSON_HOUR } from "@/lib/ai-limits";
import { acceptAlternative, closeTray, dismissAlternative, findAlternatives, restoreAlternative } from "../actions";
import { EscapeToClose } from "./escape-to-close";

export const metadata = { title: "Alternatives · presents.design" };
// The search runs after the response of the action that starts it; the slow part needs the longer limit.
export const maxDuration = 300;

const OK: Record<string, string> = {
  accepted: "Added to the project beside the original. Both can go to the client.",
  dismissed: "Dismissed. Nothing was saved for it.",
  restored: "It's back in the tray.",
};
const ERR: Record<string, string> = {
  approve: "Accepting alternatives needs the approve permission for products. Ask your studio admin.",
  permission: "You don't have permission to change this tray. Ask your studio admin.",
  missing: "That alternative or its original is no longer here. Reload the tray.",
  decided: "Someone already decided on that one. The tray shows where it stands now.",
  archived: "This project is completed, so nothing can be added to it.",
  card_archived: "That library product was moved to the Library Archive, so it can't be added.",
};
const ORIGIN: Record<CandidateDraft["origin"], string> = {
  library: "In your library",
  supplier_site: "On a supplier's website",
  web: "On the web",
};
const STATE_MARK = { waiting: "○", looking: "✱", done: "✓", skipped: "–", failed: "!" } as const;

const safeBack = (v: string | undefined) => (v && /^\/app\/[A-Za-z0-9/_\-?=&.%]*$/.test(v) && !v.includes("//") ? v : "");
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Spec 4.4 step 4: the review tray, a slide-over with at most three proposals. Nothing is a card until Accept. */
export default async function AlternativesTray({ params, searchParams }: {
  params: Promise<{ id: string; trayId: string }>; searchParams: Promise<Record<string, string | undefined>>;
}) {
  if (!FIND_ALTERNATIVES) notFound();
  const { id, trayId } = await params;
  const q = await searchParams;
  if (!z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(trayId).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [p] = await tx.select({ id: schema.projects.id, name: schema.projects.name, code: schema.projects.projectCode, status: schema.projects.status, clientName: schema.projects.clientName })
      .from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
    if (!p) return null;
    const [tray] = await tx.select({ t: schema.aiAlternativeTrays, by: schema.users.fullName }).from(schema.aiAlternativeTrays)
      .leftJoin(schema.users, eq(schema.users.id, schema.aiAlternativeTrays.createdBy))
      .where(and(eq(schema.aiAlternativeTrays.id, trayId), eq(schema.aiAlternativeTrays.projectId, id))).limit(1);
    if (!tray) return null;
    if (!perms.capture.canView) return { p, tray, original: null, areas: [], candidates: [], suppliers: [], placed: [] };
    const L = schema.projectLinks;
    const [original] = await tx.select({
      id: L.id, cardId: L.productCardId, title: L.snapshotTitle, brand: L.snapshotBrand, image: L.snapshotImageBlobUrl, quantity: L.quantity,
      currency: L.currency, clientPrice: L.snapshotClientPrice, publicPrice: L.snapshotPublicPrice, status: L.linkStatus,
    }).from(L).where(eq(L.id, tray.t.sourceProjectLinkId)).limit(1);
    const K = schema.aiAlternativeCandidates;
    const candidates = await tx.select().from(K).where(eq(K.trayId, trayId)).orderBy(asc(K.id));
    const supplierIds = [...new Set(candidates.map((c) => c.matchedSupplierId).filter((v): v is string => !!v))];
    const suppliers = supplierIds.length
      ? await tx.select({ id: schema.suppliers.id, name: schema.suppliers.name }).from(schema.suppliers).where(inArray(schema.suppliers.id, supplierIds))
      : [];
    const linkIds = [original?.id, ...candidates.map((c) => c.acceptedLinkId)].filter((v): v is string => !!v);
    const placed = linkIds.length
      ? await tx.select({ linkId: schema.projectLinkZones.projectLinkId, name: schema.zones.name }).from(schema.projectLinkZones)
        .innerJoin(schema.zones, eq(schema.zones.id, schema.projectLinkZones.zoneId))
        .where(inArray(schema.projectLinkZones.projectLinkId, linkIds)).orderBy(asc(schema.zones.sortOrder))
      : [];
    return { p, tray, original: original ?? null, candidates, suppliers, placed, areas: placed.filter((a) => a.linkId === original?.id).map((a) => a.name) };
  });
  if (!data) notFound();

  const { p, tray, original, candidates } = data;
  const json = tray.t.searchCriteriaJson as unknown as TrayJson;
  const c = json.criteria;
  const back = safeBack(q.back) || `/app/projects/${p.id}/board`;
  const backParam = safeBack(q.back);
  const stale = tray.t.status === "searching" && Date.now() - tray.t.createdAt.getTime() > SEARCH_STALE_MS;
  const state: "searching" | "stopped" | "failed" | "ready" | "closed" =
    stale ? "stopped" : (tray.t.status as "searching" | "failed" | "ready" | "closed");
  const open = p.status !== "completed";
  const canAccept = perms.capture.canApprove && open;
  const canChange = perms.capture.canCreate && open;
  const pending = candidates.filter((k) => k.decision === "pending").length;
  const ok = q.ok ? OK[q.ok] : undefined;
  const okText = ok && [
    ok,
    q.read === "failed" ? "The shop's page couldn't be read just now, so the card holds what the search found; check the marked fields." : null,
    q.read === "limit" ? `You have reached the limit of ${AI_PER_PERSON_HOUR} AI readings an hour, so the card holds what the search found; check the marked fields.` : null,
    q.photos === "failed" ? "The shop's photos couldn't be copied; add one on the card." : null,
  ].filter(Boolean).join(" ");
  const error = q.error ? ERR[q.error] ?? "Something went wrong. Try again." : undefined;
  const supplierName = (sid: string | null) => data.suppliers.find((x) => x.id === sid)?.name ?? null;
  const areasOf = (linkId: string | null) => data.placed.filter((a) => a.linkId === linkId).map((a) => a.name);
  const priceNote = (d: CandidateDraft) => {
    if (!c.price || !d.publicPrice || (d.currency ?? c.price.currency) !== c.price.currency || c.price.basis !== "public") return null;
    const v = Number(d.publicPrice);
    const pct = Math.round(((v - c.price.amount) / c.price.amount) * 100);
    if (v >= c.price.min && v <= c.price.max) return pct === 0 ? "the same price" : `${Math.abs(pct)}% ${pct < 0 ? "below" : "above"} the original, within the band`;
    return `${Math.abs(pct)}% ${pct < 0 ? "below" : "above"} the original`;
  };
  const hidden = (k: { id: string }) => (
    <>
      <input type="hidden" name="projectId" value={p.id} />
      <input type="hidden" name="trayId" value={tray.t.id} />
      <input type="hidden" name="candidateId" value={k.id} />
      {backParam && <input type="hidden" name="back" value={backParam} />}
    </>
  );

  return (
    <div className="relative">
      {/* The page behind the tray: the project, dimmed (spec 6.6 Staged Focus). */}
      <div inert aria-hidden className="select-none">
        <ProjectHeader p={p} current="board" />
        {original && (
          <div className="mt-8 flex items-center gap-4 max-w-[520px] rounded-[24px] bg-surface border border-hairline shadow-card p-3">
            <span className="relative h-24 w-24 shrink-0 rounded-[16px] bg-matte overflow-hidden">
              {original.image && <Image src={original.image} alt="" fill sizes="96px" className="object-contain p-2 mix-blend-multiply" />}
            </span>
            <span className="font-display text-[22px] leading-tight">{original.title}</span>
          </div>
        )}
      </div>
      <Link href={back} className="tray-backdrop" aria-label="Close the tray" tabIndex={-1} />

      <aside className="tray-panel" role="dialog" aria-modal="true" aria-labelledby="tray-title" data-tray={tray.t.id} data-state={state}>
        <div className="sticky top-0 z-10 bg-surface/95 backdrop-blur px-6 pt-5 pb-4 border-b border-hairline">
          <div className="flex items-start gap-3">
            <div className="flex-1 min-w-0">
              <p className="eyebrow">Find alternatives</p>
              <h2 id="tray-title" tabIndex={-1} className="mt-1 font-display text-[26px] leading-[1.12] outline-none">
                {original ? <>Instead of {original.title}</> : "Alternatives"}
              </h2>
            </div>
            <Link href={back} className="tile-btn h-8! w-8! text-[16px]" aria-label="Close the tray"><IconClose /></Link>
          </div>
          {original && (
            <div className="mt-3 flex items-center gap-3" data-original>
              <span className="relative h-12 w-12 shrink-0 rounded-[10px] bg-matte overflow-hidden">
                {original.image && <Image src={original.image} alt="" fill sizes="48px" className="object-contain p-1 mix-blend-multiply" />}
              </span>
              <p className="text-[13px] text-ink-secondary min-w-0">
                <span className="block truncate">
                  {original.brand ? `by ${original.brand}` : "Brand not set"}
                  {original.clientPrice ? <> · client price <span className="num">{formatMoney(original.clientPrice, original.currency)}</span></>
                    : original.publicPrice ? <> · retail <span className="num">{formatMoney(original.publicPrice, original.currency)}</span></> : null}
                </span>
                <span className="block truncate text-ink-muted">{data.areas.length ? data.areas.join(", ") : "Not in an area yet"} · <span className="num">quantity {Number(original.quantity)}</span></span>
              </p>
            </div>
          )}
        </div>

        <div className="px-6 py-5 space-y-5">
          {!perms.capture.canView ? (
            <p className="text-sm text-ink-secondary" data-no-access>Your admin hasn&apos;t given you access to products.</p>
          ) : (
            <>
              {okText && <p className="notice notice-ok" role="status" data-flash="ok">{okText}</p>}
              {error && <p className="notice" role="alert" data-flash="error">{error}</p>}

              <details className="rounded-[14px] bg-subtle px-4 py-3 text-[13px]" data-criteria>
                <summary className="cursor-pointer text-ink-secondary">What the search looked for</summary>
                <dl className="mt-3 grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-1.5">
                  <dt className="text-ink-muted">Kind</dt><dd>{c.groupName}</dd>
                  {c.materials && <><dt className="text-ink-muted">Materials</dt><dd>{c.materials}</dd></>}
                  {c.styleTags.length > 0 && <><dt className="text-ink-muted">Style</dt><dd>{c.styleTags.join(", ")}</dd></>}
                  {c.dimensions && <><dt className="text-ink-muted">Size</dt><dd>{c.dimensions}</dd></>}
                  <dt className="text-ink-muted">Price band</dt>
                  <dd className="num" data-band>{c.price ? `${formatMoney(String(c.price.min), c.price.currency)} to ${formatMoney(String(c.price.max), c.price.currency)} (${c.price.basis === "public" ? "retail" : "trade"}, ±25%)` : "no price on the original, so any"}</dd>
                </dl>
              </details>

              {/* Where the search has got: the library first, then the suppliers' websites, then the open web (spec 4.4 step 3). */}
              <ol className="space-y-1.5 text-[13px]" aria-label="Where the search looked" data-progress>
                {(["library", "suppliers", "web"] as TierKey[]).map((k) => {
                  const t = json.run[k];
                  const st = state === "stopped" && (t.state === "looking" || t.state === "waiting") ? "failed" : t.state;
                  return (
                    <li key={k} className="flex items-center gap-2.5" data-tier={k} data-tier-state={st}>
                      <span aria-hidden className={`w-4 text-center ${st === "failed" ? "text-[var(--pill-red-ink)]" : "text-ink-muted"}`}>{STATE_MARK[st]}</span>
                      <span className="flex-1">{TIER_LABEL[k]}</span>
                      <span className="text-ink-muted">
                        {st === "looking" ? (t.note ? `Paused: ${t.note}` : "Looking…") : st === "waiting" ? "Next" : st === "skipped" ? (t.note ? `Skipped: ${t.note}` : "Not needed") : st === "failed" ? (t.note ? `Couldn't look: ${t.note}` : "Couldn't look this time") : t.note ? `Not needed: ${t.note}` : plural(t.found, "found", "found")}
                      </span>
                    </li>
                  );
                })}
              </ol>

              {state === "searching" && (
                <p className="text-[13px] text-ink-secondary" data-searching>
                  Proposals appear here as they are found, at most {MAX_CANDIDATES}. This usually takes under a minute; you can close the tray and come back.
                </p>
              )}
              {(state === "failed" || state === "stopped") && candidates.length === 0 && (
                <p className="notice" data-failed>The search couldn&apos;t finish this time. Search again in a minute.</p>
              )}
              {(state === "ready" || state === "closed") && candidates.length === 0 && (
                <p className="text-sm text-ink-secondary" data-empty>
                  Nothing close enough turned up. Search again later, or add a product from the library yourself.
                </p>
              )}

              <ul className="space-y-4">
                {candidates.map((k) => {
                  const d = k.candidatePayload as unknown as CandidateDraft;
                  const image = d.images[0] ?? null;
                  const stored = !!image && (image.startsWith("/_dev-blob/") || /\.public\.blob\.vercel-storage\.com\//.test(image));
                  const checks = Object.entries(d.needsHumanCheck ?? {}).filter(([, on]) => on).map(([f]) => f as CheckField);
                  const supplier = supplierName(k.matchedSupplierId);
                  const host = hostOf(d.sourceUrl);
                  const where = d.origin === "library" ? ORIGIN.library : d.origin === "supplier_site" ? `On ${supplier ?? "a supplier"}'s website` : `On the web${host ? `, ${host}` : ""}`;
                  const note = priceNote(d);
                  const facts = ([["Size", d.dimensionsText, "dimensionsText"], ["Materials", d.materialsText, "materialsText"], ["Finish", d.finishSpecText, "finishSpecText"]] as const);
                  if (k.decision === "dismissed") {
                    return (
                      <li key={k.id} id={`c-${k.id}`} data-candidate={k.id} data-decision="dismissed" className="flex items-center gap-3 rounded-[14px] border border-dashed border-strong px-4 py-3 text-[13px] text-ink-secondary">
                        <span className="flex-1 truncate">Dismissed: {d.title}</span>
                        {canChange && (
                          <form action={restoreAlternative}>{hidden(k)}<Submit busy="Bringing back…" className="btn-quiet">Bring it back</Submit></form>
                        )}
                      </li>
                    );
                  }
                  return (
                    <li key={k.id} id={`c-${k.id}`} data-candidate={k.id} data-origin={d.origin} data-decision={k.decision}
                      className={`rounded-[20px] border bg-surface shadow-card overflow-hidden ${k.decision === "accepted" ? "border-strong" : "border-hairline"}`}>
                      <div className="grid grid-cols-[136px_minmax(0,1fr)] gap-4 p-3">
                        <div className="relative aspect-square rounded-[14px] bg-matte overflow-hidden">
                          {image && stored ? (
                            <Image src={image} alt="" fill sizes="136px" className="object-contain p-3 mix-blend-multiply" />
                          ) : image ? (
                            // The shop's own photo, shown from the shop until Accept copies it into the studio's storage.
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" className="absolute inset-0 h-full w-full object-contain p-3 mix-blend-multiply" />
                          ) : (
                            <span className="absolute inset-0 grid place-items-center p-3 text-center font-display italic text-[14px] text-ink-muted">No photo</span>
                          )}
                        </div>
                        <div className="min-w-0 py-1">
                          <p className="eyebrow" data-origin-label>{where}</p>
                          <h3 className="mt-1.5 font-display text-[20px] leading-[1.15]" data-candidate-title>{d.title}</h3>
                          <p className="mt-0.5 text-[13px] text-ink-secondary truncate">
                            {d.brand ? `by ${d.brand}` : "Brand not stated"}
                            {checks.includes("brand") && <span className="ml-1.5 pill pill-yellow">Check</span>}
                          </p>
                          <p className="mt-2 text-[14px]" data-price>
                            {d.publicPrice ? <><span className="num">{formatMoney(d.publicPrice, d.currency ?? c.price?.currency ?? "EUR")}</span> <span className="text-[12px] text-ink-muted">retail</span></> : <span className="text-ink-muted">Price not stated</span>}
                            {d.publicPrice && checks.includes("publicPrice") && <span className="ml-1.5 pill pill-yellow">Check</span>}
                            {note && <span className="block text-[12px] text-ink-muted" data-band-note>{note}</span>}
                          </p>
                        </div>
                      </div>
                      <dl className="px-4 pb-1 space-y-1 text-[13px]">
                        {facts.map(([label, value, field]) => (
                          <div key={label} className="grid grid-cols-[84px_minmax(0,1fr)] gap-2">
                            <dt className="text-ink-muted">{label}</dt>
                            <dd>{value ?? <span className="text-ink-muted">Not stated</span>}{checks.includes(field) && <span className="ml-1.5 pill pill-yellow" title={`Check the ${FIELD_LABEL[field].toLowerCase()}`}>Check</span>}</dd>
                          </div>
                        ))}
                      </dl>
                      {d.rationale && (
                        <p className="mx-4 mt-3 rounded-[12px] bg-subtle px-3 py-2.5 text-[13px] leading-relaxed" data-rationale>
                          <span className="block text-[11px] uppercase tracking-[0.14em] text-ink-muted mb-1">Why it fits</span>{d.rationale}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-2 px-4 py-3.5 mt-2 border-t border-hairline">
                        {k.decision === "accepted" ? (
                          <>
                            <span className="pill pill-green" data-accepted>Added</span>
                            <span className="text-[13px] text-ink-secondary flex-1 min-w-0 truncate">
                              {areasOf(k.acceptedLinkId).length ? `In ${areasOf(k.acceptedLinkId).join(", ")}, beside the original` : "In the project, not in an area yet"}
                            </span>
                            {k.acceptedCardId && <Link href={`/app/library/${k.acceptedCardId}`} className="btn-quiet">Open the card</Link>}
                          </>
                        ) : (
                          <>
                            {canAccept && (
                              <form action={acceptAlternative}>{hidden(k)}<Submit busy={d.origin === "library" ? "Adding it…" : "Reading the page and adding it…"} className="btn-primary">Accept</Submit></form>
                            )}
                            {canChange && (
                              <form action={dismissAlternative}>{hidden(k)}<Submit busy="Dismissing…" className="btn-quiet">Dismiss</Submit></form>
                            )}
                            {!canAccept && open && <span className="text-[12px] text-ink-muted">Accepting needs the approve permission for products.</span>}
                          </>
                        )}
                        {d.sourceUrl && d.origin !== "library" && (
                          <a href={d.sourceUrl} target="_blank" rel="noopener noreferrer" className="ml-auto text-[12px] text-ink-muted underline underline-offset-4 hover:text-ink" data-source-link>
                            See the page{host ? ` on ${host}` : ""}
                          </a>
                        )}
                        {d.origin === "library" && d.libraryCardId && (
                          <Link href={`/app/library/${d.libraryCardId}`} className="ml-auto text-[12px] text-ink-muted underline underline-offset-4 hover:text-ink">Open it in the library</Link>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>

              <p className="text-[12px] text-ink-muted">
                Started by {tray.by ?? "someone in the studio"}, <LocalTime iso={tray.t.createdAt.toISOString()} />.
                {" "}Nothing here is saved as a product until you accept it{pending ? `; ${plural(pending, "proposal waits", "proposals wait")} for you` : ""}.
              </p>
            </>
          )}
        </div>

        <div className="sticky bottom-0 bg-surface/95 backdrop-blur px-6 py-4 border-t border-hairline flex flex-wrap items-center gap-2">
          {canChange && original && state !== "searching" && (
            <form action={findAlternatives}>
              <input type="hidden" name="projectId" value={p.id} />
              <input type="hidden" name="linkId" value={original.id} />
              <input type="hidden" name="again" value={tray.t.id} />
              {backParam && <input type="hidden" name="back" value={backParam} />}
              <Submit busy="Starting…" className="btn-quiet">Search again</Submit>
            </form>
          )}
          <Link href={`/app/projects/${p.id}/alternatives`} className="text-[12px] text-ink-muted underline underline-offset-4 hover:text-ink">Earlier searches</Link>
          <form action={closeTray} className="ml-auto">
            <input type="hidden" name="projectId" value={p.id} />
            <input type="hidden" name="trayId" value={tray.t.id} />
            {backParam && <input type="hidden" name="back" value={backParam} />}
            <Submit busy="Closing…" className="btn-primary">Done</Submit>
          </form>
        </div>
      </aside>
      <EscapeToClose href={back} focusId="tray-title" />
      {state === "searching" && <AutoRefresh seconds={3} forMinutes={6} />}
    </div>
  );
}
