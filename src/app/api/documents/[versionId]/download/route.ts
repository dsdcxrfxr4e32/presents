import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { isInlineType } from "@/lib/document-files";
import { isBlobUrl } from "@/lib/documents";
import { getSession } from "@/lib/session";

const PRIVATE = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
const notFound = () => new NextResponse("Not found", { status: 404, headers: PRIVATE });

/** RFC 6266: a plain-ASCII name for old browsers and the exact name, Greek included, for the rest. */
function disposition(kind: "inline" | "attachment", filename: string) {
  const ascii = filename.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_") || "file";
  const exact = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${exact}`;
}

/**
 * One version of a project document, for the studio's team only (spec 7.3). The stored address never
 * reaches the browser. ?inline=1 shows a PDF or picture in the browser, which View allows; any other
 * request is a download of the original file, which needs Export (spec 5.2).
 */
export async function GET(req: Request, { params }: { params: Promise<{ versionId: string }> }) {
  const { versionId } = await params;
  if (!z.string().uuid().safeParse(versionId).success) return notFound();
  const s = await getSession();
  if (!s) return notFound();
  const perms = await getPermissions(s);
  if (!perms.documents.canView) return notFound();

  const v = await withTenantContext(s.firm.id, async (tx) => {
    const [row] = await tx.select({ url: schema.documentVersions.blobUrl, filename: schema.documentVersions.filename, mime: schema.documentVersions.mimeType })
      .from(schema.documentVersions).where(eq(schema.documentVersions.id, versionId)).limit(1);
    return row ?? null;
  });
  if (!v || !isBlobUrl(v.url)) return notFound();

  const inline = new URL(req.url).searchParams.get("inline") === "1" && isInlineType(v.mime);
  if (!inline && !perms.documents.canExport) {
    return new NextResponse("You don't have permission to download documents. Ask your admin.", {
      status: 403, headers: { ...PRIVATE, "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  // A time limit for the answer to start only: a large file may take a while to reach the person.
  const started = new AbortController();
  const timer = setTimeout(() => started.abort(), 20_000);
  let res: Response;
  try {
    res = await fetch(v.url, { cache: "no-store", signal: AbortSignal.any([started.signal, req.signal]) });
  } catch {
    return notFound();
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok || !res.body) return notFound();

  const headers: Record<string, string> = {
    ...PRIVATE,
    "Content-Type": inline ? v.mime : "application/octet-stream",
    "Content-Disposition": disposition(inline ? "inline" : "attachment", v.filename),
  };
  const length = res.headers.get("content-length");
  if (length && /^\d+$/.test(length)) headers["Content-Length"] = length;
  return new NextResponse(res.body, { headers });
}
