"use client";
import type { Item } from "@/lib/board-geometry";
import { ANSWER_SAID, ANSWER_TONE, STEP_LABEL, STEP_NEXT, STEP_PILL, type ClientFlag, type Step, type SupplierFlag } from "@/lib/item-steps";
import { TRACKING_LABEL, TRACKING_PILL, type Tracking } from "@/lib/tracking-labels";
import { formatMoney } from "@/lib/money";

/** A product added a moment ago has no standing from the server yet: it is priced when it brought a price, new otherwise. */
export const stepOfItem = (it: Item): Step => it.standing?.step ?? (it.clientPrice ? "priced" : "none");

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** "Client: yes, 22 Dec" and who recorded it when it wasn't the client on a link. */
export const clientFlagText = (f: ClientFlag) => `Client: ${ANSWER_SAID[f.answer]}, ${day(f.at)}${f.via === "studio" ? `, recorded by ${f.by}` : ", on a link"}`;
/** "Supplier: €4,000.00, 10 weeks". The price shows only to people who may see supplier prices. */
export const supplierFlagText = (f: SupplierFlag) =>
  `${f.name}: ${[f.price ? formatMoney(f.price, f.currency) : null, f.lead].filter(Boolean).join(", ") || "answered"}${f.answers > 1 ? ` (${f.answers} suppliers answered)` : ""}`;

/** Everything about where a product stands, for the hover text on its label. */
export function standingTitle(it: Item): string {
  const st = it.standing;
  return [STEP_NEXT[stepOfItem(it)], st?.client ? clientFlagText(st.client) + "." : null, it.clientNote ? `${it.clientNote.by} wrote: "${it.clientNote.body.slice(0, 200)}"` : null, st?.supplier ? supplierFlagText(st.supplier) + "." : null].filter(Boolean).join(" ");
}

/** An approved product says who said yes (founder, 24 Dec 2026): "Client approved" when the client's yes stands behind it, "Approved" when only the studio's does. */
export const stepLabel = (item: Item) => {
  const step = stepOfItem(item);
  return step === "approved" && item.standing?.client?.answer === "yes" ? STEP_LABEL.client_yes : STEP_LABEL[step];
};

export function StepPill({ item }: { item: Item }) {
  const step = stepOfItem(item);
  return <span className={`pill ${STEP_PILL[step]}`} data-step={step} title={standingTitle(item)}>{(step === "approved" || step === "client_yes") && <span aria-hidden>✓</span>}{stepLabel(item)}</span>;
}

/**
 * The list tells where a product stands in three columns, each with its own few words (founder, 24 Dec 2026):
 * the price, the client, the order. A click on one of them narrows the list to the products that stand the same.
 */
export const PRICE_STATUS = { none: "No price yet", asked: "Waiting for supplier", cost_in: "Supplier price in, no client price", priced: "Priced" } as const;
// His words (24 Dec 2026), in the order a product moves through them; "approved" is the studio's own approval with no yes from the client behind it.
export const CLIENT_STATUS = { none: "Not seen yet", sent: "Waiting for approval", yes: "Client approved", changes: "Wants changes", no: "Client rejected", approved: "Approved" } as const;
/** The supplier's quote (founder, 24 Dec 2026): whether it was asked for, whether it came, and when. */
export const QUOTE_STATUS = { none: "Not requested yet", asked: "Pending", received: "Received", unneeded: "Not needed" } as const;
export type QuoteKey = keyof typeof QUOTE_STATUS;
const QUOTE_TONE: Record<QuoteKey, string> = { none: "pill-neutral", asked: "pill-waiting", received: "pill-approved", unneeded: "pill-neutral" };
export const quoteKey = (item: Item): QuoteKey => item.standing?.quote.state ?? "none";
export type PriceKey = keyof typeof PRICE_STATUS;
export type ClientKey = keyof typeof CLIENT_STATUS;
const PRICE_TONE: Record<PriceKey, string> = { none: "pill-neutral", asked: "pill-yellow", cost_in: "pill-yellow", priced: "pill-green" };
const CLIENT_TONE: Record<ClientKey, string> = { none: "pill-neutral", sent: "pill-waiting", yes: "pill-approved", changes: "pill-yellow", no: "pill-rejected", approved: "pill-approved" };

