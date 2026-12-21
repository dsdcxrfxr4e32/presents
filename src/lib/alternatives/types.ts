import type { CheckField } from "../capture/fields";

/**
 * AI "Find Alternatives" (spec 4.4, 2.6.8). Shared by the search, the review tray page and Accept.
 * Nothing here ever reaches a client page.
 */

/** The price band the search aims for: the original's retail price (else its trade price), plus or minus 25%. */
export type PriceBand = { basis: "public" | "trade"; amount: number; currency: string; min: number; max: number };

/** What the search looks for, read from the original product (spec 4.4 step 2). */
export type Criteria = {
  title: string;
  brand: string | null;
  groupId: string;
  groupName: string;
  description: string | null;
  materials: string | null;
  styleTags: string[];
  dimensions: string | null;
  finish: string | null;
  price: PriceBand | null;
  /** The original's own page, never offered back as its alternative. */
  sourceUrl: string | null;
};

export type TierKey = "library" | "suppliers" | "web";
export type TierState = { state: "waiting" | "looking" | "done" | "skipped" | "failed"; found: number; note?: string };
/** How far the search has got, shown live in the tray. */
export type TrayRun = Record<TierKey, TierState> & { finishedAt?: string };

/** ai_alternative_trays.search_criteria_json */
export type TrayJson = { criteria: Criteria; run: TrayRun };

export type CandidateOrigin = "library" | "supplier_site" | "web";

/** ai_alternative_candidates.candidate_payload (CandidateCardDraft): a proposal only, nothing is saved as a card until Accept. */
export type CandidateDraft = {
  origin: CandidateOrigin;
  /** For a match from the studio's own library: the card it would be copied from. */
  libraryCardId: string | null;
  title: string;
  brand: string | null;
  skuCode: string | null;
  description: string | null;
  dimensionsText: string | null;
  materialsText: string | null;
  finishSpecText: string | null;
  styleTags: string[];
  publicPrice: string | null;
  currency: string | null;
  /** Library: its stored photo. Web: photos found on the shop's page, best first; copied into Blob only on Accept. */
  images: string[];
  sourceUrl: string | null;
  sellerName: string | null;
  /** One sentence for the designer: why it could take the original's place. */
  rationale: string;
  needsHumanCheck: Partial<Record<CheckField, boolean>>;
  /** The model that read the page, for the card's history. */
  aiModel: string | null;
};

export const MAX_CANDIDATES = 3; // OD-20
/** After this long a tray still "searching" has stopped without finishing (the server gave up on it). */
export const SEARCH_STALE_MS = 5 * 60_000;
/** A designer can start at most this many searches an hour, so a stuck button can't run up the AI bill. */
export const SEARCHES_PER_HOUR = 20;

export const TIER_LABEL: Record<TierKey, string> = {
  library: "Your library",
  suppliers: "Your suppliers' websites",
  web: "The open web",
};

export function emptyRun(): TrayRun {
  return { library: { state: "waiting", found: 0 }, suppliers: { state: "waiting", found: 0 }, web: { state: "waiting", found: 0 } };
}
