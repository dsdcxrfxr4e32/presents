"use client";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import type { Item } from "@/lib/board-geometry";
import { formatMoney } from "@/lib/money";
import { Modal } from "./action-bar";
import { startOrders, type SelectResult } from "./select-actions";
import { CLIENT_STATUS, clientKey } from "./standing";

/**
 * The checkout (founder, 24 Dec 2026: "it's like proceed to checkout"): products marked "Ready to order" gather here,
 * by supplier, with what the studio pays. presents places no order itself: the studio sends it the way it does
 * today, with the text copied from here, and marks it as ordered.
 */

const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const plural = (n: number) => `${n} ${n === 1 ? "product" : "products"}`;
const NO_SUPPLIER = "No supplier yet";
const PLACED_BY: Record<string, string> = { client: "The client orders it", contractor: "The contractor orders it" };

const costOf = (it: Item) => (it.standing?.cost != null ? { price: Number(it.standing.cost), currency: it.standing.supplier?.currency ?? it.currency } : null);
/** Sums per currency; amounts in different currencies are never added together. */
function sums(items: Item[], of: (it: Item) => { price: number; currency: string } | null) {
  const m = new Map<string, number>();
  for (const it of items) { const c = of(it); if (c) m.set(c.currency, (m.get(c.currency) ?? 0) + c.price * Number(it.quantity)); }
  return [...m].map(([cur, v]) => formatMoney(v.toFixed(2), cur)).join(" + ");
}

export const readyToOrder = (it: Item) => Boolean(it.standing?.approved) && it.standing?.tracking === "not_ordered";

