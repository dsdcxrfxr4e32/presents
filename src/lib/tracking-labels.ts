/** The states of an order (spec 4.9), with the words and colours they show as. Safe to use in the browser. */
export const TRACKING = ["not_ordered", "ordered", "in_production", "in_transit", "delivered", "issue"] as const;
export type Tracking = (typeof TRACKING)[number];

export const TRACKING_LABEL: Record<Tracking, string> = {
  not_ordered: "Not ordered", ordered: "Ordered", in_production: "Preparing Shipment", in_transit: "In Transit", delivered: "Shipment Delivered", issue: "Issue",
};
export const TRACKING_PILL: Record<Tracking, string> = {
  not_ordered: "pill pill-neutral", ordered: "pill pill-yellow", in_production: "pill pill-yellow", in_transit: "pill pill-yellow",
  delivered: "pill pill-green", issue: "pill pill-red",
};
