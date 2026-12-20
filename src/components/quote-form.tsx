"use client";
import Image from "next/image";
import { useEffect, useRef, useState, useTransition } from "react";
import { FINISH, FINISHES, QUOTE_FILE_MAX, type QuoteDraft, type QuoteSaveResult, type SupplierItem } from "@/lib/quote-labels";

const DOT = { green: "var(--pill-green-ink)", yellow: "var(--pill-yellow-ink)", red: "var(--pill-red-ink)" } as const;

/**
 * One form for a quote, used by the supplier on their private page and by the team typing in a quote that came by
 * email (spec 4.6 channels B and C). Per product: unit price, lead time, availability and a note; for the whole
 * quote: currency, the supplier's own reference, how long it is valid, notes and their PDF or photo.
 */
export function QuoteForm({ items, draft, currency, action, audience, submitLabel, studioName, buttonClass = "btn-primary", onSaved }: {
  items: SupplierItem[]; draft: QuoteDraft | null; currency: string; action: (fd: FormData) => Promise<QuoteSaveResult>;
  audience: "supplier" | "team"; submitLabel: string; studioName?: string; buttonClass?: string; onSaved?: () => void;
}) {
  const [cur, setCur] = useState(draft?.currency ?? currency);
  const [result, setResult] = useState<QuoteSaveResult | null>(null);
  const [pending, start] = useTransition();
  const [localDate, setLocalDate] = useState("");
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

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const file = fd.get("file");
    if (file instanceof File && file.size > QUOTE_FILE_MAX) {
      setResult({ ok: false, error: "The file is larger than 4 MB. Attach a smaller PDF or photo.", field: "file" });
      return;
    }
    setResult(null);
    start(async () => {
      const r = await action(fd).catch((): QuoteSaveResult => ({ ok: false, error: "That didn't go through. Check your connection and try again." }));
      if (!r.ok && r.closed) { window.location.reload(); return; }
      setResult(r);
      if (r.ok) onSaved?.();
    });
  }

  const bad = (name: string) => result && !result.ok && result.field === name ? " border-[var(--pill-red-ink)]!" : "";

  return (
    <form ref={form} onSubmit={submit} className="space-y-5" noValidate data-quote-form>
      <input type="hidden" name="localDate" value={localDate} />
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
                  <span className="field-label">Unit price ({cur || "currency"})</span>
                  <input className={`input num${bad(`price:${it.id}`)}`} name={`price:${it.id}`} inputMode="decimal" autoComplete="off" defaultValue={d?.price ?? ""} placeholder="0.00" />
                </label>
                <label className="block">
                  <span className="field-label">Lead time</span>
                  <input className={`input${bad(`lead:${it.id}`)}`} name={`lead:${it.id}`} maxLength={80} autoComplete="off" defaultValue={d?.lead ?? ""} placeholder="For example: 6 to 8 weeks" />
                </label>
              </div>
              <fieldset className="mt-3">
                <legend className="field-label">Availability</legend>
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
        <h2 className="section-title">{you ? "Your quote" : "The quote"}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="field-label">Currency</span>
            <input className={`input font-mono uppercase${bad("currency")}`} name="currency" maxLength={3} required value={cur} onChange={(e) => setCur(e.target.value.toUpperCase())} autoComplete="off" />
          </label>
          <label className="block">
            <span className="field-label">{you ? "Your quote reference" : "Their quote reference"} (optional)</span>
            <input className={`input${bad("reference")}`} name="reference" maxLength={60} defaultValue={draft?.reference ?? ""} autoComplete="off" />
          </label>
          <label className="block">
            <span className="field-label">Valid until (optional)</span>
            <input className={`input num${bad("validUntil")}`} type="date" name="validUntil" defaultValue={draft?.validUntil ?? ""} />
          </label>
        </div>
        <label className="block">
          <span className="field-label">Notes (optional)</span>
          <textarea className={`input min-h-[88px]${bad("notes")}`} name="notes" maxLength={2000} defaultValue={draft?.notes ?? ""}
            placeholder={you ? "Delivery, payment terms or anything else for the studio" : "Delivery, payment terms"} />
        </label>
        <label className="block">
          <span className="field-label">{you ? "Attach your quote" : "Attach their quote"} (optional)</span>
          <input type="file" name="file" accept="application/pdf,image/jpeg,image/png"
            className={`block w-full text-sm text-ink-secondary file:mr-3 file:rounded-full file:border file:border-[var(--border-strong)] file:bg-transparent file:px-4 file:py-2 file:text-[13px] file:text-ink${bad("file")}`} />
          <span className="block text-xs text-ink-muted mt-1.5">PDF, JPEG or PNG up to 4 MB.{draft?.fileName ? ` One file is attached already; a new one replaces it.` : ""}</span>
        </label>
        <p className="text-xs text-ink-muted">
          {you ? "Leave the price empty for any product you can't quote, and say why in its note. "
            : "Leave the price empty for any product they didn't quote. "}
          {you && studioName ? `You can change your answer here until ${studioName} confirms it.` : ""}
        </p>
        {result && !result.ok && <p className="notice" role="alert" data-form-error>{result.error}</p>}
        <button className={`${buttonClass} w-full sm:w-auto`} disabled={pending}>{pending ? "Sending…" : submitLabel}</button>
      </section>
    </form>
  );
}
