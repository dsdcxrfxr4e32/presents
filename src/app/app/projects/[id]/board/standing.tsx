"use client";
import type { Item } from "@/lib/board-geometry";
import { ANSWER_SAID, ANSWER_TONE, STEP_LABEL, STEP_NEXT, STEP_PILL, type ClientFlag, type Step, type SupplierFlag } from "@/lib/item-steps";
import { TRACKING_LABEL, TRACKING_PILL } from "@/lib/tracking-labels";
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

/** An approved product says who said yes (founder, 24 Dec 2026): "Approved by the client" when the client's yes stands behind it. */
export const stepLabel = (item: Item) => {
  const step = stepOfItem(item);
  return step === "approved" && item.standing?.client?.answer === "yes" ? "Approved by the client" : STEP_LABEL[step];
};

export function StepPill({ item }: { item: Item }) {
  const step = stepOfItem(item);
  return <span className={`pill ${STEP_PILL[step]}`} data-step={step} title={standingTitle(item)}>{stepLabel(item)}</span>;
}

/**
 * The list tells where a product stands in three columns, each with its own few words (founder, 24 Dec 2026):
 * the price, the client, the order.
 */
export function PriceStatus({ item }: { item: Item }) {
  const step = stepOfItem(item);
  const [text, tone] = step === "asked" ? ["Waiting for supplier", "pill-yellow"] : step === "cost_in" ? ["Supplier's price in", "pill-yellow"]
    : item.clientPrice ? ["Priced", "pill-green"] : ["No price yet", "pill-neutral"];
  return <span className={`pill ${tone}`} data-price-status>{text}</span>;
}

export function ClientStatus({ item }: { item: Item }) {
  const st = item.standing, said = st?.client?.answer ?? null;
  if (st?.approved) return <span className="pill bg-[#2F7D4F] text-white" data-client-status="approved" title="Approved and on the final list"><span aria-hidden>✓</span>Approved</span>;
  const [key, text, tone] = said === "yes" ? ["yes", "Approved", "pill-green"] : said === "no" ? ["no", "Declined", "pill-red"]
    : said ? ["changes", "Wants changes", "pill-yellow"] : st?.step === "with_client" ? ["sent", "Sent, not seen yet", "pill-yellow"] : ["none", "Not seen yet", "pill-neutral"];
  return <span className={`pill ${tone}`} data-client-status={key} title={st?.client ? clientFlagText(st.client) : undefined}>{text}</span>;
}

export function OrderStatus({ item }: { item: Item }) {
  const t = item.standing?.tracking ?? "not_ordered";
  return <span className={TRACKING_PILL[t]} data-order-status={t}>{TRACKING_LABEL[t]}</span>;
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
