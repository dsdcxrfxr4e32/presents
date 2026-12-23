import { productHref } from "@/lib/links";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { getPermissions } from "@/lib/access";
import { linkState, presentationUrl } from "@/lib/presentations";
import { formatMoney } from "@/lib/money";
import { Notice } from "@/components/auth-card";
import { LocalTime } from "@/components/local-time";
import { actOnAnswers, revokeLink } from "../actions";
import { StateLine, StatePill } from "../state";
import { CopyLink } from "./copy-link";

export const metadata = { title: "Presentation · presents.design" };

const OK: Record<string, string> = {
  created: "Presentation created. Copy the link and send it to your client.",
  revoked: "Link revoked. Your client now sees that it is no longer active.",
  nothing: "Nothing to change. Those products have already moved on.",
};
const ERR: Record<string, string> = {
  admin: "Only your studio admin can revoke a client link.",
  permission: "You don't have permission to do that. Ask your studio admin.",
  act: "That couldn't be done. Try again, or do it from the board.",
};
// What the client answered. It is a flag on the product: the studio decides what follows.
const DECISION: Record<string, { cls: string; label: string }> = {
  approved: { cls: "pill pill-green", label: "Yes" },
  rejected: { cls: "pill pill-red", label: "No" },
  pending: { cls: "pill pill-neutral", label: "No answer yet" },
  price: { cls: "pill pill-yellow", label: "Likes it, unsure about the price" },
  cheaper: { cls: "pill pill-yellow", label: "Wants something similar, cheaper" },
};
/** One word for what the client said about a piece: approved, rejected, price, cheaper or pending. */
const saidOf = (i: { clientDecision: string; clientRemark: string | null }) => (i.clientDecision === "pending" && i.clientRemark ? i.clientRemark : i.clientDecision);

