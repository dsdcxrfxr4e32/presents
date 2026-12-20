import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { firmSlugFromHost } from "@/lib/hosts";
import { loadClientView, resolveShareToken } from "@/lib/presentations";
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
  return {
    title: p && p.state === "live" ? `${p.description} · ${p.branding.name}` : "Presentation",
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

export default async function ClientPresentationPage({ params }: { params: Params }) {
  const { firm, token } = await params;
  const p = await open(firm, token);
  if (!p) notFound();
  if (p.state !== "live") redirect(`/p/${token}/closed`);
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
