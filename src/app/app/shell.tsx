"use client";
import Link from "next/link";
import { IconNext, IconPin } from "@/components/icons";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { SIDE_COOKIE } from "@/lib/side-cookie";

type SideState = { pinned: boolean; peek: boolean; pin: () => void; show: () => void; hideSoon: () => void; togglePeek: () => void };
const Side = createContext<SideState>({ pinned: false, peek: false, pin: () => {}, show: () => {}, hideSoon: () => {}, togglePeek: () => {} });

/**
 * The workspace frame: the left panel (menu and the studio's projects) and the page. The panel hides itself by
 * default (founder, 23 Dec 2026), so the work has the whole screen: it slides in over the page when the pointer
 * reaches the left edge of the screen or the button at the top left, and slides away when the pointer leaves it.
 * It can be kept open beside the page; that choice is remembered on this device.
 */
export function Shell({ initialPinned, theme, side, children }: { initialPinned: boolean; theme: string; side: React.ReactNode; children: React.ReactNode }) {
  const [pinned, setPinned] = useState(initialPinned);
  const [peek, setPeek] = useState(false);
  const now = useRef(pinned);
  const leaving = useRef<number | null>(null);
  const stay = useCallback(() => { if (leaving.current != null) { window.clearTimeout(leaving.current); leaving.current = null; } }, []);
  const show = useCallback(() => { stay(); setPeek(true); }, [stay]);
  const hideSoon = useCallback(() => { stay(); leaving.current = window.setTimeout(() => setPeek(false), 280); }, [stay]);
  const togglePeek = useCallback(() => { stay(); setPeek((v) => !v); }, [stay]);
  const pin = useCallback(() => {
    now.current = !now.current;
    document.cookie = `${SIDE_COOKIE}=${now.current ? "open" : "auto"}; path=/; max-age=31536000; samesite=lax`;
    stay();
    setPinned(now.current);
    setPeek(false);
  }, [stay]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") { e.preventDefault(); pin(); }
      if (e.key === "Escape") setPeek(false);
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); stay(); };
  }, [pin, stay]);
  // Without a mouse nothing "leaves" the panel, so a press anywhere else puts it away.
  const float = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!peek) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!float.current?.contains(t) && !t?.closest("[data-side-show]")) setPeek(false);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [peek]);
  return (
    <Side.Provider value={{ pinned, peek, pin, show, hideSoon, togglePeek }}>
      <div className="app-scale min-h-[calc(100vh/var(--ui,1))] md:flex" data-theme={theme} data-side={pinned ? "open" : peek ? "peek" : "hidden"}>
        {pinned ? side : (
          <>
            {/* The left edge of the screen: resting the pointer there brings the panel in. A drag passing by does not. */}
            <div className="hidden md:block fixed left-0 top-0 z-40 h-[calc(100vh/var(--ui,1))] w-[6px]" data-side-edge aria-hidden
              onPointerEnter={(e) => { if (e.buttons === 0) show(); }} />
            <div className={`hidden md:block fixed left-0 top-0 z-50 h-[calc(100vh/var(--ui,1))] transition-transform duration-200 ease-out motion-reduce:transition-none ${peek ? "translate-x-0 shadow-lift" : "-translate-x-full"}`}
              ref={float} data-side-float inert={!peek} onPointerEnter={stay} onPointerLeave={hideSoon}>
              {side}
            </div>
          </>
        )}
        {children}
      </div>
    </Side.Provider>
  );
}

const PanelIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="3.5" y="4.5" width="17" height="15" rx="3" /><path d="M9.5 4.5v15" />
  </svg>
);

/** Sits beside the logo in the panel's top row, where the top bar has its button: a click keeps the panel open, or lets it hide itself again. */
export function SideHide() {
  const { pinned, pin } = useContext(Side);
  return (
    <button type="button" onClick={pin} data-side-hide aria-pressed={pinned}
      title={pinned ? "Let this panel hide itself" : "Keep this panel open"} aria-label={pinned ? "Let the menu and projects panel hide itself" : "Keep the menu and projects panel open"}
      className={`h-9 w-9 shrink-0 grid place-items-center rounded-[10px] border border-hairline bg-surface hover:text-ink hover:bg-hover ${pinned ? "text-ink" : "text-ink-muted"}`}><PanelIcon /></button>
  );
}

/**
 * The pin (founder, 27 Dec 2026: "add a pin to pin the left panel"; his pick of three, after the black box beside the
 * logo "looks like shit"): a bare pushpin at the top right of the menu, away from the logo. Leaning and quiet while the
 * panel hides itself, upright and filled while it is kept open beside the page.
 */
export function SidePin() {
  const { pinned, pin } = useContext(Side);
  return (
    <button type="button" onClick={pin} data-side-pin={pinned ? "on" : "off"} aria-pressed={pinned}
      title={pinned ? "Unpin: let this panel hide itself" : "Pin: keep this panel open"} aria-label={pinned ? "Unpin the menu and projects panel" : "Pin the menu and projects panel open"}
      className={`absolute right-3.5 top-2.5 z-10 grid h-9 w-9 place-items-center rounded-[10px] hover:bg-hover ${pinned ? "text-[light-dark(#161616,#F1EAE1)]" : "text-ink-muted hover:text-ink"}`}><IconPin on={pinned} size={20} /></button>
  );
}

