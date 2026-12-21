import { NextResponse, type NextRequest } from "next/server";
import { firmSlugFromHost } from "@/lib/hosts";

/**
 * {firm}.presents.design serves ONLY the two public surfaces (spec 5.6):
 *   /p/{share_token}            client presentation (and /p/{share_token}/closed, its 410 page)
 *   /supplier-rfq/{token}       supplier upload page (and /supplier-rfq/{token}/upload, its file permission)
 * Requests are rewritten to /sites/{firm}/..., where the page also checks that the
 * token's firm matches the subdomain. Everything else on a firm subdomain is a 404.
 * The workspace itself lives on the bare/app host and can never reach /sites directly.
 */
export function middleware(req: NextRequest) {
  const slug = firmSlugFromHost(req.headers.get("host"));
  const { pathname } = req.nextUrl;

  if (slug) {
    if (/^\/p\/[A-Za-z0-9_-]+(\/closed)?\/?$/.test(pathname) || /^\/supplier-rfq\/[A-Za-z0-9_-]+(\/upload)?\/?$/.test(pathname)) {
      const url = req.nextUrl.clone();
      url.pathname = `/sites/${slug}${pathname}`;
      return NextResponse.rewrite(url);
    }
    return new NextResponse("Not found", { status: 404 });
  }

  if (pathname.startsWith("/sites")) return new NextResponse("Not found", { status: 404 });
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|webp|avif|ico)$).*)"],
};
