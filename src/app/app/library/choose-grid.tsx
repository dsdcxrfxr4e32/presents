"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ProductCard, type ProductCardData } from "@/components/product-card";
import { IconCheck } from "@/components/icons";
import { archiveMany, deleteMany } from "./choose-actions";

/**
 * The Library's tiles, with a tick under the pointer (founder, 27 Dec 2026, his pick of three). Ticking one brings up a
 * dark bar at the foot of the page for all the chosen products: Move to Library Archive, Delete (the admin's, asks once), Clear.
 */
export function ChooseGrid({ cards, archive, canArchive, canDelete }: {
  cards: { href: string; p: ProductCardData }[]; archive: boolean; canArchive: boolean; canDelete: boolean;
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const can = canDelete || (canArchive && !archive);
  const n = chosen.size;

  useEffect(() => {
    if (!n && !note) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setChosen(new Set()); setAsking(false); setNote(null); } };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [n, note]);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 7000);
    return () => clearTimeout(t);
  }, [note]);

  const toggle = (id: string) => { setAsking(false); setNote(null); setChosen((c) => { const s = new Set(c); if (s.has(id)) s.delete(id); else s.add(id); return s; }); };
  const many = (k: number) => `${k} ${k === 1 ? "product" : "products"}`;
  const run = (what: "archive" | "delete") => start(async () => {
    const r = what === "archive" ? await archiveMany([...chosen]) : await deleteMany([...chosen]);
    setAsking(false);
    if (!r.ok) { setNote(r.error); return; }
    setChosen(new Set());
    setNote(what === "archive" ? `${many(r.archived)} moved to the Library Archive.`
      : [r.deleted ? `${many(r.deleted)} deleted.` : null,
        r.archived ? `${many(r.archived)} ${r.archived === 1 ? "is" : "are"} used in a project and ${archive ? "stay" : r.archived === 1 ? "was moved" : "were moved"} ${archive ? "in" : "to"} the Library Archive.` : null].filter(Boolean).join(" "));
    router.refresh();
  });

  const ghost = "h-9 rounded-[10px] border border-white/35 px-3.5 text-[14px] hover:bg-white/10 disabled:opacity-50";
  return (
    <>
      <div className="mt-6 grid gap-5 grid-cols-[repeat(auto-fill,minmax(250px,1fr))]" data-choose-grid>
        {cards.map(({ href, p }) => {
          const on = chosen.has(p.id);
          return (
            <div key={p.id} className={`group/tile relative h-full rounded-[24px] ${on ? "outline outline-[2.5px] outline-offset-2 outline-[#161616]" : ""}`} data-chosen={on || undefined}>
              <ProductCard href={href} p={p} tickRoom={can} />
              {can && (
                <button type="button" onClick={() => toggle(p.id)} aria-pressed={on} aria-label={`${on ? "Leave out" : "Choose"} ${p.title}`} data-choose-tick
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
      {(n > 0 || note) && (
        <div role="region" aria-label="Chosen products" data-choose-bar
          className="fixed bottom-7 left-1/2 z-40 -translate-x-1/2 flex items-center gap-2.5 whitespace-nowrap rounded-[16px] bg-[#161616] py-2.5 pl-5 pr-3 text-[14px] text-white shadow-[0_14px_40px_rgba(22,22,22,.28)]">
          {n === 0 ? (
            <><span className="py-2 pr-2" role="status">{note}</span></>
          ) : asking ? (
            <>
              <span className="mr-3">Delete {many(n)} for good? Any that a project has used go to the Library Archive instead.</span>
              <button type="button" className="h-9 rounded-[10px] bg-white px-3.5 text-[14px] font-medium text-[#161616] disabled:opacity-50" disabled={busy} onClick={() => run("delete")} data-choose-yes>{busy ? "Deleting…" : "Delete"}</button>
              <button type="button" className="h-9 px-2.5 text-[14px] opacity-75 hover:opacity-100" disabled={busy} onClick={() => setAsking(false)}>Cancel</button>
            </>
          ) : (
            <>
              <span className="mr-3" role="status">{note ?? <><span className="num">{n}</span> {n === 1 ? "product" : "products"} chosen</>}</span>
              {canArchive && !archive && <button type="button" className={ghost} disabled={busy} onClick={() => run("archive")} data-choose-archive>Move to Library Archive</button>}
              {canDelete && <button type="button" className={ghost} disabled={busy} onClick={() => setAsking(true)} data-choose-delete>Delete</button>}
              <button type="button" className="h-9 px-2.5 text-[14px] opacity-75 hover:opacity-100" onClick={() => setChosen(new Set())}>Clear</button>
            </>
          )}
        </div>
      )}
    </>
  );
}