/** What is in the basket, at the foot of the list, and the way to the checkout. */
export function CheckoutBar({ projectId, items, seeCost, canOrder, onDone, toast, hidden }: {
  projectId: string; items: Item[]; seeCost: boolean; canOrder: boolean; hidden: boolean;
  onDone: (r: Extract<SelectResult, { ok: true }>) => void; toast: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ready = items.filter(readyToOrder);
  const total = seeCost ? sums(ready, costOf) : "";
  return (
    <>
      {!hidden && ready.length > 0 && (
        <div data-checkout-bar className="absolute left-1/2 -translate-x-1/2 bottom-5 z-30 max-w-[calc(100%-2rem)] rounded-[16px] bg-surface border border-strong shadow-lift pl-5 pr-2.5 py-2.5 flex items-center gap-4 whitespace-nowrap">
          <span className="text-[14px]"><span className="num font-medium">{ready.length}</span> ready to order{total && <span className="num text-ink-secondary"> · {total}</span>}</span>
          <button type="button" className="btn-primary" data-checkout-open onClick={() => setOpen(true)}>Proceed to checkout</button>
        </div>
      )}
      {open && <Checkout projectId={projectId} ready={ready} seeCost={seeCost} canOrder={canOrder} onDone={onDone} toast={toast} onClose={() => setOpen(false)} />}
    </>
  );
}

function Checkout({ projectId, ready, seeCost, canOrder, onDone, toast, onClose }: {
  projectId: string; ready: Item[]; seeCost: boolean; canOrder: boolean;
  onDone: (r: Extract<SelectResult, { ok: true }>) => void; toast: (text: string) => void; onClose: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const groups = new Map<string, Item[]>();
  for (const it of ready) { const n = it.standing?.supplier?.name ?? it.supplierName ?? NO_SUPPLIER; groups.set(n, [...(groups.get(n) ?? []), it]); }
  const bySupplier = [...groups].sort(([a], [b]) => Number(a === NO_SUPPLIER) - Number(b === NO_SUPPLIER) || a.localeCompare(b));

  const order = async (key: string, items: Item[]) => {
    if (busy) return;
    setBusy(key); setError(null);
    const r = await startOrders({ projectId, linkIds: items.map((it) => it.linkId), confirmed: true, today: localDay() })
      .catch((): SelectResult => ({ ok: false, error: "That couldn't be saved. Check your connection and try again." }));
    setBusy(null);
    if (!r.ok) { setError("error" in r ? r.error : r.ask); return; }
    onDone(r);
    toast(`${plural(r.done)} marked as ordered.`);
  };
  /** The order as plain text for an email or WhatsApp. It never names the project or the client. */
  const copy = async (name: string, items: Item[]) => {
    const lines = items.map((it) => { const c = costOf(it); return `${Number(it.quantity)} × ${it.title}${c ? `, ${formatMoney(c.price.toFixed(2), c.currency)} each` : ""}`; });
    const total = sums(items, costOf);
    try {
      await navigator.clipboard.writeText(["Hello,", "", "We would like to order:", "", ...lines, ...(total && items.every(costOf) ? ["", `Total: ${total}`] : []), "", "Please confirm the prices and the delivery date.", "", "Thank you"].join("\n"));
      setCopied(name); window.setTimeout(() => setCopied(null), 2500);
    } catch { toast("The order couldn't be copied. Try again."); }
  };

  return (
    <Modal label="Checkout" onClose={onClose} wide>
      <div data-checkout>
        {ready.length === 0 ? (
          <>
            <h2 className="font-display text-[28px] leading-tight" data-checkout-done>Everything is ordered</h2>
            <p className="mt-1 text-[13px] text-ink-secondary">The Order status column in the list follows each one from here.</p>
            <div className="mt-5 flex justify-end"><button type="button" className="btn-primary" onClick={onClose}>Done</button></div>
          </>
        ) : (
          <>
            <h2 className="font-display text-[28px] leading-tight">Checkout</h2>
            <p className="mt-1 text-[13px] text-ink-secondary">{plural(ready.length)} ready to order. Send each supplier the order, then mark it as ordered.</p>
            <div className="mt-4 max-h-[52vh] overflow-y-auto space-y-3">
              {bySupplier.map(([name, items]) => (
                <section key={name} className="rounded-[14px] border border-hairline p-4" data-checkout-supplier={name}>
                  <div className="flex items-baseline justify-between gap-3">
                    <h3 className="text-[15px] font-medium">{name}</h3>
                    {seeCost && <span className="num text-[14px] font-medium" data-checkout-sum>{sums(items, costOf)}</span>}
                  </div>
                  <ul className="mt-2 divide-y divide-[var(--border-hairline)]">
                    {items.map((it) => {
                      const c = costOf(it), k = clientKey(it);
                      const notes = [seeCost && !c ? "No supplier price yet" : null, k !== "yes" ? `Client: ${CLIENT_STATUS[k].toLowerCase()}` : null, it.orderedBy ? PLACED_BY[it.orderedBy] ?? null : null].filter(Boolean);
                      return (
                        <li key={it.linkId} className="py-2 flex items-center gap-3 text-[13px]" data-checkout-line={it.linkId}>
                          <span className="relative h-11 w-11 shrink-0 rounded-[8px] bg-white border border-hairline overflow-hidden">{it.imageUrl && <Image src={it.imageUrl} alt="" fill sizes="96px" className="object-contain" />}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate"><span className="num">{Number(it.quantity)} ×</span> {it.title}</span>
                            {notes.length > 0 && <span className="block text-[12px] text-[var(--pill-yellow-ink)]" data-checkout-note>{notes.join(" · ")}</span>}
                          </span>
                          {seeCost && c && <span className="num shrink-0">{formatMoney((c.price * Number(it.quantity)).toFixed(2), c.currency)}</span>}
                        </li>
                      );
                    })}
                  </ul>
                  <div className="mt-3 flex justify-end gap-2">
                    <button type="button" className="btn-quiet" data-checkout-copy onClick={() => void copy(name, items)}>{copied === name ? "Copied" : "Copy the order"}</button>
                    {canOrder && <button type="button" className="btn-quiet" data-checkout-order disabled={!!busy} onClick={() => void order(name, items)}>{busy === name ? "Saving…" : "Mark as ordered"}</button>}
                  </div>
                </section>
              ))}
            </div>
            {error && <p role="alert" className="mt-3 text-[13px] text-[var(--pill-red-ink)]" data-checkout-error>{error} <Link href={`/app/projects/${projectId}`} className="underline underline-offset-4">Open the project</Link></p>}
            <div className="mt-5 flex items-center justify-end gap-2">
              {seeCost && <span className="mr-auto text-[14px]">Total <span className="num font-medium" data-checkout-total>{sums(ready, costOf) || "not known yet"}</span></span>}
              <button type="button" className="btn-quiet" onClick={onClose}>Close</button>
              {canOrder && <button type="button" className="btn-primary" data-checkout-all disabled={!!busy} onClick={() => void order("all", ready)}>{busy === "all" ? "Saving…" : "Mark all as ordered"}</button>}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
