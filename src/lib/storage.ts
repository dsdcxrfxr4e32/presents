import "server-only";
import { put } from "@vercel/blob";
import { mkdir, writeFile } from "node:fs/promises";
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
