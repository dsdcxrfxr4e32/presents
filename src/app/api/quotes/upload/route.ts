import { NextResponse } from "next/server";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { eq } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { parseQuotePath, quoteTokenOptions } from "@/lib/quote-storage";
import { getSession } from "@/lib/session";

class Refused extends Error {}

/**
 * Hands the browser a short-lived permission to store one supplier quote file straight in Blob storage (spec 7.3,
 * OD-13: up to 25 MB), under the folder of the quote it belongs to: a new quote, or one still waiting for review.
 * Nothing points at the file until the quote form is saved, which checks it again (src/lib/quote-storage.ts).
 */
export async function POST(request: Request) {
  let body: HandleUploadBody;
  try {
    body = (await request.json()) as HandleUploadBody;
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  // Only token requests: no upload-finished callback is registered, so none is accepted either.
  if (body?.type !== "blob.generate-client-token") return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const s = await getSession();
  if (!s) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  const perms = await getPermissions(s);
  if (!perms.quotes.canCreate && !perms.quotes.canEdit) return NextResponse.json({ error: "permission" }, { status: 403 });

  try {
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        const p = parseQuotePath(pathname);
        if (!p || p.firmId !== s.firm.id) throw new Refused("path");
        await withTenantContext(s.firm.id, async (tx) => {
          const [project] = await tx.select({ status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.id, p.projectId)).limit(1);
          if (project?.status !== "active") throw new Refused("project");
          const [quote] = await tx.select({ projectId: schema.quotes.projectId, status: schema.quotes.status })
            .from(schema.quotes).where(eq(schema.quotes.id, p.quoteId)).limit(1);
          if (quote ? quote.projectId !== p.projectId || quote.status !== "draft_ai_review" || !perms.quotes.canEdit : !perms.quotes.canCreate) {
            throw new Refused("quote");
          }
        });
        return quoteTokenOptions();
      },
    });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof Refused) return NextResponse.json({ error: e.message }, { status: 409 });
    console.error("quote upload token failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
