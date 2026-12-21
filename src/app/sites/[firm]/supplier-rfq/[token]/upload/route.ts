import { NextResponse } from "next/server";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { and, desc, eq } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import { firmSlugFromHost } from "@/lib/hosts";
import { parseQuotePath, quoteTokenOptions } from "@/lib/quote-storage";
import { RFQ_TOKEN_RE, resolveRfqToken, rfqState } from "@/lib/quotes";

class Refused extends Error {}

/**
 * The supplier's permission to store their quote file straight in Blob storage (spec 4.6 channel B, OD-13: a PDF
 * or photo up to 25 MB), at {firm}.presents.design/supplier-rfq/{token}/upload. The link's token is the only
 * credential, it must belong to the studio of this subdomain, and the request must still take answers. The file can
 * only go into the folder of the supplier's own answer: the one still open to changes, or a new one.
 */
export async function POST(request: Request, { params }: { params: Promise<{ firm: string; token: string }> }) {
  const { firm, token } = await params;
  let body: HandleUploadBody;
  try {
    body = (await request.json()) as HandleUploadBody;
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  if (body?.type !== "blob.generate-client-token") return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const host = firmSlugFromHost(request.headers.get("host"));
  const r = RFQ_TOKEN_RE.test(token) && host === firm ? await resolveRfqToken(token, host) : null;
  if (!r) return NextResponse.json({ error: "closed" }, { status: 404 });

  try {
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        const p = parseQuotePath(pathname);
        if (!p || p.firmId !== r.firmId || p.projectId !== r.projectId) throw new Refused("path");
        await withTenantContext(r.firmId, async (tx) => {
          const [rfq] = await tx.select({ status: schema.rfqs.status, expiresAt: schema.rfqs.uploadTokenExpiresAt, projectStatus: schema.projects.status })
            .from(schema.rfqs).innerJoin(schema.projects, eq(schema.projects.id, schema.rfqs.projectId)).where(eq(schema.rfqs.id, r.id)).limit(1);
          const q = schema.quotes;
          const [confirmed] = await tx.select({ id: q.id }).from(q).where(and(eq(q.rfqId, r.id), eq(q.status, "confirmed"))).limit(1);
          if (!rfq || rfqState({ status: rfq.status, expiresAt: rfq.expiresAt, projectStatus: rfq.projectStatus, confirmed: !!confirmed }) !== "open") {
            throw new Refused("closed");
          }
          const [draft] = await tx.select({ id: q.id }).from(q)
            .where(and(eq(q.rfqId, r.id), eq(q.supplierId, r.supplierId), eq(q.sourceChannel, "supplier_portal"), eq(q.status, "draft_ai_review")))
            .orderBy(desc(q.updatedAt)).limit(1);
          if (draft ? draft.id !== p.quoteId : (await tx.select({ id: q.id }).from(q).where(eq(q.id, p.quoteId)).limit(1)).length > 0) {
            throw new Refused("stale");
          }
        });
        return quoteTokenOptions();
      },
    });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof Refused) return NextResponse.json({ error: e.message }, { status: 409 });
    console.error("supplier upload token failed", r.id, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
