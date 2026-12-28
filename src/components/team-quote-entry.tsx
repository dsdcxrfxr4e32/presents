"use client";
import { upload } from "@vercel/blob/client";
import { useState } from "react";
import { QuoteForm } from "@/components/quote-form";
import { QUOTE_FILE_ACCEPT, QUOTE_FILE_ERRORS, QUOTE_MULTIPART_FROM, checkQuoteFile, quoteFileLabel, quoteFilePath, quoteFileType } from "@/lib/quote-files";
import type { QuoteDraft, QuoteSaveResult, SupplierItem } from "@/lib/quote-labels";

type ReadResult =
  | { ok: true; draft: QuoteDraft; filled: number; total: number; others: string[] }
  | { ok: false; error: string; fileUrl: string | null };

type Stage =
  | { at: "idle" } | { at: "uploading"; progress: number } | { at: "reading" }
  | { at: "read"; filled: number; total: number; others: string[] } | { at: "error"; message: string };

const UPLOAD_URL = "/api/quotes/upload";

/**
 * The team's way in for a quote that came by email or on paper (spec 4.6 channel C): let the AI read the supplier's
 * PDF or photo and fill in the form, or type it in. Whatever the AI fills in stays editable, and the fields it
 * inferred or couldn't read are marked until someone changes them.
 */
export function TeamQuoteEntry({ items, currency, quoteId, filePrefix, action, read, supplier }: {
  items: SupplierItem[]; currency: string; quoteId: string; filePrefix: string; supplier: string;
  action: (fd: FormData) => Promise<QuoteSaveResult>;
  read: (fileUrl: string) => Promise<ReadResult>;
}) {
  const [stage, setStage] = useState<Stage>({ at: "idle" });
  const [draft, setDraft] = useState<QuoteDraft | null>(null);
  const [aiRead, setAiRead] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const busy = stage.at === "uploading" || stage.at === "reading";

  async function readFile(file: File) {
    const bad = checkQuoteFile(file);
    if (bad) { setStage({ at: "error", message: QUOTE_FILE_ERRORS[bad] }); return; }
    setStage({ at: "uploading", progress: 0 });
    let url: string;
    // The last progress report can arrive after the upload has finished; it must not put "Uploading" back over what followed.
    let uploading = true;
    try {
      const blob = await upload(quoteFilePath(filePrefix, file.name), file, {
        access: "public", handleUploadUrl: UPLOAD_URL, contentType: quoteFileType(file) ?? undefined,
        multipart: file.size > QUOTE_MULTIPART_FROM, onUploadProgress: (e) => { if (uploading) setStage({ at: "uploading", progress: Math.round(e.percentage) }); },
      });
      url = blob.url;
    } catch {
      uploading = false;
      setStage({ at: "error", message: QUOTE_FILE_ERRORS.failed });
      return;
    }
    uploading = false;
    setStage({ at: "reading" });
    const r = await read(url).catch((): ReadResult => ({ ok: false, error: "The AI couldn't read the file just now. Try again in a minute.", fileUrl: url }));
    if (r.ok) {
      setDraft(r.draft);
      setAiRead(true);
      setStage({ at: "read", filled: r.filled, total: r.total, others: r.others });
      setFormKey((k) => k + 1);
      return;
    }
    setStage({ at: "error", message: r.error });
    // The file stays with the quote even when the AI couldn't read it.
    const fileUrl = r.fileUrl;
    if (fileUrl) {
      setDraft((d) => ({ ...(d ?? { currency: "", reference: "", validUntil: "", notes: "", lines: {} }), fileUrl, fileName: quoteFileLabel(fileUrl) }));
      setFormKey((k) => k + 1);
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-[20px] bg-surface border border-hairline shadow-card p-4 sm:p-5" data-reader>
        <h2 className="section-title">Let the AI read their quotation</h2>
        <p className="text-sm text-ink-secondary mt-1.5">
          Choose the PDF or photo {supplier} sent, and the form below fills in. Check every value before saving: the AI marks what it inferred or couldn&apos;t read plainly.
        </p>
        <label className={`btn-quiet mt-4 cursor-pointer${busy ? " pointer-events-none opacity-45" : ""}`}>
          {stage.at === "read" ? "Read another file" : "Choose their file"}
          <input type="file" className="sr-only" accept={QUOTE_FILE_ACCEPT} disabled={busy} data-reader-input
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void readFile(f); }} />
        </label>
        {stage.at === "uploading" && (
          <div className="mt-4 flex items-center gap-3 text-xs text-ink-secondary" aria-live="polite">
            <span className="h-1.5 flex-1 rounded-full bg-subtle overflow-hidden">
              <span className="block h-full bg-[var(--ink-primary)] transition-[width]" style={{ width: `${stage.progress}%` }} />
            </span>
            <span className="num">Uploading {stage.progress}%</span>
          </div>
        )}
        {stage.at === "reading" && (
          <div className="mt-4" aria-live="polite" data-reading>
            <div className="h-[3px] rounded-full bg-subtle overflow-hidden">
              <div className="h-full w-1/3 rounded-full bg-ink/70 animate-[capture-slide_1.4s_ease-in-out_infinite]" />
            </div>
            <p className="mt-3 text-sm text-ink-secondary">Reading their quote. This usually takes 10 to 40 seconds.</p>
          </div>
        )}
        {stage.at === "read" && (
          <p className="notice notice-ok mt-4" role="status" data-read-result>
            {stage.total === 1 ? "Filled in the product from their file." : `Filled in ${stage.filled === stage.total ? `all ${stage.total}` : `${stage.filled} of ${stage.total}`} products from their file.`}
            {stage.filled < stage.total ? " The others weren't in it, or had no price." : ""}
            {stage.others.length ? ` Also in their quote: ${stage.others.join(", ")}.` : ""}
          </p>
        )}
        {stage.at === "error" && <p className="notice mt-4" role="alert" data-read-error>{stage.message}</p>}
      </section>

      <QuoteForm key={formKey} items={items} draft={draft} currency={currency} action={action} audience="team" submitLabel="Save quotation"
        quoteId={quoteId} filePrefix={filePrefix} uploadUrl={UPLOAD_URL} readByAi={aiRead} />
    </div>
  );
}
