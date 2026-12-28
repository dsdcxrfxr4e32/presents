"use client";
import Image from "next/image";
import { upload } from "@vercel/blob/client";
import { useEffect, useRef, useState, useTransition } from "react";
import { QUOTE_FILE_ACCEPT, QUOTE_FILE_ERRORS, QUOTE_MULTIPART_FROM, checkQuoteFile, quoteFilePath, quoteFileType } from "@/lib/quote-files";
import { FINISH, FINISHES, type CheckFields, type QuoteDraft, type QuoteSaveResult, type SupplierItem } from "@/lib/quote-labels";

const DOT = { green: "var(--pill-green-ink)", yellow: "var(--pill-yellow-ink)", red: "var(--pill-red-ink)" } as const;

/** Marks a field the AI inferred or couldn't read (spec 7.4). It goes away once the person changes the field. */
function CheckMark() {
  return <span className="pill pill-yellow ml-2 h-[18px] text-[11px] align-middle" data-check>Check</span>;
}

/**
 * One form for a quote, used by the supplier on their private page and by the team typing in a quote that came by
 * email (spec 4.6 channels B and C). Per product: unit price, lead time, availability and a note; for the whole
 * quote: currency, the supplier's own reference, how long it is valid, notes and their PDF or photo. The file goes
 * straight from the browser to storage (up to 25 MB, OD-13) before the form is sent.
 */
