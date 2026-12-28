export const MODULES = ["capture", "zones", "quotes", "rfq", "presentations", "boq", "tracking", "documents"] as const;
export type Module = (typeof MODULES)[number];

export const ACTIONS = ["canView", "canCreate", "canEdit", "canDelete", "canApprove", "canSendExternal", "canExport"] as const;
export type Action = (typeof ACTIONS)[number];

export const MODULE_LABELS: Record<Module, string> = {
  capture: "Product capture", zones: "Areas", quotes: "Quotes", rfq: "RFQs",
  presentations: "Client links", boq: "Ready to order", tracking: "Tracking", documents: "Documents",
};
export const ACTION_LABELS: Record<Action, string> = {
  canView: "View", canCreate: "Create", canEdit: "Edit", canDelete: "Delete",
  canApprove: "Approve", canSendExternal: "Send", canExport: "Export",
};

/** Which actions exist per module (spec 5.2 matrix; N/A cells are omitted). */
export const MODULE_ACTIONS: Record<Module, Action[]> = {
  capture: ["canView", "canCreate", "canEdit", "canDelete", "canApprove"],
  zones: ["canView", "canCreate", "canEdit", "canDelete"],
  quotes: ["canView", "canCreate", "canEdit", "canDelete", "canApprove", "canExport"],
  rfq: ["canView", "canCreate", "canEdit", "canDelete", "canSendExternal"],
  presentations: ["canView", "canCreate", "canEdit", "canDelete", "canSendExternal", "canExport"],
  boq: ["canView", "canCreate", "canEdit", "canDelete", "canApprove", "canExport"],
  tracking: ["canView", "canEdit", "canExport"],
  documents: ["canView", "canCreate", "canEdit", "canDelete", "canExport"],
};

/** Default notification events per module, all in-app, created at onboarding (spec 2.6.9). */
export const DEFAULT_NOTIFICATION_EVENTS: Array<[Module, string]> = [
  ["quotes", "quote.arrived"], ["quotes", "quote.price_changed"],
  ["presentations", "presentation.item_approved"], ["presentations", "presentation.item_rejected"], ["presentations", "presentation.item_cleared"],
  ["presentations", "presentation.client_commented"], ["presentations", "presentation.submitted"],
  ["boq", "boq.promoted_final"], ["tracking", "tracking.item_shipped"],
];
