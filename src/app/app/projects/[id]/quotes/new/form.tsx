"use client";
import Image from "next/image";
import Link from "next/link";
import { startTransition, useActionState, useState } from "react";
import { CopyButton } from "@/components/copy-button";
import { createRfqs, type RfqResult } from "../actions";
import { requestName, requestNo } from "@/lib/request-name";

type Product = {
  linkId: string; title: string; brand: string | null; sku: string | null; imageUrl: string | null; quantity: string;
  supplierId: string | null; asked: { number: string; supplier: string } | null;
};
type Supplier = { id: string; name: string; email: string | null };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const tile = (on: boolean) => `flex items-start gap-3 rounded-[16px] border p-4 cursor-pointer transition-colors ${on ? "border-[var(--ink-primary)] bg-[var(--bg-surface)]" : "border-[var(--border-hairline)] hover:bg-hover"}`;

export function NewRfqForm({ projectId, products, suppliers, canEmail, chosen: chosenOnBoard = [] }: {
  projectId: string; products: Product[]; suppliers: Supplier[]; canEmail: boolean;
  /** The products chosen on the board, already ticked when the form opens. */
  chosen?: string[];
}) {
  const [state, run, pending] = useActionState<RfqResult | null, FormData>(createRfqs.bind(null, projectId), null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(chosenOnBoard));
  const [supplierOf, setSupplierOf] = useState<Record<string, string>>(() => Object.fromEntries(products.map((p) => [p.linkId, p.supplierId ?? ""])));
  const [qty, setQty] = useState<Record<string, string>>(() => Object.fromEntries(products.map((p) => [p.linkId, String(Number(p.quantity))])));
  // Arriving with products chosen in the list or on the board, the form shows only those (founder, 28 Dec 2026: "I'm gonna make a specific selection ... It gives me the whole list.");
  // "Add other products" brings in the rest of the project.
  const [showAll, setShowAll] = useState(chosenOnBoard.length === 0);
  const cameWith = new Set(chosenOnBoard);
  const [mode, setMode] = useState<"auto_email" | "manual_link">(canEmail ? "auto_email" : "manual_link");
  const [message, setMessage] = useState("");

  if (state?.ok) return <Created projectId={projectId} created={state.created} />;

  const byName = (id: string) => suppliers.find((s) => s.id === id);
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const setMany = (ids: string[], on: boolean) => setPicked((s) => { const n = new Set(s); for (const id of ids) if (on) n.add(id); else n.delete(id); return n; });

  // Products are listed under their own supplier; the ones without one come first, since they need a choice.
  const groups = new Map<string, Product[]>();
  for (const p of products) if (showAll || cameWith.has(p.linkId)) groups.set(p.supplierId ?? "", [...(groups.get(p.supplierId ?? "") ?? []), p]);
  const ordered = [...groups.entries()].sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : (byName(a)?.name ?? "").localeCompare(byName(b)?.name ?? "")));

  const chosen = products.filter((p) => picked.has(p.linkId));
  const needSupplier = chosen.filter((p) => !supplierOf[p.linkId]);
  const plan = new Map<string, number>();
  for (const p of chosen) if (supplierOf[p.linkId]) plan.set(supplierOf[p.linkId], (plan.get(supplierOf[p.linkId]) ?? 0) + 1);
  const noEmail = mode === "auto_email" ? [...plan.keys()].filter((id) => !byName(id)?.email) : [];

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    startTransition(() => run(fd));
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      {chosen.map((p) => (
        <span key={p.linkId}>
          <input type="hidden" name="link" value={p.linkId} />
          <input type="hidden" name={`supplier:${p.linkId}`} value={supplierOf[p.linkId]} />
          <input type="hidden" name={`qty:${p.linkId}`} value={qty[p.linkId]} />
        </span>
      ))}

      <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
        <div className="p-5 border-b border-hairline flex items-center gap-4">
          <div className="flex-1">
            <h2 className="section-title">Products</h2>
            <p className="text-xs text-ink-muted mt-0.5 num">{showAll ? `${picked.size} of ${products.length} chosen.` : `The ${picked.size} you chose.`} Each supplier gets one request with only their products.</p>
          </div>
          {showAll ? (
            <button type="button" className="btn-quiet border border-hairline" onClick={() => setMany(products.map((p) => p.linkId), picked.size < products.length)}>
              {picked.size < products.length ? "Choose every product" : "Clear"}
            </button>
          ) : products.length > cameWith.size && (
            <button type="button" className="btn-quiet border border-hairline" onClick={() => setShowAll(true)} data-show-all-products>Add other products</button>
          )}
        </div>
        {ordered.map(([sid, list]) => {
          const all = list.every((p) => picked.has(p.linkId));
          return (
            <div key={sid || "none"} className="border-b border-hairline last:border-b-0">
              <div className="px-5 pt-4 pb-2 flex items-baseline gap-3">
                <h3 className="font-display text-[19px] flex-1">{sid ? byName(sid)?.name : "No supplier yet"}</h3>
                <button type="button" className="text-xs text-ink-secondary hover:text-ink underline underline-offset-4" onClick={() => setMany(list.map((p) => p.linkId), !all)}>
                  {all ? "Clear these" : "Choose all of these"}
                </button>
              </div>
              <ul className="px-2 pb-3">
                {list.map((p) => {
                  const on = picked.has(p.linkId);
                  const missing = on && !supplierOf[p.linkId];
                  return (
                    <li key={p.linkId} className="flex flex-wrap items-center gap-3 rounded-[12px] px-3 py-2 hover:bg-hover" data-row={p.linkId}>
                      <label className="flex items-center gap-3 flex-1 min-w-[260px] cursor-pointer">
                        <input type="checkbox" checked={on} onChange={() => toggle(p.linkId)} data-link={p.linkId} className="tick-round" />
                        <span className="relative h-12 w-12 shrink-0 rounded-[8px] bg-matte overflow-hidden">
                          {p.imageUrl && <Image src={p.imageUrl} alt="" fill sizes="96px" className="object-contain p-1 mix-blend-multiply" />}
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-sm truncate">{p.title}</span>
                          <span className="block text-xs text-ink-muted truncate">
                            {[p.brand, p.sku].filter(Boolean).join(" · ") || "No brand or code"}
                            {p.asked ? ` · asked ${p.asked.supplier} in ${requestName(p.asked.number)}` : ""}
                          </span>
                        </span>
                      </label>
                      {on && (
                        <>
                          <label className="flex items-center gap-2 text-xs text-ink-muted">
                            Qty
                            <span className="block w-[76px]">
                              <input className="input num" inputMode="decimal" value={qty[p.linkId]} aria-label={`Quantity for ${p.title}`}
                                onChange={(e) => setQty((q) => ({ ...q, [p.linkId]: e.target.value }))} />
                            </span>
                          </label>
                          <span className="block w-[230px]">
                            <select className={`input ${missing ? "border-[var(--pill-red-ink)]!" : ""}`} value={supplierOf[p.linkId]}
                              aria-label={`Supplier for ${p.title}`} data-supplier-for={p.linkId}
                              onChange={(e) => setSupplierOf((m) => ({ ...m, [p.linkId]: e.target.value }))}>
                              <option value="">Choose a supplier</option>
                              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                            </select>
                          </span>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
        {suppliers.length === 0 && (
          <p className="px-5 pb-5 text-xs text-ink-muted">You have no suppliers yet. <Link href="/app/suppliers" className="underline underline-offset-4">Add your suppliers</Link> first, then come back.</p>
        )}
      </section>

      <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-5 space-y-5">
        <div>
          <h2 className="section-title">How it reaches them</h2>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <label className={`${tile(mode === "auto_email")} ${!canEmail ? "opacity-50 cursor-not-allowed" : ""}`}>
              <input type="radio" name="mode" value="auto_email" checked={mode === "auto_email"} disabled={!canEmail} onChange={() => setMode("auto_email")} className="mt-1 accent-[var(--ink-primary)]" />
              <span><span className="block text-sm">Direct Email by Presents.Design</span>
                <span className="block text-xs text-ink-muted mt-0.5">{canEmail ? "Sent now from your studio's name. Their replies come to your studio's email." : "Your admin hasn't let you email suppliers."}</span></span>
            </label>
            <label className={tile(mode === "manual_link")}>
              <input type="radio" name="mode" value="manual_link" checked={mode === "manual_link"} onChange={() => setMode("manual_link")} className="mt-1 accent-[var(--ink-primary)]" />
              <span><span className="block text-sm">I&apos;ll send the links myself</span>
                <span className="block text-xs text-ink-muted mt-0.5">You get each link and a ready message to paste into your own email.</span></span>
            </label>
          </div>
          {noEmail.length > 0 && (
            <p className="text-xs text-[var(--pill-yellow-ink)] mt-2">
              {noEmail.map((id) => byName(id)?.name).join(", ")} {noEmail.length === 1 ? "has" : "have"} no email address, so you&apos;ll get {noEmail.length === 1 ? "that link" : "those links"} to send yourself.
            </p>
          )}
        </div>
        <label className="block">
          <span className="field-label">Message to the suppliers (optional)</span>
          <textarea className="input min-h-[88px]" name="message" maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)}
            placeholder="For example: delivery to Athens, installation not needed. Please quotation by Friday." />
        </label>
      </section>

      <div className="flex flex-wrap items-center gap-4">
        <button className="btn-primary" disabled={pending || chosen.length === 0 || needSupplier.length > 0}>
          {pending ? "Sending…" : plan.size > 1 ? `Create ${plan.size} requests` : "Create the request"}
        </button>
        <p className="text-xs text-ink-muted" aria-live="polite">
          {needSupplier.length > 0 ? `Choose a supplier for ${plural(needSupplier.length, "product", "products")}.`
            : plan.size > 0 ? [...plan.entries()].map(([id, n]) => `${byName(id)?.name} (${n})`).join(" · ") : ""}
        </p>
      </div>
      {state && !state.ok && <p className="notice" role="alert">{state.error}</p>}
    </form>
  );
}

function Created({ projectId, created }: { projectId: string; created: Extract<RfqResult, { ok: true }>["created"] }) {
  const manual = created.filter((c) => !c.emailed).length;
  return (
    <div className="space-y-6" data-created>
      <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
        <div className="p-5 border-b border-hairline">
          <h2 className="section-title">{created.length === 1 ? "Request created" : `${created.length} requests created`}</h2>
          {manual > 0 && <p className="text-xs text-ink-muted mt-0.5">Links are shown only now. If one gets lost, make a new one from its request&apos;s page.</p>}
        </div>
        <ul className="divide-y divide-[var(--border-hairline)]">
          {created.map((c) => (
            <li key={c.id} className="p-5 space-y-3" data-created-rfq={c.id}>
              <div className="flex items-baseline gap-3">
                <p className="flex-1 text-sm"><span className="text-xs text-ink-muted mr-2">{requestName(c.number)}</span>{c.supplier}</p>
                <Link href={`/app/projects/${projectId}/quotes/requests/${c.id}`} className="text-xs text-ink-secondary hover:text-ink underline underline-offset-4">Open request</Link>
              </div>
              {c.emailed ? (
                <p className="notice notice-ok" data-emailed>Emailed to {c.email}.</p>
              ) : (
                <>
                  <p className="text-xs text-ink-secondary">
                    {c.emailFailed ? "The email didn't go out. Send this link yourself, then mark the request as sent."
                      : "Send this link to the supplier from your own email, then mark the request as sent on its page."}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input readOnly value={c.link} className="input font-mono text-xs flex-1 min-w-[260px]" data-rfq-link onFocus={(e) => e.currentTarget.select()} />
                    <CopyButton text={c.link} />
                    <CopyButton text={`${c.subject}\n\n${c.message}`} label="Copy subject and message" className="btn-quiet border border-hairline min-h-[36px] text-[13px] px-4" />
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      </section>
      <Link href={`/app/projects/${projectId}/quotes`} className="btn-quiet border border-hairline inline-flex">Back to quotations</Link>
    </div>
  );
}
