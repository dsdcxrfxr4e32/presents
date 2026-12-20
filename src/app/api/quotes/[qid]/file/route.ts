import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { getSession } from "@/lib/session";

/**
 * A supplier's quote file, for the studio's team only (spec 7.3: sensitive files go through an authenticated route).
 * The stored address never reaches the browser, so trade prices in the file stay inside the studio.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ qid: string }> }) {
  const { qid } = await params;
  if (!z.string().uuid().safeParse(qid).success) return new NextResponse("Not found", { status: 404 });
  const s = await getSession();
  if (!s) return new NextResponse("Not found", { status: 404 });
  const perms = await getPermissions(s);
  if (!perms.quotes.canView && !perms.rfq.canView) return new NextResponse("Not found", { status: 404 });
  const url = await withTenantContext(s.firm.id, async (tx) => {
    const [q] = await tx.select({ file: schema.quotes.sourceBlobUrl }).from(schema.quotes).where(eq(schema.quotes.id, qid)).limit(1);
    return q?.file ?? null;
  });
  if (!url) return new NextResponse("Not found", { status: 404 });
  let body: BodyInit;
  if (/^https:\/\//.test(url)) {
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok || !res.body) return new NextResponse("Not found", { status: 404 });
    body = res.body;
  } else if (process.env.VERCEL !== "1" && url.startsWith("/_dev-blob/") && !url.includes("..")) {
    // Local development keeps files under public/_dev-blob instead of Blob storage.
    body = new Uint8Array(await readFile(path.join(process.cwd(), "public", url)).catch(() => Buffer.alloc(0)));
  } else {
    return new NextResponse("Not found", { status: 404 });
  }
  const pdf = url.toLowerCase().split("?")[0].endsWith(".pdf");
  const type = pdf ? "application/pdf" : url.toLowerCase().includes(".png") ? "image/png" : "image/jpeg";
  return new NextResponse(body, {
    headers: {
      "Content-Type": type, "Content-Disposition": `inline; filename="quote.${pdf ? "pdf" : type === "image/png" ? "png" : "jpg"}"`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
    },
  });
}
