import type { CheckField } from "./fields";

/** What the capture step hands to the review form. Nothing is saved until the designer presses Save. */
export type CaptureDraft = {
  sourceUrl: string | null;
  title: string;
  brand: string;
  skuCode: string;
  description: string;
  dimensionsText: string;
  materialsText: string;
  finishSpecText: string;
  publicPrice: string;
  currency: string;
  selectionGroupId: string;
  styleTags: string;
  needsCheck: Partial<Record<CheckField, boolean>>;
  imageCandidates: string[];
  selectedImages: string[];
  supplier: { id: string | null; name: string; website: string | null } | null;
  aiExtracted: boolean;
  /** The model that filled the card, kept in the activity log. Empty for a blank card. */
  aiModel: string;
};

export type CaptureResult =
  /** `unread` names a shop that turned our reader away: the draft then holds only what the link itself says. */
  | { ok: true; draft: CaptureDraft; unread?: string }
  | { ok: false; error: string; offerScreenshot: boolean };

export type SaveState = { error?: string } | undefined;
