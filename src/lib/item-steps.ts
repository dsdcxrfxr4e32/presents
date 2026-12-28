import type { Formula } from "./money";
import { TRACKING_LABEL, type Tracking } from "./tracking-labels";

/**
 * The step a product has reached in a project, and what it waits for. Shared by the server, which works it out,
 * and the board, which shows it on every product.
 */
export const STEPS = ["none", "asked", "cost_in", "priced", "with_client", "client_yes", "client_price", "client_cheaper", "client_no", "approved", "ordered", "in_production", "in_transit", "delivered", "issue"] as const;
export type Step = (typeof STEPS)[number];

/**
 * What a client says about a piece, in the words studios hear (founder, 22 Dec 2026): "Let's get this", "I like it,
 * but I'm not sure about the price", "Find something similar but cheaper", or no.
 */
export const CLIENT_ANSWERS = ["yes", "price", "cheaper", "no"] as const;
export type ClientAnswer = (typeof CLIENT_ANSWERS)[number];
export const ANSWER_KIND: Record<ClientAnswer, string> = { yes: "client_yes", price: "client_price", cheaper: "client_cheaper", no: "client_no" };
export const answerOfKind = (kind: string): ClientAnswer => (kind === "client_yes" ? "yes" : kind === "client_price" ? "price" : kind === "client_cheaper" ? "cheaper" : "no");
/** As the studio reads it on a product. */
export const ANSWER_SAID: Record<ClientAnswer, string> = { yes: "yes", price: "likes it, unsure about the price", cheaper: "wants something similar but cheaper", no: "no" };
/** As the client taps it on their page. */
export const ANSWER_TAP: Record<ClientAnswer, string> = { yes: "Yes", price: "I like it, but the price", cheaper: "Something similar, cheaper", no: "No" };
export const ANSWER_TONE: Record<ClientAnswer, "green" | "yellow" | "red"> = { yes: "green", price: "yellow", cheaper: "yellow", no: "red" };

export type ClientFlag = { answer: ClientAnswer; at: string; via: "link" | "studio"; by: string };
export type SupplierFlag = { name: string; price: string | null; currency: string; lead: string | null; answers: number };

/** The supplier's quote for a product: asked for or not, in or not, and the day of each. `appAsked` and `appReceived`: that day was recorded by presents itself, so it is not changed by hand. */
export type QuoteFlag = {
  state: "none" | "asked" | "received" | "rejected" | "unneeded" | "unavailable"; askedOn: string | null; receivedOn: string | null; appAsked: boolean; appReceived: boolean;
  /** The supplier's own words when they cannot supply it. */
  why?: string | null;
  /** The request still waiting for an answer, when presents sent it: the list offers "Send a reminder" for it. */
  rfqId?: string | null;
  /** The day the price in use stops being valid, when the supplier gave one. */
  validUntil?: string | null;
};

export type Standing = {
  /** `approved` is the studio's own yes, shown as "Ready to order". `withClient`: still in front of the client, with no answer yet. */
  step: Step; approved: boolean; withClient: boolean; tracking: Tracking;
  /** The newest answer from the client, whoever recorded it. A flag only: the studio decides what follows. */
  client: ClientFlag | null;
  /** The supplier's price in use (or the newest one), with how many suppliers have answered. */
  supplier: SupplierFlag | null;
  quote: QuoteFlag;
  /** A supplier's quote that came in and waits for a person to accept it (founder, 28 Dec 2026). The newest one. */
  waiting: { quoteId: string; supplier: string; price: string | null; currency: string; products: number; lead: string | null; finish: string } | null;
  /** What the studio pays per unit, when the person may see supplier prices. */
  cost: string | null;
  clientPrice: string | null; currency: string;
  pricing: { formula: Formula; value: string | null };
  /** What the supplier price was before a higher one was accepted on a product the client had agreed to. */
  costWas?: string | null;
  /** How many were on the line when it was ordered, when the number changed since. */
  orderedQty?: string | null;
};

export function stepOf(x: { tracking: Tracking; approved: boolean; client: ClientAnswer | null; withClient: boolean; priced: boolean; hasCost: boolean; asked: boolean }): Step {
  if (x.tracking !== "not_ordered") return x.tracking;
  if (x.approved) return "approved";
  if (x.withClient) return "with_client";
  if (x.client) return ANSWER_KIND[x.client] as Step;
  if (x.priced) return "priced";
  if (x.hasCost) return "cost_in";
  if (x.asked) return "asked";
  return "none";
}

/** The few words on a product's tile. */
export const STEP_LABEL: Record<Step, string> = {
  none: "No price yet", asked: "Waiting for price", cost_in: "Price in", priced: "Priced", with_client: "Approval Pending",
  // The same words as the list's "Client feedback" pill (founder, 24 Dec 2026): one word for one thing on canvas and list.
  client_yes: "Client Approved", client_price: "Wants changes", client_cheaper: "Wants changes", client_no: "Client Rejected", approved: "Ready to order",
  ordered: TRACKING_LABEL.ordered, in_production: TRACKING_LABEL.in_production, in_transit: TRACKING_LABEL.in_transit,
  delivered: TRACKING_LABEL.delivered, issue: TRACKING_LABEL.issue,
};

/** What the product waits for, in a sentence. */
export const STEP_NEXT: Record<Step, string> = {
  none: "Ask a supplier for a price, or set the client's price yourself.",
  asked: "Waiting for the supplier price.",
  cost_in: "The supplier price is in. Set the client price.",
  priced: "It has a client price. Show it to the client when you are ready.",
  with_client: "Waiting for the client's answer.",
  client_yes: "The client said yes. Mark it ready to order.",
  client_price: "The client likes it but is unsure about the price. Talk it through, or offer something cheaper.",
  client_cheaper: "The client asked for something similar but cheaper. Look for alternatives and show them.",
  client_no: "The client said no. Set it aside, or offer something else.",
  approved: "Ready to order. Order it from the checkout in the list.",
  ordered: "Ordered. Waiting for the supplier to ship.",
  in_production: "In production at the supplier.",
  in_transit: "On its way.",
  delivered: "Delivered.",
  issue: "There is a problem with this order. See Tracking.",
};

export const STEP_PILL: Record<Step, string> = {
  none: "pill-neutral", asked: "pill-yellow", cost_in: "pill-yellow", priced: "pill-neutral", with_client: "pill-waiting",
  client_yes: "pill-approved", client_price: "pill-yellow", client_cheaper: "pill-yellow", client_no: "pill-rejected", approved: "pill-approved",
  ordered: "pill-yellow", in_production: "pill-yellow", in_transit: "pill-yellow", delivered: "pill-green", issue: "pill-red",
};
