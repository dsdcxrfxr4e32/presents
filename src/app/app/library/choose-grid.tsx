"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ProductCard, type ProductCardData } from "@/components/product-card";
import { IconCheck } from "@/components/icons";
import { addManyToProject, archiveMany, countDeletable, deleteMany, restoreMany } from "./choose-actions";

/**
 * The Library's tiles, with a tick under the pointer (founder, 27 Dec 2026, his pick of three). Ticking one brings up a
 * dark bar at the foot of the page for all the chosen products: Move to Library Archive, Delete (the admin's, asks once), Clear.
 */
export function ChooseGrid({ cards, archive, canArchive, canDelete, projects = [] }: {
  cards: { href: string; p: ProductCardData }[]; archive: boolean; canArchive: boolean; canDelete: boolean;
  /** The open projects the chosen products can be added to; empty when she may not, or in the Library Archive. */
  projects?: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [last, setLast] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ free: number; used: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [picking, setPicking] = useState(false);
  const can = canDelete || canArchive || projects.length > 0;
  const n = chosen.size;

  useEffect(() => {
    if (!n && !note) return;
    const key = (e: KeyboardEvent) => { if (e.key !== "Escape") return; if (asking) { setAsking(null); return; } if (picking) { setPicking(false); return; } setChosen(new Set()); setAsking(null); setNote(null); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [n, note, picking, asking]);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 7000);
    return () => clearTimeout(t);
  }, [note]);

  const ids = cards.map((x) => x.p.id);
  /** A tick or, once one is chosen, a click anywhere on a tile. With Shift, everything between the last one ticked and this one is chosen too. */
  const toggle = (id: string, shift: boolean) => {
    setAsking(null); setNote(null);
    const from = last ? ids.indexOf(last) : -1;
    const to = ids.indexOf(id);
    setChosen((c) => {
      const s = new Set(c);
      if (shift && from >= 0 && to >= 0) for (let i = Math.min(from, to); i <= Math.max(from, to); i++) s.add(ids[i]);
      else if (s.has(id)) s.delete(id); else s.add(id);
      return s;
    });
    setLast(id);
  };
  const many = (k: number) => `${k} ${k === 1 ? "product" : "products"}`;
  const run = (what: "archive" | "restore" | "delete") => start(async () => {
    const r = what === "archive" ? await archiveMany([...chosen]) : what === "restore" ? await restoreMany([...chosen]) : await deleteMany([...chosen]);
    setAsking(null);
    if (!r.ok) { setNote(r.error); return; }
    setChosen(new Set());
    setNote(what === "archive" ? `${many(r.archived)} moved to the Library Archive.`
      : what === "restore" ? `${many(r.archived)} moved back to the Library.`
      : [r.deleted ? `${many(r.deleted)} deleted.` : null,
        r.archived ? `${many(r.archived)} kept in the Library Archive.` : null].filter(Boolean).join(" "));
    router.refresh();
  });

  const askDelete = () => start(async () => {
    const r = await countDeletable([...chosen]);
    if (r) setAsking(r); else setNote("Only the studio's admin can delete products.");
  });
  const addTo = (project: { id: string; name: string }) => start(async () => {
    setPicking(false);
    const r = await addManyToProject(ids.filter((id) => chosen.has(id)), project.id);
    if (!r.ok) { setNote(r.error); return; }
    setChosen(new Set());
    setNote([r.added ? `${many(r.added)} added to ${r.project}, outside its areas.` : null,
      r.already ? `${many(r.already)} ${r.already === 1 ? "was" : "were"} already there.` : null].filter(Boolean).join(" "));
    router.refresh();
  });

  const ghost = "h-9 rounded-[10px] border border-white/35 px-3.5 text-[14px] hover:bg-white/10 disabled:opacity-50";
  return (
    <>
      <div className="mt-6 grid gap-5 grid-cols-[repeat(auto-fill,minmax(var(--tile,250px),1fr))]" data-choose-grid>
        {cards.map(({ href, p }) => {
          const on = chosen.has(p.id);
          return (
            <div key={p.id} className={`group/tile relative h-full rounded-[24px] ${on ? "outline outline-[2.5px] outline-offset-2 outline-[#161616]" : ""}`} data-chosen={on || undefined}
              // Once something is chosen, a click anywhere on a tile chooses it and opens nothing (founder, 27 Dec 2026).
              onClickCapture={can && n > 0 ? (e) => { e.preventDefault(); e.stopPropagation(); toggle(p.id, e.shiftKey); } : undefined}
              onMouseDown={can && n > 0 ? (e) => { if (e.shiftKey) e.preventDefault(); } : undefined}>
              <ProductCard href={href} p={p} tickRoom={can} />
              {can && (
                <button type="button" onClick={(e) => toggle(p.id, e.shiftKey)} aria-pressed={on} aria-label={`${on ? "Leave out" : "Choose"} ${p.title}`} data-choose-tick
                  className={`absolute left-[22px] top-[22px] h-[22px] w-[22px] rounded-full grid place-items-center transition-opacity focus-visible:opacity-100 ${on
                    ? "bg-[#161616] text-white opacity-100"
                    : `border-[1.5px] border-[#B9AFA3] bg-white/95 text-transparent hover:border-[#161616] ${n ? "opacity-100" : "opacity-0 group-hover/tile:opacity-100"}`}`}>
                  <IconCheck size={12} />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {asking && n > 0 && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[rgba(22,22,22,.38)]" onPointerDown={(e) => { if (e.target === e.currentTarget && !busy) setAsking(null); }}>
          <div role="alertdialog" aria-modal="true" aria-labelledby="choose-ask-title" data-choose-ask className="w-[460px] max-w-[calc(100vw-48px)] rounded-[20px] border border-hairline bg-surface p-7 shadow-lift">
            {asking.free > 0 ? (
              <>
                <h2 id="choose-ask-title" className="font-display text-[28px] leading-[1.1]">Delete {many(asking.free)}?</h2>
                <p className="mt-3 text-[15px] leading-relaxed text-ink">
                  {asking.free === 1 ? "It" : "They"} will be removed completely, with {asking.free === 1 ? "its" : "their"} photos. Nobody will be able to get {asking.free === 1 ? "it" : "them"} back.
                </p>
                {asking.used > 0 && (
                  <p className="mt-3 text-[14px] leading-relaxed text-ink-secondary">
                    {many(asking.used)} of the ones you chose {asking.used === 1 ? "is" : "are"} used in a project, so {asking.used === 1 ? "it stays" : "they stay"}. You will find {asking.used === 1 ? "it" : "them"} in the Library Archive.
                  </p>
                )}
                <div className="mt-6 flex gap-2.5">
                  <button type="button" className="btn-primary" disabled={busy} onClick={() => run("delete")} data-choose-yes>{busy ? "Deleting…" : "Yes, delete for good"}</button>
                  <button type="button" autoFocus className="btn-quiet" disabled={busy} onClick={() => setAsking(null)}>Cancel</button>
                </div>
              </>
            ) : (
              <>
                <h2 id="choose-ask-title" className="font-display text-[28px] leading-[1.1]">{asking.used === 1 ? "This product is" : "These products are"} used in a project</h2>
                <p className="mt-3 text-[15px] leading-relaxed text-ink">
                  A product that a project has used cannot be deleted, so the project keeps its record. {archive ? `${asking.used === 1 ? "It stays" : "They stay"} here in the Library Archive.` : `You can move ${asking.used === 1 ? "it" : "them"} to the Library Archive instead.`}
                </p>
                <div className="mt-6 flex gap-2.5">
                  {!archive && canArchive && <button type="button" className="btn-primary" disabled={busy} onClick={() => run("archive")}>Move to Library Archive</button>}
                  <button type="button" autoFocus className="btn-quiet" disabled={busy} onClick={() => setAsking(null)}>{archive ? "Close" : "Cancel"}</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {(n > 0 || note) && (
        <div role="region" aria-label="Chosen products" data-choose-bar
          className="fixed bottom-7 left-1/2 z-40 -translate-x-1/2 flex items-center gap-2.5 whitespace-nowrap rounded-[16px] bg-[#161616] py-2.5 pl-5 pr-3 text-[14px] text-white shadow-[0_14px_40px_rgba(22,22,22,.28)]">
          {n === 0 ? (
            <><span className="py-2 pr-2" role="status">{note}</span></>
          ) : (
            <>
              <span className="mr-3" role="status">{note ?? <><span className="num">{n}</span> {n === 1 ? "product" : "products"} chosen</>}</span>
              {projects.length > 0 && (
                <span className="relative">
                  <button type="button" className={ghost} disabled={busy} aria-expanded={picking} onClick={() => setPicking((v) => !v)} data-choose-add>Add to a project</button>
                  {picking && (
                    <span role="menu" data-choose-projects
                      className="absolute bottom-[calc(100%+14px)] left-0 flex max-h-[320px] w-[300px] flex-col overflow-y-auto rounded-[14px] border border-hairline bg-surface p-1.5 text-ink shadow-[0_14px_40px_rgba(22,22,22,.18)]">
                      {projects.map((pr) => (
                        <button key={pr.id} type="button" role="menuitem" onClick={() => addTo(pr)}
                          className="truncate rounded-[9px] px-3 py-2 text-left text-[14px] hover:bg-hover">{pr.name}</button>
                      ))}
                    </span>
                  )}
                </span>
              )}
              {canArchive && !archive && <button type="button" className={ghost} disabled={busy} onClick={() => run("archive")} data-choose-archive>Move to Library Archive</button>}
              {canArchive && archive && <button type="button" className={ghost} disabled={busy} onClick={() => run("restore")} data-choose-restore>Move back to the Library</button>}
              {canDelete && <button type="button" className={ghost} disabled={busy} onClick={askDelete} data-choose-delete>Delete</button>}
              <button type="button" className="h-9 px-2.5 text-[14px] opacity-75 hover:opacity-100" onClick={() => { setChosen(new Set()); setLast(null); }}>Clear</button>
            </>
          )}
        </div>
      )}
    </>
  );
}
