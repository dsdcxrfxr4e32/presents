/**
 * Words and small rules for quote requests and quotes that both the workspace and the supplier's page use.
 * No server code here, so client components can import it.
 */

/** Spec 4.6: the supplier's answer per product, stored as the finish status green / yellow / red. */
export const FINISH = {
  green: { label: "Available", pill: "pill pill-green", hint: "Can supply it as specified" },
  yellow: { label: "Conditional", pill: "pill pill-yellow", hint: "Can supply it with a change or a condition" },
  red: { label: "Unavailable", pill: "pill pill-red", hint: "Can't supply it as specified" },
} as const;
export type Finish = keyof typeof FINISH;
export const FINISHES = ["green", "yellow", "red"] as const;

export const RFQ_STATUS = {
  draft: { label: "Not sent yet", pill: "pill pill-neutral" },
  sent: { label: "Waiting for a reply", pill: "pill pill-yellow" },
  replied: { label: "Answered", pill: "pill pill-green" },
  closed: { label: "Closed", pill: "pill pill-neutral" },
} as const;

export const QUOTE_STATUS = {
  draft_ai_review: { label: "To review", pill: "pill pill-yellow" },
  confirmed: { label: "Confirmed", pill: "pill pill-green" },
  superseded: { label: "Replaced", pill: "pill pill-neutral" },
  rejected: { label: "Declined", pill: "pill pill-red" },
} as const;

/** Products in the project archive (declined or substituted) aren't requested again. */
export const REQUESTABLE = ["dump", "active", "approved"] as const;

export const SOURCE_LABEL = {
  email_ai: "Read from an email",
  supplier_portal: "Sent by the supplier",
  direct_upload: "Uploaded by the team",
  manual_entry: "Entered by the team",
} as const;

/** One requested product as the quote form shows it. */
export type SupplierItem = { id: string; title: string; sku: string | null; imageUrl: string | null; quantity: string; notes: string | null };
/**
 * Fields a person should check because the AI inferred them or couldn't read them (spec 7.4), per requested product
 * id, and "quote" for the quote's own fields. Plain flags, never confidence scores.
 */
export type CheckFields = Record<string, string[]>;
export const LINE_CHECKS = ["price", "lead", "finish"] as const;
export const QUOTE_CHECKS = ["currency", "reference", "validUntil"] as const;
export const CHECK_LABEL: Record<string, string> = {
  price: "price", lead: "lead time", finish: "availability", currency: "currency", reference: "reference", validUntil: "valid until",
};

/** What the quote form starts from when an answer exists already, or when the AI has read their file. */
export type QuoteDraft = {
  currency: string; reference: string; validUntil: string; notes: string; fileName: string | null;
  lines: Record<string, { price: string; lead: string; finish: Finish | ""; note: string }>;
  check?: CheckFields;
  /** A file already stored for this quote, kept unless another one is chosen. */
  fileUrl?: string | null;
};
export type QuoteSaveResult = { ok: true; savedAt: string } | { ok: false; error: string; field?: string; closed?: boolean };

/**
 * Reads a lead time as suppliers write it ("6-8 weeks", "10 days", "3 months", "in stock", "6 εβδομάδες") and
 * returns days, using the longer end of a range. Null when there is no number and unit to go on.
 */
export function parseLeadTime(raw: string): number | null {
  const s = raw.toLowerCase().replace(/,/g, ".").trim();
  if (!s) return null;
  if (/\b(in stock|from stock|ex stock|immediate(ly)?|available now)\b|απόθεμα|αποθεμα|άμεσ|αμεσ/.test(s)) return 0;
  const m = s.match(/(\d+(?:\.\d+)?)(?:\s*(?:-|–|—|to|or|έως|εως|ως|με)\s*(\d+(?:\.\d+)?))?\s*([a-zα-ωάέήίόύώ]+)?/);
  if (!m) return null;
  const n = Math.max(Number(m[1]), m[2] ? Number(m[2]) : 0);
  const unit = m[3] ?? "";
  let per: number | null = null;
  if (/^(d|day|days|working|business|ημ|ημέρ|ημερ|μέρ|μερ)/.test(unit)) per = 1;
  else if (/^(w|wk|wks|week|weeks|εβδ)/.test(unit)) per = 7;
  else if (/^(m|mo|mos|month|months|μήν|μην)/.test(unit)) per = 30;
  if (per == null || !Number.isFinite(n)) return null;
  return Math.min(3650, Math.round(n * per));
}
