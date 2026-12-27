import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { firmSlugFromHost } from "@/lib/hosts";
import { loadClientView, resolveShareToken } from "@/lib/presentations";
import { sharePath } from "@/lib/share-key";
import { ClientView } from "./client-view";

/**
 * Client presentation (spec 4.7, 5.6), served at {firm}.presents.design/p/{token}. The token must belong to the
 * studio of this subdomain; closed links (sent, expired, revoked) answer 410 from ./closed.
 */
export const dynamic = "force-dynamic";

type Params = Promise<{ firm: string; token: string }>;

const open = cache(async (firm: string, token: string) => {
  const host = firmSlugFromHost((await headers()).get("host"));
  return host === firm ? resolveShareToken(token, firm) : null;
});

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { firm, token } = await params;
  const p = await open(firm, token);
  const live = p && p.state === "live" ? p : null;
  const title = live ? `${live.description} · ${live.branding.name}` : "This link is no longer open";
  const host = (await headers()).get("host") ?? "";
  const picture = live && host ? `${/localhost|:\d+$/.test(host) ? "http" : "https"}://${host}${sharePath(token)}/preview` : null;
  // The preview a chat app shows under the link: the studio's name and the project's title, never a product or a price.
  const description = live ? `Prepared for you by ${live.branding.name}. Open it to see each piece and say what you think.` : undefined;
  return {
    title, description,
    openGraph: live ? { title: live.description, description, siteName: live.branding.name, type: "website", images: picture ? [{ url: picture, width: 1200, height: 630 }] : undefined } : undefined,
    twitter: picture ? { card: "summary_large_image", title: live!.description, description, images: [picture] } : undefined,
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

export default async function ClientPresentationPage({ params }: { params: Params }) {
  const { firm, token } = await params;
  const p = await open(firm, token);
  if (!p) notFound();
  if (p.state !== "live") redirect(`${sharePath(token)}/closed`);
  const { items, comments } = await loadClientView(p);
  const b = p.branding;
  return (
    <ClientView
      token={token}
      studio={{ name: b.name, logoUrl: b.logo_blob_url, color: b.primary_color, phone: b.contact_phone, email: b.contact_email, website: b.website_url, address: b.office_address }}
      description={p.description}
      date={p.presentationDate}
      expiresAt={p.expiresAt.toISOString()}
      items={items}
      comments={comments}
    />
  );
}
