import "server-only";
import { del, head, list } from "@vercel/blob";
import { isBlobUrl, isDevBlobPath, sniffStored } from "./blob";
import { QUOTE_FILE_MAX, QUOTE_FILE_TYPES, quoteFilePrefix } from "./quote-files";
import { removeStored } from "./storage";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** firms/{firm}/projects/{project}/quotes/{quote}/{name}, as the browser builds it with quoteFilePath. */
const PATH_RE = new RegExp(`^firms/(${UUID})/projects/(${UUID})/quotes/(${UUID})/([A-Za-z0-9][A-Za-z0-9._-]{0,99})$`);

export function parseQuotePath(pathname: string) {
  const m = PATH_RE.exec(pathname);
  if (!m || m[4].includes("..")) return null;
  return { firmId: m[1], projectId: m[2], quoteId: m[3] };
}

export class QuoteFileRefused extends Error {
  constructor(readonly code: "file" | "empty" | "too_big" | "type") { super(code); }
}

export type StoredQuoteFile = { url: string; size: number; contentType: string };

/**
 * Reads back a file the browser says it stored for this quote and checks that it is one: in our Blob store, under
 * this quote's own folder, not empty, not over the limit, and of a type we take. A refused file is removed again.
 */
export async function readQuoteUpload(url: unknown, firmId: string, projectId: string, quoteId: string): Promise<StoredQuoteFile> {
  if (typeof url !== "string" || !isBlobUrl(url)) throw new QuoteFileRefused("file");
  let h: Awaited<ReturnType<typeof head>>;
  try {
    h = await head(url);
  } catch {
    throw new QuoteFileRefused("file");
  }
  if (!h.pathname.startsWith(quoteFilePrefix(firmId, projectId, quoteId))) throw new QuoteFileRefused("file");
  const refuse = async (code: QuoteFileRefused["code"]) => { await discardQuoteFile(h.url, firmId); return new QuoteFileRefused(code); };
  if (h.size <= 0) throw await refuse("empty");
  if (h.size > QUOTE_FILE_MAX) throw await refuse("too_big");
  if (!(QUOTE_FILE_TYPES as readonly string[]).includes(h.contentType)) throw await refuse("type");
  // The browser names the type; the file's first bytes must agree, so it opens as what it says it is.
  let sniffed: Awaited<ReturnType<typeof sniffStored>>;
  try {
    sniffed = await sniffStored(h.url);
  } catch {
    throw new QuoteFileRefused("file");
  }
  if (sniffed !== h.contentType) throw await refuse("type");
  return { url: h.url, size: h.size, contentType: h.contentType };
}

/** Removes a quote file of this studio: a refused upload, or one a newer file replaced. Older files sat elsewhere. */
export async function discardQuoteFile(url: string | null | undefined, firmId: string) {
  if (!url) return;
  try {
    if (isDevBlobPath(url)) return removeStored(url);
    if (!isBlobUrl(url)) return;
    const path = new URL(url).pathname.slice(1);
    if (path.startsWith(`firms/${firmId}/projects/`) && path.includes("/quotes/")) await del(url);
    else if (path.startsWith(`firms/${firmId}/quotes/`)) await del(url);
  } catch (e) {
    console.error("could not remove a quote file", e instanceof Error ? e.message : e);
  }
}

/**
 * After a quote is saved: removes the files in its own folder that it doesn't use, such as a file the AI read before
 * a newer one replaced it. Nothing outside this quote's folder is touched.
 */
export async function tidyQuoteFolder(firmId: string, projectId: string, quoteId: string, keep: string | null | Array<string | null>) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return;
  try {
    const { blobs } = await list({ prefix: quoteFilePrefix(firmId, projectId, quoteId), limit: 100 });
    const stale = blobs.map((b) => b.url).filter((u) => !(Array.isArray(keep) ? keep : [keep]).includes(u));
    if (stale.length) await del(stale);
  } catch (e) {
    console.error("could not tidy a quote's files", e instanceof Error ? e.message : e);
  }
}

export const QUOTE_TOKEN_MINUTES = 30;

/** The limits a browser's permission to store one quote file carries (spec 7.3, OD-13). */
export const quoteTokenOptions = () => ({
  allowedContentTypes: [...QUOTE_FILE_TYPES],
  maximumSizeInBytes: QUOTE_FILE_MAX,
  validUntil: Date.now() + QUOTE_TOKEN_MINUTES * 60_000,
  addRandomSuffix: true,
  allowOverwrite: false,
});
