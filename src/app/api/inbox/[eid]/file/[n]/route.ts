import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { isBlobUrl, isDevBlobPath } from "@/lib/blob";
import { disposition, PRIVATE_FILE_HEADERS } from "@/lib/file-response";
import { QUOTE_FILE_TYPES } from "@/lib/quote-files";
import { getSession } from "@/lib/session";

const notFound = () => new NextResponse("Not found", { status: 404, headers: PRIVATE_FILE_HEADERS });

/** A file from a supplier's email reply, for the studio's team only. The stored address never reaches the browser. */
export async function GET(req: Request, { params }: { params: Promise<{ eid: string; n: string }> }) {
  const { eid, n } = await params;
  if (!z.string().uuid().safeParse(eid).success || !/^\d{1,2}$/.test(n)) return notFound();
  const s = await getSession();
  if (!s) return notFound();
  const perms = await getPermissions(s);
  if (!perms.quotes.canView && !perms.rfq.canView) return notFound();
  const file = await withTenantContext(s.firm.id, async (tx) => {
    const [m] = await tx.select({ files: schema.inboundEmails.attachmentBlobUrls }).from(schema.inboundEmails).where(eq(schema.inboundEmails.id, eid)).limit(1);
    return m?.files[Number(n)] ?? null;
  });
  if (!file?.url || file.skipped) return notFound();

  let body: BodyInit;
  let length: string | null = null;
  if (isDevBlobPath(file.url)) {
    const bytes = await readFile(path.join(process.cwd(), "public", file.url)).catch(() => null);
    if (!bytes) return notFound();
    body = new Uint8Array(bytes);
  } else if (isBlobUrl(file.url)) {
    const started = new AbortController();
    const timer = setTimeout(() => started.abort(), 20_000);
    let res: Response;
    try {
      res = await fetch(file.url, { cache: "no-store", signal: AbortSignal.any([started.signal, req.signal]) });
    } catch {
      return notFound();
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok || !res.body) return notFound();
    body = res.body;
    length = res.headers.get("content-length");
  } else {
    return notFound();
  }
  const viewable = (QUOTE_FILE_TYPES as readonly string[]).includes(file.mime);
  const headers: Record<string, string> = {
    ...PRIVATE_FILE_HEADERS,
    "Content-Type": viewable ? file.mime : "application/octet-stream",
    "Content-Disposition": disposition(viewable ? "inline" : "attachment", file.filename || "attachment"),
  };
  if (length && /^\d+$/.test(length)) headers["Content-Length"] = length;
  return new NextResponse(body, { headers });
}