export const priceKey = (item: Item): PriceKey => {
  // The price has its own track: it does not depend on what the client or the order say.
  if (item.clientPrice) return "priced";
  if (item.standing?.cost) return "cost_in";
  return stepOfItem(item) === "asked" ? "asked" : "none";
};
export const clientKey = (item: Item): ClientKey => {
  const st = item.standing, said = st?.client?.answer ?? null;
  return st?.approved ? (said === "yes" ? "yes" : "approved") : st?.step === "with_client" ? "sent" : said === "yes" ? "yes" : said === "no" ? "no" : said ? "changes" : "none";
};
export const orderKey = (item: Item): Tracking => item.standing?.tracking ?? "not_ordered";

type Pick = { item: Item; on?: boolean; onPick?: () => void };
function StatusPill({ className, text, check, on, onPick, attrs, title }: { className: string; text: string; check?: boolean; on?: boolean; onPick?: () => void; attrs: Record<string, string>; title?: string }) {
  const body = <>{check && <span aria-hidden>✓</span>}{text}</>;
  if (!onPick) return <span className={className} title={title} {...attrs}>{body}</span>;
  return <button type="button" className={`${className} hover:brightness-95 ${on ? "ring-2 ring-[var(--ink-primary)]" : ""}`} aria-pressed={!!on} onClick={onPick}
    title={on ? "Show every product again" : `Show only: ${text}`} {...attrs}>{body}</button>;
}
export function PriceStatus({ item, on, onPick }: Pick) {
  const k = priceKey(item);
  return <StatusPill className={`pill ${PRICE_TONE[k]}`} text={PRICE_STATUS[k]} on={on} onPick={onPick} attrs={{ "data-price-status": k }} />;
}
export function ClientStatus({ item, on, onPick }: Pick) {
  const k = clientKey(item);
  return <StatusPill className={`pill ${CLIENT_TONE[k]}`} text={CLIENT_STATUS[k]} check={k === "approved" || k === "yes"} on={on} onPick={onPick} attrs={{ "data-client-status": k }}
    title={item.standing?.client ? clientFlagText(item.standing.client) : undefined} />;
}
export function QuoteStatus({ item, on, onPick }: Pick) {
  const k = quoteKey(item);
  return <StatusPill className={`pill ${QUOTE_TONE[k]}`} text={QUOTE_STATUS[k]} check={k === "received"} on={on} onPick={onPick} attrs={{ "data-quote-status": k }} />;
}
export function OrderStatus({ item, on, onPick }: Pick) {
  const t = orderKey(item);
  return <StatusPill className={TRACKING_PILL[t]} text={TRACKING_LABEL[t]} on={on} onPick={onPick} attrs={{ "data-order-status": t }} />;
}

/** The step as plain words, for tight rows. */
export function StepWord({ item }: { item: Item }) {
  const step = stepOfItem(item);
  return <span data-step={step} title={standingTitle(item)}>{stepLabel(item)}</span>;
}

export const FLAG_INK = { green: "text-[var(--pill-green-ink)]", yellow: "text-[var(--pill-yellow-ink)]", red: "text-[var(--pill-red-ink)]" } as const;

export function Flags({ item }: { item: Item }) {
  const st = item.standing;
  if (!st?.client && !st?.supplier) return <span className="text-ink-muted">None yet</span>;
  return (
    <span className="flex flex-col gap-0.5" data-flags>
      {st.client && <span data-flag="client" className={FLAG_INK[ANSWER_TONE[st.client.answer]]}>{clientFlagText(st.client)}</span>}
      {st.supplier && <span data-flag="supplier">{supplierFlagText(st.supplier)}</span>}
    </span>
  );
}
