"use client";
import Image from "next/image";
import { IconClose } from "@/components/icons";
import { useEffect, useRef, useState } from "react";
import { searchLibrary, type LibraryPick } from "./drop-actions";
import { CARD_MIME } from "./drops";

/**
 * The studio's library beside the board. A product is dragged from here onto an area, or added with its button;
 * either way the project points to the same library card, so nothing is copied.
 */
export function LibraryPanel({ projectId, added, onAdd, onClose }: {
  projectId: string;
  /** Cards added to the project since the panel opened, so they show as taken without asking the server again. */
  added: Set<string>;
  onAdd: (cardId: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [picks, setPicks] = useState<LibraryPick[] | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    const t = window.setTimeout(() => {
      searchLibrary({ projectId, q }).then((rows) => { if (seq.current === mine) setPicks(rows); }).catch(() => { if (seq.current === mine) setPicks([]); });
    }, q ? 250 : 0);
    return () => window.clearTimeout(t);
  }, [projectId, q]);

  return (
    <aside aria-label="Library" data-library-panel data-no-gesture
      className="absolute right-0 top-0 bottom-0 z-30 w-[300px] border-l border-hairline bg-surface shadow-lift flex flex-col">
      <div className="px-4 pt-4 pb-3 border-b border-hairline">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="font-display text-[19px] leading-tight">From the library</h2>
            <p className="text-[12px] text-ink-muted mt-1">Drag a product onto an area, or press + to add it.</p>
          </div>
          <button type="button" className="tile-btn" aria-label="Close the library" onClick={onClose}><IconClose /></button>
        </div>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, brand, group or supplier"
          aria-label="Search the library" className="input mt-3 h-9 text-[13px]" />
      </div>
      <ul className="flex-1 overflow-y-auto p-2 space-y-0.5">
        {picks === null && <li className="px-3 py-4 text-[13px] text-ink-muted">Loading…</li>}
        {picks?.length === 0 && <li className="px-3 py-4 text-[13px] text-ink-muted">{q ? "Nothing in the library matches that." : "The library is empty. Products you add to any project are kept here."}</li>}
        {picks?.map((p) => {
          const here = p.onProject || added.has(p.cardId);
          return (
            <li key={p.cardId} data-library-pick={p.cardId} draggable={!here}
              onDragStart={(e) => { e.dataTransfer.setData(CARD_MIME, p.cardId); e.dataTransfer.effectAllowed = "copy"; }}
              className={`flex items-center gap-3 rounded-[10px] p-2 select-none ${here ? "opacity-50" : "cursor-grab hover:bg-hover"}`}>
              <span className="relative h-12 w-12 shrink-0 rounded-[8px] bg-matte overflow-hidden">
                {p.imageUrl && <Image src={p.imageUrl} alt="" fill sizes="96px" draggable={false} className="object-contain p-1 mix-blend-multiply pointer-events-none" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] leading-snug truncate">{p.title}</span>
                <span className="block text-[12px] text-ink-muted truncate">{[p.brand, p.groupName].filter(Boolean).join(" · ") || "Brand not set"}</span>
              </span>
              {here
                ? <span className="text-[11px] text-ink-muted shrink-0">On the board</span>
                : <button type="button" className="tile-btn" aria-label={`Add ${p.title} to this project`} onClick={() => onAdd(p.cardId)}>+</button>}
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