export default async function PresentationPage({ params, searchParams }: {
  params: Promise<{ id: string; pid: string }>; searchParams: Promise<{ ok?: string; error?: string; n?: string }>;
}) {
  const { id, pid } = await params;
  const { ok, error, n } = await searchParams;
  if (!z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(pid).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.presentations.canView) {
    return <p className="text-sm text-ink-secondary">Your admin hasn&apos;t given you access to presentations.</p>;
  }

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const killer = alias(schema.users, "killer");
    const [row] = await tx.select({ pres: schema.presentations, by: schema.users.fullName, killedBy: killer.fullName, project: { name: schema.projects.name, code: schema.projects.projectCode } })
      .from(schema.presentations)
      .innerJoin(schema.projects, eq(schema.projects.id, schema.presentations.projectId))
      .innerJoin(schema.users, eq(schema.users.id, schema.presentations.createdBy))
      .leftJoin(killer, eq(killer.id, schema.presentations.killedBy))
      .where(and(eq(schema.presentations.id, pid), eq(schema.presentations.projectId, id))).limit(1);
    if (!row) return null;
    const items = await tx.select().from(schema.presentationItems)
      .where(eq(schema.presentationItems.presentationId, pid)).orderBy(asc(schema.presentationItems.sortOrder));
    const comments = await tx.select().from(schema.cardClientComments)
      .where(eq(schema.cardClientComments.presentationId, pid)).orderBy(asc(schema.cardClientComments.createdAt));
    const L = schema.projectLinks;
    const links = items.length
      ? await tx.select({ id: L.id, status: L.linkStatus }).from(L).where(inArray(L.id, items.map((i) => i.projectLinkId)))
      : [];
    return { ...row, items, comments, links };
  });
  if (!data) notFound();
  const { pres, by, killedBy, project, items, comments, links } = data;
  const statusOf = new Map(links.map((l) => [l.id, l.status]));
  const inPlay = (linkId: string) => statusOf.get(linkId) === "dump" || statusOf.get(linkId) === "active";
  // Still waiting for the studio: a yes not yet approved, a no still on the board.
  const yesOpen = new Set(items.filter((i) => i.clientDecision === "approved" && inPlay(i.projectLinkId)).map((i) => i.projectLinkId)).size;
  const noOpen = new Set(items.filter((i) => i.clientDecision === "rejected" && inPlay(i.projectLinkId)).map((i) => i.projectLinkId)).size;
  const moved = Number(n) || 0;
  const okText = ok === "approved" ? `${moved} ${moved === 1 ? "product" : "products"} approved and on the final list.`
    : ok === "aside" ? `${moved} ${moved === 1 ? "product" : "products"} set aside. Kept in this project's archive.` : ok ? OK[ok] : undefined;
  const state = linkState(pres);
  const url = presentationUrl(s.firm.slug, pres);
  const count = (d: string) => items.filter((i) => saidOf(i) === d).length;

  // Products appear under their first area, as the client sees them.
  const groups: { name: string; items: typeof items }[] = [];
  for (const it of items) {
    const name = it.zoneNames[0] ?? "Other pieces";
    const g = groups.find((x) => x.name === name);
    if (g) g.items.push(it); else groups.push({ name, items: [it] });
  }

  return (
    <div className="max-w-[1040px] space-y-6">
      <div>
        <Link href={`/app/projects/${id}/presentations`} className="text-xs text-ink-muted hover:text-ink">← Presentations</Link>
        <p className="font-mono text-xs text-ink-muted mt-2 mb-1.5">{project.code} · {project.name}</p>
        <div className="flex items-start gap-4">
          <h1 className="page-title flex-1 min-w-0">{pres.title}</h1>
          <StatePill state={state} />
        </div>
        <p className="text-sm text-ink-secondary mt-2">
          Created by {by} on <LocalTime iso={pres.createdAt.toISOString()} withTime={false} />.{" "}
          <StateLine state={state} expiresAt={pres.expiresAt} submittedAt={pres.submittedAt} killedAt={pres.killedAt} />
          {state === "revoked" && killedBy ? ` by ${killedBy}` : ""}.
        </p>
      </div>

      <Notice error={error ? ERR[error] : undefined} ok={okText} />

      <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-5">
        {state === "live" ? (
          <>
            <h2 className="section-title">Client link</h2>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <code data-client-link className="flex-1 min-w-[280px] font-mono text-[13px] rounded-[10px] bg-subtle border border-hairline px-3 py-2 break-all">{url}</code>
              <CopyLink url={url} />
              <a href={url} target="_blank" rel="noreferrer" className="btn-quiet border border-hairline">Open as the client</a>
            </div>
            <p className="text-xs text-ink-muted mt-3">
              Anyone with this link sees these products with their client prices and can answer for your client, so send it only to them.
              Suppliers, trade prices, source links and your own notes never appear on it.
            </p>
            {s.user.role === "admin" && (
              <details className="mt-4">
                <summary className="text-xs text-ink-secondary hover:text-ink cursor-pointer underline underline-offset-4">Revoke this link</summary>
                <form action={revokeLink} className="mt-3 flex flex-wrap items-center gap-3 rounded-[12px] bg-subtle border border-hairline px-4 py-3">
                  <input type="hidden" name="projectId" value={id} /><input type="hidden" name="presentationId" value={pres.id} />
                  <p className="text-sm flex-1 min-w-[240px]">Your client will see that the link is no longer active. A revoked link can&apos;t be opened again.</p>
                  <button className="btn-quiet btn-danger border border-hairline">Revoke the link</button>
                </form>
              </details>
            )}
          </>
        ) : (
          <>
            <h2 className="section-title">The link is closed</h2>
            <p className="text-sm text-ink-secondary mt-2">
              {state === "submitted" ? "Your client sent their choices, so the link closed and their answers below are final."
                : state === "finalized" ? "The project's BOQ became final, so the link closed and the answers below are final."
                : state === "expired" ? "The link reached its closing time. Create a new presentation to ask again."
                : "An admin revoked the link. Create a new presentation to ask again."}
            </p>
          </>
        )}
      </section>

      {(count("approved") > 0 || count("rejected") > 0) && (
        <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-5" data-what-next>
          <h2 className="section-title">What to do with the answers</h2>
          <p className="text-xs text-ink-muted mt-1">An answer is a flag on the product. Nothing moves until you decide.</p>
          <ul className="mt-3 space-y-3 text-sm text-ink-secondary">
            {count("approved") > 0 && (
              <li className="flex flex-wrap items-center gap-3" data-next="yes">
                <span className="flex-1 min-w-[260px]">
                  <span className="num">{count("approved")}</span> with a yes.{" "}
                  {yesOpen > 0 ? <>Approve {yesOpen === 1 ? "it" : "them"} to put {yesOpen === 1 ? "it" : "them"} on the final list, ready to order.</> : "All approved and on the final list."}{" "}
                  {perms.boq.canView && yesOpen === 0 && <Link href={`/app/projects/${id}/boq`} className="underline underline-offset-4 text-ink" data-to-boq>Open the BOQ</Link>}
                </span>
                {yesOpen > 0 && perms.boq.canCreate && (
                  <form action={actOnAnswers}>
                    <input type="hidden" name="projectId" value={id} /><input type="hidden" name="presentationId" value={pres.id} /><input type="hidden" name="what" value="approve" />
                    <button className="btn-primary min-h-[36px] text-[13px] px-4" data-approve-yes><span>Approve the <span className="num">{yesOpen}</span> with a yes</span></button>
                  </form>
                )}
              </li>
            )}
            {count("rejected") > 0 && (
              <li className="flex flex-wrap items-center gap-3" data-next="no">
                <span className="flex-1 min-w-[260px]">
                  <span className="num">{count("rejected")}</span> with a no.{" "}
                  {noOpen > 0 ? <>{noOpen === 1 ? "It stays" : "They stay"} on the board until you set {noOpen === 1 ? "it" : "them"} aside or offer something else.</>
                    : <>Off the board and kept in the project&apos;s archive. <Link href={`/app/projects/${id}/archive`} className="underline underline-offset-4 text-ink" data-to-archive>Open the archive</Link></>}
                </span>
                {noOpen > 0 && perms.capture.canEdit && (
                  <form action={actOnAnswers}>
                    <input type="hidden" name="projectId" value={id} /><input type="hidden" name="presentationId" value={pres.id} /><input type="hidden" name="what" value="aside" />
                    <button className="btn-quiet border border-hairline" data-aside-no><span>Set aside the <span className="num">{noOpen}</span> with a no</span></button>
                  </form>
                )}
              </li>
            )}
          </ul>
          <p className="text-xs text-ink-muted mt-3">To decide product by product, choose them on the <Link href={`/app/projects/${id}/board`} className="underline underline-offset-4 hover:text-ink">board</Link>.</p>
        </section>
      )}

      <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
        <div className="p-5 border-b border-hairline">
          <h2 className="section-title">Answers</h2>
          <p className="text-xs text-ink-muted mt-0.5 num">
            {items.length} {items.length === 1 ? "product" : "products"} · {count("approved")} yes{count("price") ? ` · ${count("price")} unsure about the price` : ""}{count("cheaper") ? ` · ${count("cheaper")} to find cheaper` : ""} · {count("rejected")} no · {count("pending")} without an answer · {comments.length} {comments.length === 1 ? "note" : "notes"}
          </p>
        </div>
        {groups.map((g) => (
          <div key={g.name} className="border-b border-hairline last:border-b-0">
            <h3 className="px-5 pt-4 pb-1 font-display text-[19px]">{g.name}</h3>
            <ul className="divide-y divide-[var(--border-hairline)]">
              {g.items.map((it) => {
                const notes = comments.filter((c) => c.presentationItemId === it.id);
                const d = DECISION[saidOf(it)] ?? DECISION.pending;
                return (
                  <li key={it.id} className="px-5 py-3" data-item={it.id}>
                    <div className="flex items-center gap-4">
                      <span className="relative h-16 w-16 shrink-0 rounded-[10px] bg-matte overflow-hidden">
                        {it.frozenImageBlobUrl && <Image src={it.frozenImageBlobUrl} alt="" fill sizes="128px" className="object-contain p-1 mix-blend-multiply" />}
                      </span>
                      <div className="flex-1 min-w-0">
                        <Link href={productHref(it.productCardId, id, "presentations")} className="font-display text-[18px] leading-snug hover:underline underline-offset-4">{it.frozenTitle}</Link>
                        <p className="text-xs text-ink-muted mt-0.5 num">
                          Quantity {Number(it.frozenQuantity)} · {it.frozenClientPrice ? `${formatMoney(it.frozenClientPrice, it.frozenCurrency)}${it.frozenPriceRoughPct ? ` (rough, ±${Number(it.frozenPriceRoughPct)}%)` : ""}` : "Price on request"}
                          {it.zoneNames.length > 1 ? ` · also in ${it.zoneNames.slice(1).join(", ")}` : ""}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <span className={d.cls} data-decision={it.clientDecision} data-said={saidOf(it)}>{d.label}</span>
                        {it.decidedAt && <p className="text-xs text-ink-muted mt-1"><LocalTime iso={it.decidedAt.toISOString()} /></p>}
                      </div>
                    </div>
                    {notes.length > 0 && (
                      <ol className="mt-3 ml-20 space-y-2">
                        {notes.map((c) => (
                          <li key={c.id} className="rounded-[12px] bg-subtle border border-hairline px-3 py-2">
                            <p className="text-xs text-ink-muted"><span className="text-ink-secondary font-medium">{c.clientAuthorLabel}</span> · <LocalTime iso={c.createdAt.toISOString()} /></p>
                            <p className="text-sm mt-1 whitespace-pre-line break-words">{c.body}</p>
                          </li>
                        ))}
                      </ol>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </section>
    </div>
  );
}
