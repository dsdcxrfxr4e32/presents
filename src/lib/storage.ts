import "server-only";
import { del, put } from "@vercel/blob";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Stores an image in Vercel Blob under the spec 7.3 path and returns its public, unguessable URL.
 * Local development without a Blob token writes to public/_dev-blob instead (gitignored).
 */
export async function storeImage(pathname: string, bytes: Uint8Array, contentType: string): Promise<string> {
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const blob = await put(pathname, Buffer.from(bytes), { access: "public", addRandomSuffix: true, contentType });
    return blob.url;
  }
  if (process.env.VERCEL === "1") throw new Error("Blob storage is not configured (BLOB_READ_WRITE_TOKEN)");
  const file = path.join(process.cwd(), "public", "_dev-blob", pathname);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, bytes);
  return `/_dev-blob/${pathname}`;
}

/** Removes a file this app stored, when a newer one replaces it. A failure only leaves an unused file behind. */
export async function removeStored(url: string) {
  try {
    if (process.env.BLOB_READ_WRITE_TOKEN && /^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\//i.test(url)) await del(url);
    else if (process.env.VERCEL !== "1" && url.startsWith("/_dev-blob/") && !url.includes("..")) await unlink(path.join(process.cwd(), "public", url));
  } catch (e) {
    console.error("could not remove stored file", e instanceof Error ? e.message : e);
  }
}
