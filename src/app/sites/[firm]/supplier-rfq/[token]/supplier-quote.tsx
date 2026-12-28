"use client";
import { useState } from "react";
import { LocalTime } from "@/components/local-time";
import { QuoteForm } from "@/components/quote-form";
import type { QuoteDraft, QuoteSaveResult, SupplierItem } from "@/lib/quote-labels";

/** The supplier's form, and the thank-you that replaces it once sent. The form stays filled in to change it. */
export function SupplierQuote({ items, draft, currency, studioName, answeredAt, buttonClass, action, quoteId, filePrefix, uploadUrl }: {
  items: SupplierItem[]; draft: QuoteDraft | null; currency: string; studioName: string; answeredAt: string | null; buttonClass: string;
  action: (fd: FormData) => Promise<QuoteSaveResult>; quoteId: string; filePrefix: string; uploadUrl: string;
}) {
  const [sent, setSent] = useState(false);
  const [answered, setAnswered] = useState(answeredAt);
  return (
    <>
      {sent && (
        <div className="rounded-[24px] bg-surface border border-hairline shadow-card px-6 py-10 text-center" data-sent>
          <h2 className="font-display text-[34px] leading-tight">Thank you</h2>
          <p className="mt-3 text-[15px] leading-relaxed text-ink-secondary">Your quotation is with {studioName}, and the studio has been told.</p>
          <p className="mt-1 text-[14px] text-ink-muted">You can change it on this page while the request is open.</p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <a href={`${uploadUrl.replace(/\/upload$/, "")}/copy`} className="btn-quiet border border-hairline" data-my-copy>Download my copy (PDF)</a>
            <button type="button" className="btn-quiet border border-hairline" onClick={() => setSent(false)}>Change my answer</button>
          </div>
        </div>
      )}
      <div className={sent ? "hidden" : ""}>
        {answered && (
          <p className="notice notice-ok mb-4" data-answered>You answered on <LocalTime iso={answered} />. Change anything below and send it again.</p>
        )}
        <QuoteForm items={items} draft={draft} currency={currency} action={action} audience="supplier" studioName={studioName}
          quoteId={quoteId} filePrefix={filePrefix} uploadUrl={uploadUrl}
          submitLabel={answered ? "Send my changes" : "Send my quotation"} buttonClass={buttonClass}
          onSaved={() => { setSent(true); setAnswered(new Date().toISOString()); window.scrollTo({ top: 0, behavior: "smooth" }); }} />
      </div>
    </>
  );
}
