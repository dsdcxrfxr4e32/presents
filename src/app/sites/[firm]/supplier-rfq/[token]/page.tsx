import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { LocalTime } from "@/components/local-time";
import { StudioFooter, StudioMark } from "@/components/studio-mark";
import { brandColor } from "@/lib/brand";
import { firmSlugFromHost } from "@/lib/hosts";
import { uuidv7 } from "uuidv7";
import { quoteFilePrefix } from "@/lib/quote-files";
import { loadSupplierView, resolveRfqToken } from "@/lib/quotes";
import { submitSupplierQuote } from "./actions";
import { SupplierQuote } from "./supplier-quote";
import { requestName, requestNo } from "@/lib/request-name";

/**
 * The supplier's private page (spec 4.6 channel B, 5.6), at {firm}.presents.design/supplier-rfq/{token}. The token
 * must belong to the studio of this subdomain. It shows the studio's branding, the supplier's own name and exactly
 * the products asked of them, and nothing about the client, client prices, other suppliers or the BOQ.
 */
export const dynamic = "force-dynamic";

type Params = Promise<{ firm: string; token: string }>;

const open = cache(async (firm: string, token: string) => {
  const host = firmSlugFromHost((await headers()).get("host"));
  return host === firm ? resolveRfqToken(token, firm) : null;
});

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { firm, token } = await params;
  const r = await open(firm, token);
  return { title: r ? `${requestName(r.number)} for a quotation` : "Request for quotation", robots: { index: false, follow: false }, referrer: "no-referrer" };
}

export default async function SupplierRfqPage({ params }: { params: Params }) {
  const { firm, token } = await params;
  const r = await open(firm, token);
  if (!r) notFound();
  const v = await loadSupplierView(r);
  const studio = v.studio;
  const band = brandColor(studio.color);
  const brandStyle = band ? ({ "--brand": band } as React.CSSProperties) : undefined;
  const supplierName = v.supplier?.name ?? "you";
  // Their answer's id: the one still open to changes, or a new one. Their file goes into its folder (spec 7.3).
  const quoteId = v.draftQuoteId ?? uuidv7();

  return (
    <main className="min-h-dvh flex flex-col" style={brandStyle}>
      {band && <div className="h-[3px]" style={{ background: band }} />}
      <header className="mx-auto w-full max-w-[880px] px-5 sm:px-8 pt-6 sm:pt-10 flex justify-end">
        <StudioMark studio={studio} />
      </header>

      <section className="mx-auto w-full max-w-[720px] px-5 sm:px-8 pt-10 sm:pt-14 text-center">
        <p className="eyebrow">{requestName(r.number)} for a quotation</p>
        <h1 className="mt-4 font-display text-[34px] sm:text-[44px] leading-[1.06]" data-supplier-name>{`For ${supplierName}`}</h1>
        {v.state === "open" && (
          <>
            <p className="mt-5 text-[15px] sm:text-[16px] leading-relaxed text-ink-secondary">
              {studio.name} would like your price, lead time and availability for {v.items.length === 1 ? "the product" : `the ${v.items.length} products`} below,
              for project <span className="font-mono">{v.projectCode}</span>.
            </p>
            {v.message && <p className="mt-4 text-[15px] leading-relaxed text-ink whitespace-pre-line">{v.message}</p>}
            <p className="mt-4 text-[13px] text-ink-muted">
              Requested <LocalTime iso={v.requestedAt} withTime={false} /> · this page is open until <LocalTime iso={r.expiresAt.toISOString()} />
            </p>
          </>
        )}
      </section>

      <div className="mx-auto w-full max-w-[720px] px-4 sm:px-8 pt-8 flex-1">
        {v.state === "open" ? (
          <SupplierQuote items={v.items} draft={v.draft} currency={v.draft?.currency ?? v.currency} studioName={studio.name}
            answeredAt={v.answeredAt} buttonClass={band ? "btn-primary btn-brand" : "btn-primary"} action={submitSupplierQuote.bind(null, token)}
            quoteId={quoteId} filePrefix={quoteFilePrefix(r.firmId, r.projectId, quoteId)} uploadUrl={`/supplier-rfq/${token}/upload`} />
        ) : (
          <div className="rounded-[24px] bg-surface border border-hairline shadow-card px-6 py-10 text-center" data-closed={v.state}>
            <h2 className="font-display text-[30px] leading-tight">{v.state === "confirmed" ? "Thank you" : v.state === "expired" ? "This link has expired" : "This request is closed"}</h2>
            <p className="mt-3 text-[15px] leading-relaxed text-ink-secondary">
              {v.state === "confirmed" ? `${studio.name} has accepted your quotation. They will be in touch about the next steps.`
                : v.state === "expired" ? `Ask ${studio.name} for a new link if you would still like to quote.`
                : `${studio.name} is no longer taking answers on this page. Contact the studio if you have a question.`}
            </p>
          </div>
        )}
      </div>

      <StudioFooter studio={studio} line="Sent with" />
    </main>
  );
}
