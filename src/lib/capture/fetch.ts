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

/**
 * Why a fetch failed. "blocked" is an address we refuse to open, or a name that leads nowhere; "challenged" is a
 * shop that answers a server with its robot check where the page should be. We never try to pass one.
 */
export type FetchFailure = "blocked" | "not_found" | "challenged" | "unreachable" | "too_large" | "not_a_page" | "not_an_image";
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

const UNSAFE = new Set(["hostname_unsafe", "redirect_to_unsafe_host", "redirect_not_allowed", "redirect_invalid", "protocol_not_allowed", "host_not_allowed", "invalid_url"]);

/** The message of an error and of what caused it, so the log says more than "fetch failed". */
function why(e: unknown): string {
  const parts: string[] = [];
  for (let x: unknown = e, i = 0; x && i < 4; x = (x as { cause?: unknown }).cause, i++) {
    const { code, message } = x as { code?: unknown; message?: unknown };
    const part = [typeof code === "string" ? code : "", typeof message === "string" ? message : ""].filter(Boolean).join(" ");
    if (part && !parts.includes(part)) parts.push(part);
  }
  return parts.join(" < ").slice(0, 300) || String(e);
}

async function get(url: string, accept: string, timeoutMs: number): Promise<Response> {
  try {
    if (isDevFixture(url)) return await fetch(url, { headers: { ...BROWSER_HEADERS, accept }, signal: AbortSignal.timeout(timeoutMs) });
    return await guardedFetch(url, {
      timeoutMs, headers: { ...BROWSER_HEADERS, accept }, blockedEncodings: ["br"], maxRedirects: 5,
    });
  } catch (e) {
    const cause = (e as { cause?: unknown })?.cause;
    const code = isGuardedFetchError(e) ? e.code : isGuardedFetchError(cause) ? cause.code : "";
    if (UNSAFE.has(code)) throw new CaptureFetchError("blocked", `refused: ${code}`);
    throw new CaptureFetchError("unreachable", why(e));
  }
}

/** A short page that holds a shop's robot check and nothing else. */
const CHALLENGE = /sgcaptcha|challenge-platform|cf-chl|captcha-delivery|px-captcha|_incapsula_|awswaf/i;

/** Fetches a product page as text. Shops that refuse bots surface as "unreachable" so the screenshot path can take over. */
export async function fetchPage(url: string): Promise<{ html: string; finalUrl: string }> {
  const res = await get(url, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", 10_000);
  if (!res.ok) {
    await res.body?.cancel();
    throw new CaptureFetchError(res.status === 404 || res.status === 410 ? "not_found" : "unreachable", `HTTP ${res.status}`);
  }
  // A shop that answers "202 Accepted" to a plain page request is asking a browser to pass its robot check first.
  if (res.status === 202) {
    await res.body?.cancel();
    throw new CaptureFetchError("challenged", "HTTP 202");
  }
  const type = res.headers.get("content-type") ?? "";
  if (type && !/html|xml/i.test(type)) {
    await res.body?.cancel();
    throw new CaptureFetchError("not_a_page", type);
  }
  try {
    const html = await readBodyAsText(res, { maxResponseBytes: PAGE_MAX_BYTES });
    if (html.length < 4000 && CHALLENGE.test(html)) throw new CaptureFetchError("challenged", "robot check page");
    return { html, finalUrl: res.url || url };
  } catch (e) {
    if (e instanceof CaptureFetchError) throw e;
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
