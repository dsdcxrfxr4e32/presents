import { NextResponse, type NextRequest } from "next/server";
import { firmSlugFromHost } from "@/lib/hosts";
import { isShareName } from "@/lib/share-key";
import { PATH_HEADER } from "@/lib/elsewhere";

/**
 * {firm}.presents.design serves ONLY the two public surfaces (spec 5.6):
 *   /{project-name}-{code}      client presentation at its readable address (founder, 22 Dec 2026), its /closed page and its /preview picture
 *   /p/{share_token}            the same presentation by its token: every link made before the readable address existed
 *   /supplier-rfq/{token}       supplier upload page (and /supplier-rfq/{token}/upload, its file permission)
 * Requests are rewritten to /sites/{firm}/..., where the page also checks that the
 * token's firm matches the subdomain. Everything else on a firm subdomain is a 404, shown as the calm page.
 * The workspace itself lives on the bare/app host and can never reach /sites directly.
 */
export function middleware(req: NextRequest) {
  const slug = firmSlugFromHost(req.headers.get("host"));
  const { pathname } = req.nextUrl;

  if (slug) {
    if (/^\/p\/[A-Za-z0-9_-]+(\/closed|\/preview)?\/?$/.test(pathname) || /^\/supplier-rfq\/[A-Za-z0-9_-]+(\/upload|\/copy)?\/?$/.test(pathname)) {
      const url = req.nextUrl.clone();
      url.pathname = `/sites/${slug}${pathname}`;
      return NextResponse.rewrite(url);
    }
    // A readable client link sits at the root of the studio's address. It is served by the same page as /p/{token}.
    const [, name, closed] = /^\/([a-z0-9-]{10,80})(\/closed|\/preview)?\/?$/.exec(pathname) ?? [];
    if (name && isShareName(name)) {
      const url = req.nextUrl.clone();
      url.pathname = `/sites/${slug}/p/${name}${closed ?? ""}`;
      return NextResponse.rewrite(url);
    }
    // Anything else on a studio's address leads nowhere: the calm page in the studio's name (src/app/not-found.tsx).
    const url = req.nextUrl.clone();
    url.pathname = `/sites/${slug}/-`;
    return NextResponse.rewrite(url);
  }

  if (pathname.startsWith("/sites")) return new NextResponse("Not found", { status: 404 });
  // The page she is on, so that "continue here" (src/lib/session.ts) brings her back to it. Always ours, never the caller's.
  const headers = new Headers(req.headers);
  headers.set(PATH_HEADER, pathname + req.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!_next/|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|webp|avif|ico)$).*)"],
};
