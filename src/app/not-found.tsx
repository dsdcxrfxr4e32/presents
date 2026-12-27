import Link from "next/link";
import { headers } from "next/headers";
import { eq } from "drizzle-orm";
import { schema, systemDb } from "@/db";
import { Logo, LOGO_NAVY } from "@/components/logo";
import { firmSlugFromHost } from "@/lib/hosts";
import { forCaps } from "@/lib/caps";

export const metadata = { title: "Not found · presents.design", robots: { index: false, follow: false } };

/**
 * The page for an address that leads nowhere (founder, 27 Dec 2026: "the calm page"). On a studio's own address a
 * client reads the studio's name and what to do next; on presents.design the visitor is led back to the front door.
 */
export default async function NotFound() {
  const slug = firmSlugFromHost((await headers()).get("host"));
  let studio: string | null = null;
  if (slug) {
    try {
      const [f] = await systemDb().select({ name: schema.firms.name }).from(schema.firms).where(eq(schema.firms.slug, slug)).limit(1);
      studio = f?.name ?? null;
    } catch { studio = null; }
  }
  return (
    <main className="min-h-screen grid place-items-center px-7 py-14 text-center border-t-[5px]" style={{ borderTopColor: "#1C2340" }} data-not-found={slug ? "studio" : "site"}>
      <div className="max-w-[560px]">
        {slug
          ? studio && <p className="font-display uppercase tracking-[0.3em] text-[20px] text-ink">{forCaps(studio)}</p>
          : <div className="flex justify-center" style={{ color: LOGO_NAVY }}><Logo height={36} /></div>}
        <h1 className="font-display font-medium text-[38px] leading-[1.1] text-ink mt-12">{slug ? "This link is no longer open" : "This page does not exist"}</h1>
        <p className="mt-4 text-ink-secondary">{slug ? "Please ask your designer for a new one." : "The address may have been typed wrong, or the page has moved."}</p>
        {!slug && <Link href="/" className="btn-primary mt-8">Back to presents.design</Link>}
      </div>
    </main>
  );
}