export function QuoteForm({
  items, draft, currency, action, audience, submitLabel, studioName, buttonClass = "btn-primary", onSaved, quoteId, filePrefix, uploadUrl, readByAi = false,
}: {
  items: SupplierItem[]; draft: QuoteDraft | null; currency: string; action: (fd: FormData) => Promise<QuoteSaveResult>;
  audience: "supplier" | "team"; submitLabel: string; studioName?: string; buttonClass?: string; onSaved?: () => void;
  /** The quote this form saves: its id is also the folder its file goes into. */
  quoteId: string; filePrefix: string; uploadUrl: string;
  /** The values came from the AI reading their file: fields to check are marked, and the quote is saved as read. */
  readByAi?: boolean;
}) {
  const [cur, setCur] = useState(draft?.currency || currency);
  const [result, setResult] = useState<QuoteSaveResult | null>(null);
  const [pending, start] = useTransition();
  const [localDate, setLocalDate] = useState("");
  const [check, setCheck] = useState<CheckFields>(draft?.check ?? {});
  const [attached, setAttached] = useState<{ url: string; name: string } | null>(
    draft?.fileUrl ? { url: draft.fileUrl, name: draft.fileName ?? "their file" } : null,
  );
  const [progress, setProgress] = useState<number | null>(null);
  const uploaded = useRef(new Map<string, string>());
  const form = useRef<HTMLFormElement>(null);
  const you = audience === "supplier";

  useEffect(() => setLocalDate(new Date().toLocaleDateString("en-CA")), []);
  useEffect(() => {
    if (result && !result.ok && result.field) {
      const el = form.current?.querySelector<HTMLElement>(`[name="${CSS.escape(result.field)}"]`);
      el?.focus();
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [result]);

  const flagged = (key: string, field: string) => !!check[key]?.includes(field);
  const seen = (key: string, field: string) => {
    if (!flagged(key, field)) return;
    setCheck((c) => ({ ...c, [key]: (c[key] ?? []).filter((f) => f !== field) }));
  };
  const marked = Object.values(check).reduce((n, f) => n + f.length, 0);

  /** Stores the chosen file once, even when the form goes back and forth with an error. */
  async function store(file: File): Promise<string> {
    const key = `${file.name}|${file.size}|${file.lastModified}`;
    const known = uploaded.current.get(key);
    if (known) return known;
    setProgress(0);
    try {
      const blob = await upload(quoteFilePath(filePrefix, file.name), file, {
        access: "public", handleUploadUrl: uploadUrl, contentType: quoteFileType(file) ?? undefined,
        multipart: file.size > QUOTE_MULTIPART_FROM, onUploadProgress: (e) => setProgress(Math.round(e.percentage)),
      });
      uploaded.current.set(key, blob.url);
      return blob.url;
    } finally {
      setProgress(null);
    }
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const file = fd.get("file");
    fd.delete("file");
    const chosen = file instanceof File && file.size > 0 ? file : null;
    if (chosen) {
      const bad = checkQuoteFile(chosen);
      if (bad) { setResult({ ok: false, error: QUOTE_FILE_ERRORS[bad], field: "file" }); return; }
    }
    fd.set("quoteId", quoteId);
    fd.set("checks", JSON.stringify(check));
    if (readByAi) fd.set("read", "1");
    setResult(null);
    start(async () => {
      if (chosen) {
        try {
          fd.set("fileUrl", await store(chosen));
        } catch {
          setResult({ ok: false, error: QUOTE_FILE_ERRORS.failed, field: "file" });
          return;
        }
      } else if (attached) fd.set("fileUrl", attached.url);
      const r = await action(fd).catch((): QuoteSaveResult => ({ ok: false, error: "That didn't go through. Check your connection and try again." }));
      if (!r.ok && r.closed) { window.location.reload(); return; }
      // A refused file was removed on the server, so the next attempt uploads it again.
      if (!r.ok && r.field === "file") uploaded.current.clear();
      setResult(r);
      if (r.ok) onSaved?.();
    });
  }

  const bad = (name: string) => result && !result.ok && result.field === name ? " border-[var(--pill-red-ink)]!" : "";
  const warn = (key: string, field: string) => flagged(key, field) ? " border-[var(--pill-yellow-ink)]!" : "";

  return (
    <form ref={form} onSubmit={submit} className="space-y-5" noValidate data-quote-form>
      <input type="hidden" name="localDate" value={localDate} />
      {readByAi && marked > 0 && (
        <p className="text-sm text-ink-secondary" data-check-summary>
          {marked === 1 ? "One field is" : `${marked} fields are`} marked <span className="pill pill-yellow h-[18px] text-[11px] align-middle">Check</span>:
          {" "}the AI inferred {marked === 1 ? "it" : "them"} or couldn&apos;t read {marked === 1 ? "it" : "them"} plainly. The mark goes once you change the field.
        </p>
      )}
      <ol className="space-y-4">
        {items.map((it, n) => {
          const d = draft?.lines[it.id];
          return (
            <li key={it.id} className="rounded-[20px] bg-surface border border-hairline shadow-card p-4 sm:p-5" data-item={it.id}>
              <div className="flex gap-4">
                <span className="relative h-[72px] w-[72px] shrink-0 rounded-[12px] bg-matte overflow-hidden">
                  {it.imageUrl && <Image src={it.imageUrl} alt="" fill sizes="144px" className="object-contain p-1.5 mix-blend-multiply" priority={n === 0} />}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-[15px] leading-snug">{it.title}</p>
                  {it.sku && <p className="text-xs text-ink-muted font-mono mt-1 break-all">{it.sku}</p>}
                  <p className="text-sm text-ink-secondary mt-1 num">Quantity {Number(it.quantity)}</p>
                  {it.notes && <p className="text-xs text-ink-muted mt-1 whitespace-pre-line">{it.notes}</p>}
                </div>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-[180px_minmax(0,1fr)]">
                <label className="block">
                  <span className="field-label">Unit price ({cur || "currency"}){flagged(it.id, "price") && <CheckMark />}</span>
                  <input className={`input num${warn(it.id, "price")}${bad(`price:${it.id}`)}`} name={`price:${it.id}`} inputMode="decimal" autoComplete="off"
                    defaultValue={d?.price ?? ""} placeholder="0.00" onChange={() => seen(it.id, "price")} />
                </label>
                <label className="block">
                  <span className="field-label">Lead time{flagged(it.id, "lead") && <CheckMark />}</span>
                  <input className={`input${warn(it.id, "lead")}${bad(`lead:${it.id}`)}`} name={`lead:${it.id}`} maxLength={80} autoComplete="off"
                    defaultValue={d?.lead ?? ""} placeholder="For example: 6 to 8 weeks" onChange={() => seen(it.id, "lead")} />
                </label>
              </div>
              <fieldset className="mt-3" onChange={() => seen(it.id, "finish")}>
                <legend className="field-label">Availability{flagged(it.id, "finish") && <CheckMark />}</legend>
                <div className="flex flex-wrap gap-2">
                  {FINISHES.map((f) => (
                    <label key={f} className="cursor-pointer" title={FINISH[f].hint}>
                      <input type="radio" name={`finish:${it.id}`} value={f} defaultChecked={d?.finish === f} className="peer sr-only" />
                      <span className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-2 text-[13px] border-strong peer-checked:border-[var(--ink-primary)] peer-checked:bg-[var(--ink-primary)] peer-checked:text-[var(--bg-surface)] peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2${bad(`finish:${it.id}`)}`}>
                        <span className="h-2 w-2 rounded-full" style={{ background: DOT[f] }} />{FINISH[f].label}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="block mt-3">
                <span className="field-label">Note (optional)</span>
                <input className={`input${bad(`note:${it.id}`)}`} name={`note:${it.id}`} maxLength={500} autoComplete="off" defaultValue={d?.note ?? ""}
                  placeholder={you ? "A finish, size or condition worth knowing, or why you can't quote it" : "Finish, size or condition"} />
              </label>
            </li>
          );
        })}
      </ol>

      <section className="rounded-[20px] bg-surface border border-hairline shadow-card p-4 sm:p-5 space-y-4">
        <h2 className="section-title">{you ? "Your quotation" : "The quotation"}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="field-label">Currency{flagged("quote", "currency") && <CheckMark />}</span>
            <input className={`input font-mono uppercase${warn("quote", "currency")}${bad("currency")}`} name="currency" maxLength={3} required value={cur}
              onChange={(e) => { setCur(e.target.value.toUpperCase()); seen("quote", "currency"); }} autoComplete="off" />
          </label>
          <label className="block">
            <span className="field-label">{you ? "Your quotation reference" : "Their quotation reference"} (optional){flagged("quote", "reference") && <CheckMark />}</span>
            <input className={`input${warn("quote", "reference")}${bad("reference")}`} name="reference" maxLength={60} defaultValue={draft?.reference ?? ""} autoComplete="off"
              onChange={() => seen("quote", "reference")} />
          </label>
          <label className="block">
            <span className="field-label">Valid until (optional){flagged("quote", "validUntil") && <CheckMark />}</span>
            <input className={`input num${warn("quote", "validUntil")}${bad("validUntil")}`} type="date" name="validUntil" defaultValue={draft?.validUntil ?? ""}
              onChange={() => seen("quote", "validUntil")} />
          </label>
        </div>
        <label className="block">
          <span className="field-label">Notes (optional)</span>
          <textarea className={`input min-h-[88px]${bad("notes")}`} name="notes" maxLength={2000} defaultValue={draft?.notes ?? ""}
            placeholder={you ? "Delivery, payment terms or anything else for the studio" : "Delivery, payment terms"} />
        </label>
        <div>
          <label className="block">
            <span className="field-label">{you ? "Attach your quotation" : "Attach their quotation"} (optional)</span>
            {attached && (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-2 text-sm" data-attached>
                <span className="text-ink">Attached: <span className="break-all">{attached.name}</span></span>
                <button type="button" className="text-xs text-ink-secondary underline underline-offset-4 hover:text-ink" onClick={() => setAttached(null)}>Leave it out</button>
              </span>
            )}
            <input type="file" name="file" accept={QUOTE_FILE_ACCEPT}
              className={`block w-full text-sm text-ink-secondary file:mr-3 file:rounded-full file:border file:border-[var(--border-strong)] file:bg-transparent file:px-4 file:py-2 file:text-[13px] file:text-ink${bad("file")}`} />
          </label>
          <span className="block text-xs text-ink-muted mt-1.5">
            PDF, JPEG or PNG up to 25 MB.{attached ? " Choosing another file replaces the one attached." : draft?.fileName ? " One file is attached already; a new one replaces it." : ""}
          </span>
          {progress != null && (
            <span className="mt-2 flex items-center gap-3 text-xs text-ink-secondary" data-upload-progress>
              <span className="h-1.5 flex-1 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                <span className="block h-full bg-[var(--ink-primary)] transition-[width]" style={{ width: `${progress}%` }} />
              </span>
              <span className="num">{progress}%</span>
            </span>
          )}
        </div>
        <p className="text-xs text-ink-muted">
          {you ? "Leave the price empty for any product you can't quote, and say why in its note. "
            : "Leave the price empty for any product they didn't quote. "}
          {you && studioName ? `You can change your answer here until ${studioName} accepts it.` : ""}
        </p>
        {result && !result.ok && <p className="notice" role="alert" data-form-error>{result.error}</p>}
        <button className={`${buttonClass} w-full sm:w-auto`} disabled={pending}>
          {pending ? (progress != null ? "Uploading the file…" : "Sending…") : submitLabel}
        </button>
      </section>
    </form>
  );
}
