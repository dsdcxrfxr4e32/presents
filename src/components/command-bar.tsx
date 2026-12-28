"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

type Hit = { id: string; title: string; sub: string; href: string; badge?: { label: string; pill: string } };
type Group = { kind: string; label: string; hits: Hit[]; more?: { label: string; href: string } };
type Answer = { q: string; groups: Group[]; status: "loading" | "done" | "error" };
type Row = { key: string; href: string; group: string; hit?: Hit; more?: string };

const noop = () => () => {};
const shortcut = () => (/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent) ? "⌘K" : "Ctrl K");

/**
 * The top bar's search (spec 4.10): opens with a click or Cmd/Ctrl+K, searches as you type, groups the results
 * by kind, and moves with the arrow keys. Enter opens the highlighted result; Esc closes.
 */
export function CommandBar() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [active, setActive] = useState(0);
  const keys = useSyncExternalStore(noop, shortcut, () => "⌘K");
  const uid = useId();
  const optionId = (i: number) => `${uid}-option-${i}`;

  const open = useCallback(() => {
    const d = dialog.current;
    if (!d || d.open) return;
    d.showModal();
    input.current?.focus();
  }, []);
  const close = useCallback(() => dialog.current?.close(), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "k") return;
      e.preventDefault();
      if (dialog.current?.open) close();
      else open();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  // Search a moment after the last keystroke; an answer to an older query is dropped.
  const term = q.trim();
  useEffect(() => {
    if (!term) return;
    const ctl = new AbortController();
    const wait = setTimeout(async () => {
      setAnswer((a) => (a ? { ...a, status: "loading" } : { q: term, groups: [], status: "loading" }));
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: ctl.signal, cache: "no-store" });
        if (res.status === 401) { window.location.assign("/login"); return; }
        if (!res.ok) throw new Error(`search ${res.status}`);
        const data = (await res.json()) as { q: string; groups: Group[] };
        setAnswer({ q: data.q, groups: data.groups, status: "done" });
        setActive(0);
      } catch (e) {
        if (!ctl.signal.aborted) {
          console.error(e);
          setAnswer((a) => ({ q: term, groups: a?.groups ?? [], status: "error" }));
        }
      }
    }, 120);
    return () => { clearTimeout(wait); ctl.abort(); };
  }, [term]);

  const shown = term ? answer : null;
  const rows: Row[] = (shown?.groups ?? []).flatMap((g) => [
    ...g.hits.map((h) => ({ key: `${g.kind}-${h.id}`, href: h.href, group: g.kind, hit: h })),
    ...(g.more ? [{ key: `${g.kind}-more`, href: g.more.href, group: g.kind, more: g.more.label }] : []),
  ]);
  const current = Math.min(active, Math.max(rows.length - 1, 0));

  useEffect(() => {
    document.getElementById(`${uid}-option-${current}`)?.scrollIntoView({ block: "nearest" });
  }, [current, uid]);

  const go = (row: Row | undefined, newTab: boolean) => {
    if (!row) return;
    if (newTab) { window.open(row.href, "_blank", "noopener"); return; }
    close();
    router.push(row.href);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!rows.length) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((current + step + rows.length) % rows.length);
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      go(rows[current], e.metaKey || e.ctrlKey);
    }
  };

  const indexOf = new Map(rows.map((r, i) => [r.key, i]));
  const count = rows.filter((r) => r.hit).length;
  const status = !shown ? "" : shown.status === "error" ? "Search isn't answering. Try again in a moment."
    : shown.status === "done" && !count ? "No results." : shown.status === "done" ? `${count} ${count === 1 ? "result" : "results"}.` : "";

  return (
    <>
      <button type="button" onClick={open} aria-haspopup="dialog" aria-keyshortcuts="Meta+K Control+K" data-search-open
        className="mx-auto w-full max-w-[520px] h-9 rounded-[10px] border border-hairline bg-subtle px-3 flex items-center justify-between gap-3 text-sm text-ink-muted hover:text-ink-secondary">
        <span className="flex items-center gap-2 min-w-0">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden className="shrink-0">
            <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
          </svg>
          <span className="truncate">Search projects, products, suppliers, quotations, documents</span>
        </span>
        <kbd className="font-mono text-[11px] border border-hairline rounded px-1.5 bg-surface shrink-0">{keys}</kbd>
      </button>

      <dialog ref={dialog} aria-label="Search" data-search
        onClose={() => { setQ(""); setAnswer(null); setActive(0); }}
        onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}
        className="mx-auto mb-auto mt-[calc(12vh/var(--ui,1))] w-[min(640px,calc(100vw/var(--ui,1)-32px))] max-h-[calc(76vh/var(--ui,1))] overflow-hidden rounded-[18px] border border-hairline bg-surface p-0 text-ink shadow-card backdrop:bg-[rgba(45,37,31,0.32)]">
        <div className="flex flex-col max-h-[calc(76vh/var(--ui,1))]" data-answer={shown?.status === "done" ? shown.q : undefined}>
          <div className="flex items-center gap-3 px-4 border-b border-hairline">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden className="shrink-0 text-ink-muted">
              <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
            </svg>
            <input ref={input} value={q} onKeyDown={onKeyDown}
              onChange={(e) => { setQ(e.target.value); if (!e.target.value.trim()) setAnswer(null); }}
              role="combobox" aria-expanded={rows.length > 0} aria-controls={`${uid}-list`} aria-autocomplete="list"
              aria-activedescendant={rows.length ? optionId(current) : undefined} aria-label="Search projects, products, suppliers, quotations and documents"
              placeholder="Search projects, products, suppliers, quotations, documents" maxLength={100} autoComplete="off" spellCheck={false}
              className="flex-1 min-w-0 h-14 bg-transparent text-[15px] outline-none placeholder:text-ink-muted" data-search-input />
            {shown?.status === "loading" && <span className="text-xs text-ink-muted" aria-hidden data-searching>Searching…</span>}
          </div>

          <div id={`${uid}-list`} role="listbox" aria-label="Results" className="overflow-y-auto p-2 empty:hidden" data-search-results>
            {(shown?.groups ?? []).map((g) => (
              <div key={g.kind} role="group" aria-label={g.label} className="pb-1" data-group={g.kind}>
                <div role="presentation" className="px-3 pt-2.5 pb-1 text-[11px] font-medium text-ink-muted">{g.label}</div>
                {g.hits.map((h) => {
                  const i = indexOf.get(`${g.kind}-${h.id}`) ?? -1;
                  return (
                    <Link key={h.id} id={optionId(i)} role="option" aria-selected={i === current} href={h.href} prefetch={false}
                      onMouseMove={() => setActive(i)} onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) close(); }}
                      className={`flex items-center gap-3 rounded-[10px] px-3 py-2 ${i === current ? "bg-hover" : ""}`} data-hit={g.kind}>
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm truncate">{h.title}</span>
                        {h.sub && <span className="block text-xs text-ink-muted truncate mt-0.5">{h.sub}</span>}
                      </span>
                      {h.badge && <span className={`${h.badge.pill} shrink-0`}>{h.badge.label}</span>}
                    </Link>
                  );
                })}
                {g.more && (() => {
                  const i = indexOf.get(`${g.kind}-more`) ?? -1;
                  return (
                    <Link id={optionId(i)} role="option" aria-selected={i === current} href={g.more.href} prefetch={false}
                      onMouseMove={() => setActive(i)} onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) close(); }}
                      className={`block rounded-[10px] px-3 py-2 text-sm text-ink-secondary ${i === current ? "bg-hover" : ""}`} data-more={g.kind}>
                      {g.more.label}
                    </Link>
                  );
                })()}
              </div>
            ))}
          </div>

          {shown?.status === "done" && rows.length === 0 && (
            <p className="px-5 py-8 text-sm text-ink-secondary text-center" data-search-empty>Nothing matches &ldquo;{shown.q}&rdquo;.</p>
          )}
          {shown?.status === "error" && <p className="px-5 py-8 text-sm text-ink-secondary text-center" role="alert">Search isn&apos;t answering. Try again in a moment.</p>}
          {!shown && (
            <p className="px-5 py-8 text-sm text-ink-secondary text-center">Find a project, a product in the library or the archive, a supplier or a quote.</p>
          )}

          <div className="flex items-center gap-4 px-4 py-2 border-t border-hairline text-[11px] text-ink-muted" aria-hidden>
            <span><kbd className="font-mono">↑</kbd> <kbd className="font-mono">↓</kbd> to move</span>
            <span><kbd className="font-mono">Enter</kbd> to open</span>
            <span><kbd className="font-mono">Esc</kbd> to close</span>
          </div>
          <p className="sr-only" aria-live="polite">{status}</p>
        </div>
      </dialog>
    </>
  );
}
