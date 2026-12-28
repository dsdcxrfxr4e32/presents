"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { IconClose } from "@/components/icons";
import Link from "next/link";
import { LocalTime } from "@/components/local-time";
import { dismissNotifications, peekNotifications, type Bubble } from "./notifications/actions";

/**
 * The bell in the top bar. A click drops the newest unread notifications under it as separate cards, the way a Mac
 * shows them (founder, 23 Dec 2026). A card opens what it is about (which marks it read); its × puts it away.
 */
export function Bell({ unread: initial }: { unread: number }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Bubble[] | null>(null);
  const [unread, setUnread] = useState(initial);
  const [, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => setUnread(initial), [initial]);

  const take = useCallback((r: { rows: Bubble[]; unread: number }) => { setRows(r.rows); setUnread(r.unread); }, []);
  const toggle = () => {
    if (open) { setOpen(false); return; }
    setOpen(true);
    start(async () => take(await peekNotifications()));
  };
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", key); };
  }, [open]);

  const putAway = (id?: string) => {
    setRows((now) => (id && now ? now.filter((r) => r.id !== id) : id ? now : []));
    start(async () => take(await dismissNotifications(id)));
  };
  const card = "rounded-[16px] border border-hairline bg-surface/95 backdrop-blur shadow-lift";

  return (
    <div ref={box} className="absolute right-5 top-1/2 -translate-y-1/2 z-50">
      <button type="button" onClick={toggle} aria-expanded={open} aria-haspopup="true" data-bell
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        className={`relative h-9 w-9 grid place-items-center rounded-[10px] hover:text-ink hover:bg-hover ${open ? "bg-hover text-ink" : "text-ink-secondary"}`}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-ink text-ink-inverse text-[10px] font-semibold grid place-items-center num" data-unread-count>
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 top-[46px] w-[min(360px,calc(100vw/var(--ui,1)-24px))] space-y-2" data-bubbles role="region" aria-label="New notifications">
          {rows === null && <div className={`${card} px-4 py-3 text-sm text-ink-muted`}>One moment…</div>}
          {rows?.length === 0 && (
            <div className={`${card} px-4 py-3`} data-bubbles-empty>
              <p className="text-sm font-medium">You&apos;re up to date</p>
              <p className="text-sm text-ink-secondary mt-0.5">New client answers, quotations and shipments will show here.</p>
            </div>
          )}
          {rows?.map((r, i) => (
            <div key={r.id} className={`${card} group relative bubble-in`} style={{ animationDelay: `${i * 40}ms` }} data-bubble={r.id}>
              {/* A plain link: opening it marks it read on the server and goes to what it is about. */}
              <a href={`/app/notifications/${r.id}`} className="block rounded-[16px] px-4 py-3 pr-10 hover:bg-hover">
                <span className="block text-sm font-medium">{r.title}</span>
                <span className="block text-sm text-ink-secondary mt-0.5 line-clamp-2 [overflow-wrap:anywhere]">{r.body}</span>
                <span className="block text-xs text-ink-muted mt-1">{r.project && <>{r.project} · </>}<LocalTime iso={r.at} /></span>
              </a>
              <button type="button" onClick={() => putAway(r.id)} aria-label={`Put away: ${r.title}`} title="Put away" data-bubble-away
                className="absolute right-2 top-2 h-6 w-6 grid place-items-center rounded-full text-ink-muted hover:text-ink hover:bg-hover opacity-0 group-hover:opacity-100 focus-visible:opacity-100"><IconClose /></button>
            </div>
          ))}
          {rows !== null && (
            <div className="flex items-center justify-end gap-2 pt-0.5">
              {unread > (rows?.length ?? 0) && <span className="mr-auto rounded-full bg-surface/95 border border-hairline shadow-card px-3 h-8 inline-flex items-center text-xs text-ink-secondary num">{unread - rows.length} more</span>}
              {rows.length > 0 && <button type="button" onClick={() => putAway()} className="rounded-full bg-surface/95 border border-hairline shadow-card px-3 h-8 text-xs font-medium hover:bg-hover" data-bubbles-clear>Clear all</button>}
              <Link href="/app/notifications" onClick={() => setOpen(false)} className="rounded-full bg-surface/95 border border-hairline shadow-card px-3 h-8 inline-flex items-center text-xs font-medium hover:bg-hover" data-bubbles-all>See all</Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
