/**
 * Rules for a supplier's quote file that the browser and the server share (spec 4.6, 7.3, OD-13).
 * Files go straight from the browser to Blob storage, so they can be larger than a request to this app allows.
 */
import { storageName } from "./document-files";

/** OD-13: a supplier's PDF or photo can be up to 25 MB. */
export const QUOTE_FILE_MAX = 25 * 1024 * 1024;
/** From this size a file goes up in parts, so a dropped connection only repeats one part. */
export const QUOTE_MULTIPART_FROM = 16 * 1024 * 1024;
export const QUOTE_FILE_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export type QuoteFileType = (typeof QUOTE_FILE_TYPES)[number];
export const QUOTE_FILE_ACCEPT = "application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png";

/** The file's type, from what the browser says or, when it says nothing, from its name. Null when it isn't one we take. */
export function quoteFileType(file: { type: string; name: string }): QuoteFileType | null {
  if ((QUOTE_FILE_TYPES as readonly string[]).includes(file.type)) return file.type as QuoteFileType;
  if (file.type) return null;
  const ext = file.name.toLowerCase().split(".").pop();
  return ext === "pdf" ? "application/pdf" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "png" ? "image/png" : null;
}

/** Spec 7.3: firms/{firm}/projects/{project}/quotes/{quote}/{name}. */
export const quoteFilePrefix = (firmId: string, projectId: string, quoteId: string) => `firms/${firmId}/projects/${projectId}/quotes/${quoteId}/`;
export const quoteFilePath = (prefix: string, name: string) => `${prefix}${storageName(name)}`;

/** What the person reads when a quote file is refused. */
export const QUOTE_FILE_ERRORS = {
  type: "Attach a PDF, JPEG or PNG file.",
  too_big: "The file is larger than 25 MB. Attach a smaller PDF or photo.",
  empty: "That file is empty.",
  failed: "The file didn't upload. Check your connection and try again.",
} as const;

export function checkQuoteFile(file: File): keyof typeof QUOTE_FILE_ERRORS | null {
  if (!quoteFileType(file)) return "type";
  if (file.size === 0) return "empty";
  if (file.size > QUOTE_FILE_MAX) return "too_big";
  return null;
}

/** Short name for a stored file: "…/price-list-Ab12.pdf" reads "price-list.pdf". */
export function quoteFileLabel(url: string): string {
  const last = decodeURIComponent(url.split("?")[0].split("/").pop() ?? "");
  const m = /^(.*?)(?:-[A-Za-z0-9]{21,32})?(\.[a-z0-9]{2,5})$/.exec(last);
  if (!m) return last || "quote file";
  // Older files were all called quote.{ext}.
  return `${m[1] || "quote"}${m[2]}`;
}