/** Sits at the left of the top bar while the panel hides itself: pointing at it, or pressing it, brings the panel in. */
export function SideShow() {
  const { pinned, peek, show, hideSoon, togglePeek } = useContext(Side);
  const byMouse = useRef(false);
  if (pinned) return null;
  return (
    <button type="button" onPointerDown={(e) => { byMouse.current = e.pointerType === "mouse"; }}
      // A mouse has already brought the panel in by pointing, so its click keeps it; a finger or the keyboard switches it.
      onClick={(e) => { if (byMouse.current && e.detail > 0) show(); else togglePeek(); byMouse.current = false; }}
      onPointerEnter={(e) => { if (e.pointerType === "mouse" && e.buttons === 0) show(); }} onPointerLeave={hideSoon}
      data-side-show aria-expanded={peek} title="Menu and your projects" aria-label="Show the menu and projects panel"
      className="hidden md:grid h-9 w-9 shrink-0 place-items-center rounded-[10px] border border-hairline bg-surface text-ink-secondary hover:text-ink hover:bg-hover"><PanelIcon /></button>
  );
}

/** The logo stays at the top left of every page (founder, 24 Dec 2026): in the top bar while the panel hides itself, at the panel's head while it is kept open. */
export function TopLogo({ children }: { children: React.ReactNode }) {
  const { pinned } = useContext(Side);
  return pinned ? null : <>{children}</>;
}

/** The studio's projects in the panel, the one being worked on marked. A click opens its board. */
export function SideProjects({ projects, more, unnamed }: { projects: { id: string; name: string }[]; more: number; unnamed: string }) {
  const path = usePathname();
  return (
    <div className="min-h-0 flex-1 flex flex-col border-t border-hairline" data-side-projects>
      <div className="px-5 pt-3 pb-1.5 flex items-center">
        <Link href="/app" className="font-display text-[25px] leading-[1.15] text-ink hover:underline underline-offset-4" data-side-all>Projects</Link>
        <Link href="/app/projects/new" title="Start a new project" aria-label="Start a new project" data-side-new
          className="ml-auto -mr-1.5 h-6 w-6 grid place-items-center rounded-[6px] text-ink-muted hover:text-ink hover:bg-hover text-[17px] leading-none">+</Link>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 space-y-0.5">
        {projects.map((p) => {
          const here = path.startsWith(`/app/projects/${p.id}`);
          return (
            <li key={p.id}>
              <Link href={`/app/projects/${p.id}/board`} title={p.name} aria-current={here ? "page" : undefined} data-side-project={p.id}
                className={`block truncate rounded-[8px] px-3 py-[6px] font-display text-[21px] leading-[1.2] ${here ? "bg-hover text-ink" : p.name === unnamed ? "text-ink-muted hover:bg-hover hover:text-ink" : "text-ink-secondary hover:bg-hover hover:text-ink"}`}>
                {p.name}
              </Link>
            </li>
          );
        })}
        {projects.length === 0 && <li className="px-3 py-2 text-[13px] text-ink-muted">Your projects will be listed here.</li>}
        {more > 0 && <li><Link href="/app" className="block rounded-[8px] px-3 py-[7px] text-[13px] text-ink-muted hover:bg-hover hover:text-ink" data-side-more>All projects (<span className="num">{projects.length + more}</span>)</Link></li>}
      </ul>
    </div>
  );
}

/** What the hand can do on the canvas, said once each. */
const TIPS: { how: string; what: string }[] = [
  { how: "Scroll or pinch", what: "zoom in and out" },
  { how: "Drag the background", what: "move around" },
  { how: "Click an empty spot", what: "add a product or an area" },
  { how: "Drop or paste", what: "pictures, anywhere" },
  { how: "Pull a photo\u2019s corner", what: "make it larger or smaller" },
  { how: "Drag an area by its title", what: "move it" },
  { how: "Hold \u2325 or Alt as you drop", what: "put a product in a second area" },
];

/**
 * The board tips (founder, 27 Dec 2026: "maybe remove and have a tips section somewhere on the left bar that auto hides";
 * his pick of three): a line at the foot of the panel, above the studio's name, that opens a card beside the panel.
 * The paragraph that stood at the bottom of the canvas is gone. Nothing shows until the line is pressed.
 */
export function SideTips() {
  const { pinned, peek } = useContext(Side);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const shown = open && (pinned || peek);
  useEffect(() => { if (!pinned && !peek) setOpen(false); }, [pinned, peek]);
  useEffect(() => {
    if (!shown) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const down = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", down);
    return () => { document.removeEventListener("keydown", key); document.removeEventListener("pointerdown", down); };
  }, [shown]);
  return (
    <div ref={box} className="relative shrink-0 border-t border-hairline" data-side-tips>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={shown} data-side-tips-line
        className={`flex w-full items-center px-5 py-3 text-left text-sm hover:bg-hover hover:text-ink ${shown ? "bg-hover text-ink" : "text-ink-secondary"}`}>
        <span className="flex-1">Tips for the board</span>
        <IconNext className="text-ink-muted" />
      </button>
      {shown && (
        <div role="dialog" aria-label="Tips for the board" data-side-tips-card
          className="absolute bottom-0 left-full z-10 ml-3 w-[520px] rounded-[16px] border border-hairline bg-surface px-5 pb-2 pt-4 shadow-lift">
          <p className="font-display text-[24px] leading-tight text-ink">Tips for the board</p>
          <dl className="mt-2">
            {TIPS.map((t) => (
              <div key={t.how} className="flex gap-3 border-t border-hairline py-2.5 text-sm">
                <dt className="w-[220px] shrink-0 whitespace-nowrap font-medium text-ink">{t.how}</dt>
                <dd className="whitespace-nowrap text-ink-muted">{t.what}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}
