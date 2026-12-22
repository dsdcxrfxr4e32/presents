import { NextResponse, type NextRequest } from "next/server";
import { firmSlugFromHost } from "@/lib/hosts";
import { resolveShareToken } from "@/lib/presentations";
import { sharePath } from "@/lib/share-key";

/**
 * Where a closed presentation link lands (spec 4.7, OD-04, OD-21): HTTP 410 with a short note in the studio's
 * name. A link that is still open goes back to the presentation; an unknown token, or one opened on another
 * studio's address, is a plain 404.
 */
export const dynamic = "force-dynamic";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export async function GET(req: NextRequest, { params }: { params: Promise<{ firm: string; token: string }> }) {
  const { firm, token } = await params;
  const host = firmSlugFromHost(req.headers.get("host"));
  const p = host === firm ? await resolveShareToken(token, firm) : null;
  if (!p) return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
  if (p.state === "live") return NextResponse.redirect(new URL(sharePath(token), req.url), { status: 303 });

  const b = p.branding;
  const studio = esc(b.name);
  const [heading, text] =
    p.state === "submitted" ? ["Thank you", `Your choices for ${esc(p.description)} are with ${studio}. This link is now closed, so your answers stay exactly as you sent them.`]
    : p.state === "finalized" ? ["This selection is settled", `${studio} has finalised the selection for this project, so this link is now closed. Your answers were saved.`]
    : p.state === "expired" ? ["This presentation link has expired", `Please contact ${studio} if you would like to see the selection again.`]
    : ["This presentation link is no longer active", `Please contact ${studio} for a new link.`];
  const web = b.website_url ? (/^https?:\/\//i.test(b.website_url) ? b.website_url : `https://${b.website_url}`) : null;
  const contact = [
    b.contact_phone && `<a href="tel:${esc(b.contact_phone.replace(/[^\d+]/g, ""))}">${esc(b.contact_phone)}</a>`,
    b.contact_email && `<a href="mailto:${esc(b.contact_email)}">${esc(b.contact_email)}</a>`,
    web && /^https:\/\/[^\s"'<>]+$/i.test(web) && `<a href="${esc(web)}" rel="noopener noreferrer">${esc(b.website_url!.replace(/^https?:\/\//i, "").replace(/\/$/, ""))}</a>`,
  ].filter(Boolean).join(" &nbsp;·&nbsp; ");
  const mark = b.logo_blob_url && /^(https:\/\/|\/_dev-blob\/)[^\s"'<>]+$/i.test(b.logo_blob_url)
    ? `<img src="${esc(b.logo_blob_url)}" alt="${studio}" style="height:52px;width:auto;max-width:240px;object-fit:contain">`
    : `<span class="mark">${studio}</span>`;

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${esc(heading)} · ${studio}</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#F6F2EB;color:#2D251F;font:16px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:560px;padding:56px 28px;text-align:center}
.mark{font-family:"Cormorant Garamond","GFS Didot",Georgia,serif;text-transform:uppercase;letter-spacing:.3em;font-size:20px}
h1{font-family:"Cormorant Garamond","GFS Didot",Georgia,serif;font-weight:500;font-size:38px;line-height:1.1;margin:48px 0 16px}
p{color:#6A5E54;margin:0}
.c{margin-top:28px;font-size:14px}
a{color:#2D251F;text-decoration:none;border-bottom:1px solid rgba(74,58,44,.25)}
</style></head><body><main data-closed="${p.state}">${mark}<h1>${esc(heading)}</h1><p>${text}</p>${contact ? `<p class="c">${contact}</p>` : ""}</main></body></html>`;

  return new NextResponse(html, {
    status: 410,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" },
  });
}
