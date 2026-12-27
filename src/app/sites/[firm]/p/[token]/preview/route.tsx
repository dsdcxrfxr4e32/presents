import { NextResponse, type NextRequest } from "next/server";
import { firmSlugFromHost } from "@/lib/hosts";
import { resolveShareToken } from "@/lib/presentations";
import { clientPreview } from "@/lib/preview-image";

/**
 * The picture shown under a client link when it is pasted into a chat or an email: the studio's name, the project's
 * title and "Prepared for you". Only for a link that is open, on its own studio's address.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ firm: string; token: string }> }) {
  const { firm, token } = await params;
  const host = firmSlugFromHost(req.headers.get("host"));
  const p = host === firm ? await resolveShareToken(token, firm) : null;
  if (!p || p.state !== "live") return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
  return clientPreview({ studio: p.branding.name, title: p.description });
}
