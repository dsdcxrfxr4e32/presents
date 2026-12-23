"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { SIDE_COOKIE } from "@/lib/side-cookie";

const Side = createContext<{ closed: boolean; toggle: () => void }>({ closed: false, toggle: () => {} });

/**
 * The workspace frame: the left panel (menu and the studio's projects) beside the page. The panel can be put away
 * to give the whole screen to the work, and brought back; the choice is remembered on this device.
 */
export function Shell({ initialClosed, theme, side, children }: { initialClosed: boolean; theme: string; side: React.ReactNode; children: React.ReactNode }) {
  const [closed, setClosed] = useState(initialClosed);
  const now = useRef(closed);
  const toggle = useCallback(() => {
    now.current = !now.current;
    document.cookie = `${SIDE_COOKIE}=${now.current ? "closed" : "open"}; path=/; max-age=31536000; samesite=lax`;
    setClosed(now.current);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === "\\") { e.preventDefault(); toggle(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);
  return (
    <Side.Provider value={{ closed, toggle }}>
      <div className="min-h-screen md:flex" data-theme={theme} data-side={closed ? "closed" : "open"}>
        {!closed && side}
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

/** Sits in the panel's top row. */
export function SideHide() {
  const { toggle } = useContext(Side);
  return (
    <button type="button" onClick={toggle} data-side-hide title="Hide this panel" aria-label="Hide the menu and projects panel"
      className="ml-auto -mr-1.5 h-8 w-8 shrink-0 grid place-items-center rounded-[8px] text-ink-muted hover:text-ink hover:bg-hover"><PanelIcon /></button>
  );
}

/** Sits at the left of the top bar, and shows only while the panel is put away. */
export function SideShow() {
  const { closed, toggle } = useContext(Side);
  if (!closed) return null;
  return (
    <button type="button" onClick={toggle} data-side-show title="Show the menu and your projects" aria-label="Show the menu and projects panel"
      className="hidden md:grid h-9 w-9 shrink-0 place-items-center rounded-[10px] border border-hairline bg-surface text-ink-secondary hover:text-ink hover:bg-hover"><PanelIcon /></button>
  );
}

/** The studio's projects in the panel, the one being worked on marked. A click opens its board. */
export function SideProjects({ projects, more, unnamed }: { projects: { id: string; name: string }[]; more: number; unnamed: string }) {
  const path = usePathname();
  return (
    <div className="min-h-0 flex-1 flex flex-col border-t border-hairline" data-side-projects>
      <div className="px-5 pt-4 pb-1.5 flex items-center">
        <Link href="/app" className="eyebrow hover:text-ink">Your projects</Link>
        <Link href="/app/projects/new" title="Start a new project" aria-label="Start a new project" data-side-new
          className="ml-auto -mr-1.5 h-6 w-6 grid place-items-center rounded-[6px] text-ink-muted hover:text-ink hover:bg-hover text-[17px] leading-none">+</Link>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 space-y-0.5">
        {projects.map((p) => {
          const here = path.startsWith(`/app/projects/${p.id}`);
          return (
            <li key={p.id}>
              <Link href={`/app/projects/${p.id}/board`} title={p.name} aria-current={here ? "page" : undefined} data-side-project={p.id}
                className={`block truncate rounded-[8px] px-3 py-[7px] text-[13.5px] ${here ? "bg-hover text-ink font-medium" : p.name === unnamed ? "text-ink-muted hover:bg-hover hover:text-ink" : "text-ink-secondary hover:bg-hover hover:text-ink"}`}>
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
