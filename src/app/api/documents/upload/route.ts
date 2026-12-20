import { NextResponse } from "next/server";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { DOC_MAX_BYTES, INLINE_TYPES } from "@/lib/document-files";
import { DocumentRefused, checkUploadTarget } from "@/lib/documents";
import { getSession } from "@/lib/session";

const TOKEN_MINUTES = 30;

/**
 * Hands the browser a short-lived permission to store one project document straight in Blob storage,
 * so files can be larger than a request to this app allows. Nothing is on the project's list until
 * the upload panel saves it; that step reads back what was stored (src/lib/documents.ts).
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
  if (!perms.documents.canCreate) return NextResponse.json({ error: "permission" }, { status: 403 });

  try {
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        await withTenantContext(s.firm.id, (tx) => checkUploadTarget(tx, s.firm.id, pathname));
        return {
          allowedContentTypes: [...INLINE_TYPES, "application/octet-stream"],
          maximumSizeInBytes: DOC_MAX_BYTES,
          validUntil: Date.now() + TOKEN_MINUTES * 60_000,
          addRandomSuffix: true,
          allowOverwrite: false,
        };
      },
    });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof DocumentRefused) return NextResponse.json({ error: e.code }, { status: e.code === "missing" ? 404 : 409 });
    console.error("document upload token failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
