"use client";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { deleteUnused, keepUnused } from "./unused-actions";

export type UnusedLine = { id: string; title: string; by: string | null; imageUrl: string | null; why: string };

/**
 * The admin's check of products nobody used for two months (founder, 27 Dec 2026, his pick of three: a list with
 * Keep or Delete per line). Each product gets its own decision, with the reason beside it; deleting asks once, at the line.
 */
export function UnusedList({ lines }: { lines: UnusedLine[] }) {
  const [gone, setGone] = useState<string[]>([]);
  const [ask, setAsk] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const left = lines.filter((l) => !gone.includes(l.id));

  const act = (id: string, what: typeof keepUnused) => start(async () => {
    setError(null); setAsk(null);
    const r = await what(id);
    if (!r.ok) setError(r.error);
    setGone((g) => [...g, id]);
  });

  if (!left.length) {
    return (
      <div className="mt-10 rounded-[24px] border border-dashed border-strong bg-surface/60 px-8 py-16 text-center" data-unused-done>
        <p className="font-display text-[26px]">Nothing left to look through</p>
        <p className="mt-2 text-sm text-ink-secondary max-w-[440px] mx-auto">Every product here was kept or deleted. The next check comes in two months.</p>
        {error && <p className="notice mt-5 inline-block">{error}</p>}
      </div>
    );
  }
  return (
    <>
      {error && <p className="notice mt-5" role="alert">{error}</p>}
      <ul className="mt-6 rounded-[20px] border border-hairline bg-surface" data-unused-list>
        {left.map((l, i) => (
          <li key={l.id} data-unused-line className={`relative flex items-center gap-5 px-[22px] py-3.5 ${i ? "border-t border-hairline" : ""}`}>
            <Link href={`/app/library/${l.id}`} className="grid h-[84px] w-[84px] flex-none place-items-center overflow-hidden rounded-[12px] bg-subtle" aria-label={`Open ${l.title}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {l.imageUrl && <img src={l.imageUrl} alt="" className="h-full w-full object-cover" />}
            </Link>
            <div className="min-w-0 flex-1">
              <Link href={`/app/library/${l.id}`} className="block truncate font-display text-[22px] text-ink hover:underline">{l.title}</Link>
              {l.by && <p className="mt-0.5 truncate text-[13.5px] text-ink-muted">{l.by}</p>}
            </div>
            <p className="num w-[300px] flex-none text-[14px] text-ink">{l.why}</p>
            <div className="flex flex-none gap-2.5">
              <button type="button" className="btn-quiet h-[38px] w-[92px]" data-unused-keep disabled={busy} onClick={() => act(l.id, keepUnused)}>Keep</button>
              <button type="button" className="btn-quiet btn-danger h-[38px] w-[92px]" data-unused-delete disabled={busy} onClick={() => setAsk(l.id)}>Delete</button>
            </div>
            {ask === l.id && <DeleteAsk title={l.title} onClose={() => setAsk(null)} onYes={() => act(l.id, deleteUnused)} />}
          </li>
        ))}
      </ul>
    </>
  );
}

/** Asks once, right at the line. Deleting cannot be undone, so the safe answer has the focus. */
function DeleteAsk({ title, onClose, onYes }: { title: string; onClose: () => void; onYes: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const t = setTimeout(() => { window.addEventListener("pointerdown", away, true); window.addEventListener("keydown", key); }, 0);
    return () => { clearTimeout(t); window.removeEventListener("pointerdown", away, true); window.removeEventListener("keydown", key); };
  }, [onClose]);
  return (
    <div ref={box} data-unused-ask role="alertdialog" aria-label={`Delete ${title} for good?`}
      className="absolute right-[22px] top-[calc(50%+26px)] z-40 w-[300px] rounded-[14px] border border-strong bg-surface p-4 shadow-lift">
      <p className="text-[14px] leading-snug text-ink">Delete “{title}” for good?</p>
      <p className="mt-1 text-[13px] leading-snug text-ink-muted">The product and its photos go. This cannot be undone.</p>
      <div className="mt-3 flex gap-2">
        <button type="button" className="btn-primary !min-h-0 h-10 px-3.5 text-[13px]" data-unused-yes onClick={onYes}>Delete for good</button>
        <button type="button" autoFocus className="btn-quiet !min-h-0 h-10 px-3.5 text-[13px]" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
