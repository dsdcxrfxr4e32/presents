import { firmSlugFromHost } from "@/lib/hosts";
import { supplierCopy } from "@/lib/quote-copy";
import { RFQ_TOKEN_RE, resolveRfqToken } from "@/lib/quotes";

/** The supplier's own copy of their answer as a PDF (founder, 28 Dec 2026). The link's token is the only credential. */
export async function GET(request: Request, { params }: { params: Promise<{ firm: string; token: string }> }) {
  const { firm, token } = await params;
  const host = firmSlugFromHost(request.headers.get("host"));
  const r = RFQ_TOKEN_RE.test(token) && host === firm ? await resolveRfqToken(token, host) : null;
  const copy = r ? await supplierCopy(r) : null;
  if (!copy) return new Response("Not found", { status: 404 });
  return new Response(Buffer.from(copy.pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${copy.fileName}"`, "Cache-Control": "private, no-store" },
  });
}
