"use client";
import type { Item } from "@/lib/board-geometry";
import { ANSWER_SAID, ANSWER_TONE, STEP_LABEL, STEP_NEXT, STEP_PILL, type ClientFlag, type Step, type SupplierFlag } from "@/lib/item-steps";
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
