import "server-only";
import { guardedFetch, readBodyAsText, isGuardedFetchError } from "guarded-fetch";

/**
 * Spec 4.2 / 7.4: one plain, on-demand fetch per capture (10s timeout, 5 MB cap), never a crawler.
 * Every URL here comes from a user or from a vendor page, so it goes through guarded-fetch:
 * private, loopback and metadata addresses are refused at DNS time and on every redirect hop.
 */

const BROWSER_HEADERS = {
  "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "accept-language": "en,el;q=0.8,*;q=0.5",
};
const PAGE_MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_MAX_BYTES = 12 * 1024 * 1024;
export const IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif", "image/gif": "gif",
};

export type FetchFailure = "blocked" | "not_found" | "unreachable" | "too_large" | "not_a_page" | "not_an_image";
export class CaptureFetchError extends Error {
  constructor(public readonly reason: FetchFailure, message: string) {
    super(message);
    this.name = "CaptureFetchError";
  }
}

/**
 * Local end-to-end tests only: the fixture shops run on loopback addresses (host:port, comma separated),
 * which guarded-fetch rightly refuses. Never active on Vercel.
 */
function isDevFixture(url: string): boolean {
  const hosts = process.env.VERCEL === "1" ? [] : (process.env.CAPTURE_DEV_ALLOWED_HOST ?? "").split(",").map((h) => h.trim()).filter(Boolean);
  try { return hosts.includes(new URL(url).host); } catch { return false; }
}

async function get(url: string, accept: string, timeoutMs: number): Promise<Response> {
  if (isDevFixture(url)) return fetch(url, { headers: { ...BROWSER_HEADERS, accept }, signal: AbortSignal.timeout(timeoutMs) });
  try {
    return await guardedFetch(url, {
      timeoutMs, headers: { ...BROWSER_HEADERS, accept }, blockedEncodings: ["br"], maxRedirects: 5,
    });
  } catch (e) {
    const code = isGuardedFetchError(e) ? e.code : isGuardedFetchError((e as { cause?: unknown })?.cause) ? ((e as { cause: { code: string } }).cause.code) : "";
    if (code === "hostname_unsafe" || code === "redirect_to_unsafe_host" || code === "protocol_not_allowed" || code === "host_not_allowed" || code === "invalid_url") {
      throw new CaptureFetchError("blocked", `refused: ${code}`);
    }
    throw new CaptureFetchError("unreachable", e instanceof Error ? e.message : String(e));
  }
}

/** Fetches a product page as text. Shops that refuse bots surface as "unreachable" so the screenshot path can take over. */
export async function fetchPage(url: string): Promise<{ html: string; finalUrl: string }> {
  const res = await get(url, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", 10_000);
  if (!res.ok) {
    await res.body?.cancel();
    throw new CaptureFetchError(res.status === 404 || res.status === 410 ? "not_found" : "unreachable", `HTTP ${res.status}`);
  }
  const type = res.headers.get("content-type") ?? "";
  if (type && !/html|xml/i.test(type)) {
    await res.body?.cancel();
    throw new CaptureFetchError("not_a_page", type);
  }
  try {
    return { html: await readBodyAsText(res, { maxResponseBytes: PAGE_MAX_BYTES }), finalUrl: res.url || url };
  } catch (e) {
    if (isGuardedFetchError(e) && e.code === "response_too_large") throw new CaptureFetchError("too_large", "page over 5 MB");
    throw new CaptureFetchError("unreachable", e instanceof Error ? e.message : String(e));
  }
}

/** Reads a response body into memory, stopping as soon as it passes max bytes. */
async function readBytes(res: Response, max: number): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new CaptureFetchError("too_large", "image over 12 MB");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

/** Downloads one product image once, for re-hosting in Blob (spec 4.2 step 4). */
export async function fetchImage(url: string): Promise<{ bytes: Uint8Array; contentType: string; ext: string }> {
  const res = await get(url, "image/avif,image/webp,image/jpeg,image/png,image/*;q=0.8", 15_000);
  if (!res.ok) {
    await res.body?.cancel();
    throw new CaptureFetchError("unreachable", `HTTP ${res.status}`);
  }
  const contentType = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const ext = IMAGE_TYPES[contentType];
  if (!ext) {
    await res.body?.cancel();
    throw new CaptureFetchError("not_an_image", contentType || "unknown type");
  }
  return { bytes: await readBytes(res, IMAGE_MAX_BYTES), contentType, ext };
}
