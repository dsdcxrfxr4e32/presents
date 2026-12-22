import type { Formula } from "./money";
import { TRACKING_LABEL, type Tracking } from "./tracking-labels";

/**
 * The step a product has reached in a project, and what it waits for. Shared by the server, which works it out,
 * and the board, which shows it on every product.
 */
export const STEPS = ["none", "asked", "cost_in", "priced", "with_client", "client_yes", "client_no", "approved", "ordered", "in_production", "in_transit", "delivered", "issue"] as const;
export type Step = (typeof STEPS)[number];

export type ClientFlag = { answer: "yes" | "no"; at: string; via: "link" | "studio"; by: string };
export type SupplierFlag = { name: string; price: string | null; currency: string; lead: string | null; answers: number };

export type Standing = {
  step: Step; approved: boolean; tracking: Tracking;
  /** The newest answer from the client, whoever recorded it. A flag only: the studio decides what follows. */
  client: ClientFlag | null;
  /** The supplier's price in use (or the newest one), with how many suppliers have answered. */
  supplier: SupplierFlag | null;
  /** What the studio pays per unit, when the person may see supplier prices. */
  cost: string | null;
  clientPrice: string | null; currency: string;
  pricing: { formula: Formula; value: string | null };
};

export function stepOf(x: { tracking: Tracking; approved: boolean; client: "yes" | "no" | null; withClient: boolean; priced: boolean; hasCost: boolean; asked: boolean }): Step {
  if (x.tracking !== "not_ordered") return x.tracking;
  if (x.approved) return "approved";
  if (x.withClient) return "with_client";
  if (x.client) return x.client === "yes" ? "client_yes" : "client_no";
  if (x.priced) return "priced";
  if (x.hasCost) return "cost_in";
  if (x.asked) return "asked";
  return "none";
}

/** The few words on a product's tile. */
export const STEP_LABEL: Record<Step, string> = {
  none: "No price yet", asked: "Waiting for price", cost_in: "Price in", priced: "Priced", with_client: "With the client",
  client_yes: "Client: yes", client_no: "Client: no", approved: "Approved",
  ordered: TRACKING_LABEL.ordered, in_production: TRACKING_LABEL.in_production, in_transit: TRACKING_LABEL.in_transit,
  delivered: TRACKING_LABEL.delivered, issue: TRACKING_LABEL.issue,
};

/** What the product waits for, in a sentence. */
export const STEP_NEXT: Record<Step, string> = {
  none: "Ask a supplier for a price, or set the client's price yourself.",
  asked: "Waiting for the supplier's price.",
  cost_in: "The supplier's price is in. Set the client's price.",
  priced: "It has a client price. Show it to the client when you are ready.",
  with_client: "Waiting for the client's answer.",
  client_yes: "The client said yes. Approve it to put it on the final list.",
  client_no: "The client said no. Set it aside, or offer something else.",
  approved: "Approved and on the final list. Order it when you are ready.",
  ordered: "Ordered. Waiting for the supplier to ship.",
  in_production: "In production at the supplier.",
  in_transit: "On its way.",
  delivered: "Delivered.",
  issue: "There is a problem with this order. See Tracking.",
};

export const STEP_PILL: Record<Step, string> = {
  none: "pill-neutral", asked: "pill-yellow", cost_in: "pill-yellow", priced: "pill-neutral", with_client: "pill-yellow",
  client_yes: "pill-green", client_no: "pill-red", approved: "pill-green",
  ordered: "pill-yellow", in_production: "pill-yellow", in_transit: "pill-yellow", delivered: "pill-green", issue: "pill-red",
};
