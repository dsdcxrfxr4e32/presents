import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { isBlobUrl, isDevBlobPath } from "@/lib/blob";
import { disposition, PRIVATE_FILE_HEADERS } from "@/lib/file-response";
import { QUOTE_FILE_TYPES, quoteFileLabel, quoteFileType } from "@/lib/quote-files";
import { getSession } from "@/lib/session";

const notFound = () => new NextResponse("Not found", { status: 404, headers: PRIVATE_FILE_HEADERS });

/**
 * A supplier's quote file, for the studio's team only (spec 7.3: sensitive files go through an authenticated route).
 * The stored address never reaches the browser, so trade prices in the file stay inside the studio.
 */
export async function GET(req: Request, { params }: { params: Promise<{ qid: string }> }) {
  const { qid } = await params;
  if (!z.string().uuid().safeParse(qid).success) return notFound();
  const s = await getSession();
  if (!s) return notFound();
  const perms = await getPermissions(s);
  if (!perms.quotes.canView && !perms.rfq.canView) return notFound();
  const found = await withTenantContext(s.firm.id, async (tx) => {
    const [q] = await tx.select({ file: schema.quotes.sourceBlobUrl, emailId: schema.quotes.inboundEmailId }).from(schema.quotes).where(eq(schema.quotes.id, qid)).limit(1);
    if (!q?.file) return null;
    // A file that came with an email keeps the name it came with.
    const [m] = q.emailId ? await tx.select({ files: schema.inboundEmails.attachmentBlobUrls }).from(schema.inboundEmails).where(eq(schema.inboundEmails.id, q.emailId)).limit(1) : [];
    return { url: q.file, name: m?.files.find((f) => f.url === q.file)?.filename ?? null };
  });
  if (!found) return notFound();
  const url = found.url;
  const name = found.name || quoteFileLabel(url);
  let body: BodyInit;
  let stored: string | null = null;
  let length: string | null = null;
  if (isDevBlobPath(url)) {
    // Local development keeps files under public/_dev-blob instead of Blob storage.
    const bytes = await readFile(path.join(process.cwd(), "public", url)).catch(() => null);
    if (!bytes) return notFound();
    body = new Uint8Array(bytes);
  } else if (isBlobUrl(url)) {
    const started = new AbortController();
    const timer = setTimeout(() => started.abort(), 20_000);
    let res: Response;
    try {
      res = await fetch(url, { cache: "no-store", signal: AbortSignal.any([started.signal, req.signal]) });
    } catch {
      return notFound();
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok || !res.body) return notFound();
    body = res.body;
    stored = res.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? null;
    length = res.headers.get("content-length");
  } else {
    return notFound();
  }

  // Only the three kinds of quote file open in the browser; anything else is handed over as a download.
  const type = stored && (QUOTE_FILE_TYPES as readonly string[]).includes(stored) ? stored : quoteFileType({ type: "", name });
  const headers: Record<string, string> = {
    ...PRIVATE_FILE_HEADERS,
    "Content-Type": type ?? "application/octet-stream",
    "Content-Disposition": disposition(type ? "inline" : "attachment", name),
  };
  if (length && /^\d+$/.test(length)) headers["Content-Length"] = length;
  return new NextResponse(body, { headers });
}
