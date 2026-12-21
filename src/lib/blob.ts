import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * True for an address of a file in this app's Blob store. Routes that fetch a stored file fetch only these,
 * so a stored address can never send the server anywhere else.
 */
export function isBlobUrl(url: string): boolean {
  if (/^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\//i.test(url)) return true;
  // Local tests only: a stand-in for the Blob service on this machine.
  const local = process.env.VERCEL !== "1" ? process.env.VERCEL_BLOB_API_URL : undefined;
  return !!local && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(local) && url.startsWith(`${local}/`);
}

/** Local development without Blob keeps files under public/_dev-blob (storeImage). Never on Vercel. */
export const isDevBlobPath = (url: string) => process.env.VERCEL !== "1" && url.startsWith("/_dev-blob/") && !url.includes("..");

export class StoredFileError extends Error {}

/**
 * Reads a file this app stored, up to max bytes, for a step that needs its contents (the AI reading a quote).
 * Anything that isn't one of our stored files, or is larger than max, is refused.
 */
export async function readStoredBytes(url: string, max: number): Promise<Uint8Array> {
  if (isDevBlobPath(url)) {
    const bytes = await readFile(path.join(process.cwd(), "public", url));
    if (bytes.byteLength > max) throw new StoredFileError("too_big");
    return new Uint8Array(bytes);
  }
  if (!isBlobUrl(url)) throw new StoredFileError("not_ours");
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000), cache: "no-store" });
  if (!res.ok || !res.body) throw new StoredFileError(`status ${res.status}`);
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > max) throw new StoredFileError("too_big");
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new StoredFileError("too_big");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

/** What a stored file's first bytes say it is, without fetching the whole file. */
export async function sniffStored(url: string): Promise<ReturnType<typeof sniffQuoteFile>> {
  if (isDevBlobPath(url)) return sniffQuoteFile(new Uint8Array((await readFile(path.join(process.cwd(), "public", url))).subarray(0, 16)));
  if (!isBlobUrl(url)) throw new StoredFileError("not_ours");
  const res = await fetch(url, { headers: { Range: "bytes=0-15" }, cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!res.ok || !res.body) throw new StoredFileError(`status ${res.status}`);
  const reader = res.body.getReader();
  const head = new Uint8Array(16);
  let got = 0;
  while (got < 8) {
    const { done, value } = await reader.read();
    if (done) break;
    const take = value.subarray(0, 16 - got);
    head.set(take, got);
    got += take.byteLength;
  }
  await reader.cancel().catch(() => {});
  return sniffQuoteFile(head.subarray(0, got));
}

/** What a file's first bytes say it is, for the three kinds of quote file. Null for anything else. */
export function sniffQuoteFile(bytes: Uint8Array): "application/pdf" | "image/jpeg" | "image/png" | null {
  const h = Array.from(bytes.slice(0, 8));
  if (h[0] === 0x25 && h[1] === 0x50 && h[2] === 0x44 && h[3] === 0x46) return "application/pdf";
  if (h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return "image/jpeg";
  if (h[0] === 0x89 && h[1] === 0x50 && h[2] === 0x4e && h[3] === 0x47) return "image/png";
  return null;
}
