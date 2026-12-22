"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { uuidv7 } from "uuidv7";
import { CanvasView } from "./canvas-view";
import { GridView, ListView } from "./list-views";
import { LibraryPanel } from "./library-panel";
import { ActionBar } from "./action-bar";
import type { SelectResult } from "./select-actions";
import { createFrame, movePlacement, placeProduct, renameFrame, saveFrame, setAside, takeOutOfArea, type BoardResult } from "./actions";
import { dropFromLibrary, dropLink, dropPhoto, nameDropped, type DropResult } from "./drop-actions";
import { carriesSomething, readDrop, readPaste, type Dropped } from "./drops";
import { downscale } from "@/lib/images-client";
import {
  NEW_H, NEW_W, ZOOM_MAX, ZOOM_MIN, drawnRect, freeSpot, reveal, toWorld, zoomAt, type Camera, type Frame, type Item, type Placement,
} from "@/lib/board-geometry";

type View = "canvas" | "areas" | "types" | "list";
export type Can = {
  seeProducts: boolean; edit: boolean; createArea: boolean; addProduct: boolean; findAlternatives: boolean; setAside: boolean;
  /** What the person may do to a selection of products. `seeCost`: may see what suppliers charge. */
  setPrice: boolean; seeCost: boolean; askPrices: boolean; show: boolean; recordAnswer: boolean; approve: boolean; unapprove: boolean; order: boolean;
};
const mayChoose = (c: Can) => c.setPrice || c.askPrices || c.show || c.recordAnswer || c.approve || c.unapprove || c.order || c.setAside;
type Toast = { id: number; text: string };

const VIEWS: { key: View; label: string }[] = [
  { key: "canvas", label: "Canvas" }, { key: "areas", label: "Areas" }, { key: "types", label: "Types" }, { key: "list", label: "List" },
];
const OFFLINE = "That change couldn't be saved. Check your connection and try again.";
const PICTURES_PER_READING = 8;
type Work = { text: string; done: number; total: number };

/** Runs jobs a few at a time, so a pile of pictures doesn't flood the connection. */
async function inTurns<T>(jobs: T[], width: number, run: (job: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, jobs.length) }, async () => {
    while (next < jobs.length) await run(jobs[next++]);
  }));
}

export function Board({ project, initialZones, initialItems, initialPlacements, initialView, can, lockNote, usualPct }: {
  /** The studio's usual percentage on top of a supplier's price, offered first when a client price is set. */
  usualPct: string | null;
  project: { id: string; name: string; code: string };
  initialZones: Frame[];
  initialItems: Item[];
  initialPlacements: Placement[];
  initialView: View;
  can: Can;
  lockNote: string | null;
}) {
  const [zones, setZones] = useState(initialZones);
  const [placements, setPlacements] = useState(initialPlacements);
  const [items, setItems] = useState(initialItems);
  const [work, setWork] = useState<Work | null>(null);
  const [library, setLibrary] = useState(false);
  const [fromLibrary, setFromLibrary] = useState<Set<string>>(() => new Set());
  const [over, setOver] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const picker = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const [view, setView] = useState<View>(initialView);
  const [cam, setCam] = useState<Camera | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [naming, setNaming] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const toastSeq = useRef(0);
  // The change handlers read the latest board from here, so they keep one identity and the canvas can skip re-rendering frames.
  const latest = useRef({ zones, placements, items });
  useEffect(() => { latest.current = { zones, placements, items }; });

  const toast = useCallback((text: string) => {
    const id = ++toastSeq.current;
    setToasts((t) => [...t.slice(-2), { id, text }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);

  /** Optimistic: the board has already changed; if the server refuses, put it back and say why (spec 6.6). */
  const run = useCallback((call: () => Promise<BoardResult>, undo: () => void) => {
    call().then((r) => { if (!r.ok) { undo(); toast(r.error); } }).catch(() => { undo(); toast(OFFLINE); });
  }, [toast]);

  // Keep the chosen view in the address bar without reloading anything.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (view === "canvas") url.searchParams.delete("view"); else url.searchParams.set("view", view);
    window.history.replaceState(null, "", url);
  }, [view]);

  /* ---------- changes ---------- */

  const onFrameChanged = useCallback((next: Frame, before: Frame) => {
    if (next.x === before.x && next.y === before.y && next.w === before.w && next.h === before.h) return;
    run(() => saveFrame({ projectId: project.id, zoneId: next.id, x: next.x, y: next.y, w: next.w, h: next.h }),
      () => setZones((zs) => zs.map((z) => (z.id === before.id ? before : z))));
  }, [project.id, run]);

  const onRename = useCallback((zoneId: string, name: string) => {
    const clean = name.trim().slice(0, 120);
    const before = latest.current.zones.find((z) => z.id === zoneId);
    if (!before || !clean || clean === before.name) return;
    setZones((zs) => zs.map((z) => (z.id === zoneId ? { ...z, name: clean } : z)));
    run(() => renameFrame({ projectId: project.id, zoneId, name: clean }),
      () => setZones((zs) => zs.map((z) => (z.id === zoneId ? { ...z, name: before.name } : z))));
  }, [project.id, run]);

  const onReposition = useCallback((placementId: string, x: number, y: number) => {
    const before = latest.current.placements.find((p) => p.id === placementId);
    if (!before) return;
    setPlacements((ps) => ps.map((p) => (p.id === placementId ? { ...p, x, y } : p)));
    run(() => movePlacement({ projectId: project.id, placementId, x, y }),
      () => setPlacements((ps) => ps.map((p) => (p.id === placementId ? before : p))));
  }, [project.id, run]);

  const onPlace = useCallback((linkId: string, toZoneId: string, fromZoneId: string | null, x: number, y: number, copy: boolean) => {
    const { placements, zones } = latest.current;
    const existing = placements.find((p) => p.linkId === linkId && p.zoneId === toZoneId);
    const from = fromZoneId ? placements.find((p) => p.linkId === linkId && p.zoneId === fromZoneId) ?? null : null;
    const moving = Boolean(from) && !copy;
    const added: Placement = existing ? { ...existing, x, y } : { id: uuidv7(), linkId, zoneId: toZoneId, x, y };
    setPlacements((ps) => [
      ...ps.filter((p) => p.id !== added.id && !(moving && from && p.id === from.id)),
      added,
    ]);
    if (existing && copy) toast(`It's already in ${zones.find((z) => z.id === toZoneId)?.name ?? "that area"}, so it was moved there.`);
    run(() => placeProduct({ projectId: project.id, linkId, toZoneId, fromZoneId: from ? fromZoneId : null, placementId: added.id, x, y, copy }),
      () => setPlacements((ps) => [
        ...ps.filter((p) => p.id !== added.id),
        ...(existing ? [existing] : []),
        ...(moving && from ? [from] : []),
      ]));
  }, [project.id, run, toast]);

  const onTakeOut = useCallback((linkId: string, zoneId: string) => {
    const before = latest.current.placements.find((p) => p.linkId === linkId && p.zoneId === zoneId);
    if (!before) return;
    setPlacements((ps) => ps.filter((p) => p.id !== before.id));
    run(() => takeOutOfArea({ projectId: project.id, linkId, zoneId }), () => setPlacements((ps) => [...ps, before]));
  }, [project.id, run]);

  const onSetAside = useCallback((linkId: string) => {
    const { items, placements } = latest.current;
    const item = items.find((it) => it.linkId === linkId);
    if (!item) return;
    const had = placements.filter((p) => p.linkId === linkId);
    setItems((its) => its.filter((it) => it.linkId !== linkId));
    setPlacements((ps) => ps.filter((p) => p.linkId !== linkId));
    setSelected((old) => { if (!old.has(linkId)) return old; const next = new Set(old); next.delete(linkId); return next; });
    toast(`${item.title} is set aside. It is kept in this project's archive.`);
    run(() => setAside({ projectId: project.id, linkId }), () => {
      setItems((its) => (its.some((it) => it.linkId === linkId) ? its : [...its, item]));
      setPlacements((ps) => [...ps.filter((p) => p.linkId !== linkId), ...had]);
    });
  }, [project.id, run, toast]);

  /* ---------- choosing products and acting on them ---------- */

  const choosing = mayChoose(can);
  const onToggle = useCallback((linkId: string) => {
    setSelected((old) => { const next = new Set(old); if (!next.delete(linkId)) next.add(linkId); return next; });
  }, []);
  /** Chooses every one of `ids`, or lets them all go when they are all chosen already. */
  const onChooseMany = useCallback((ids: string[]) => {
    setSelected((old) => {
      const next = new Set(old);
      if (ids.length && ids.every((id) => next.has(id))) ids.forEach((id) => next.delete(id)); else ids.forEach((id) => next.add(id));
      return next;
    });
  }, []);
  const clearChosen = useCallback(() => setSelected((old) => (old.size ? new Set() : old)), []);
  const chosen = items.filter((it) => selected.has(it.linkId));

  /** After an action: each product takes its new standing, and the ones set aside leave the board. */
  const onActed = useCallback((r: Extract<SelectResult, { ok: true }>) => {
    const gone = new Set(r.gone ?? []);
    setItems((its) => its.filter((it) => !gone.has(it.linkId)).map((it) => {
      const st = r.standing[it.linkId];
      return st ? { ...it, standing: st, clientPrice: st.clientPrice } : it;
    }));
    if (gone.size) {
      setPlacements((ps) => ps.filter((p) => !gone.has(p.linkId)));
      setSelected((old) => new Set([...old].filter((id) => !gone.has(id))));
    }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.closest("dialog"))) return;
      if (e.key === "Escape") clearChosen();
      if (choosing && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") { e.preventDefault(); setSelected(new Set(latest.current.items.map((it) => it.linkId))); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [choosing, clearChosen]);

  /* ---------- taking in photos, links and library products ---------- */

  const landed = useCallback((r: DropResult): r is Extract<DropResult, { ok: true }> => {
    if (!r.ok) return false;
    setItems((its) => (its.some((it) => it.linkId === r.item.linkId) ? its : [...its, r.item]));
    if (r.placement) setPlacements((ps) => [...ps, r.placement!]);
    return true;
  }, []);

  /** Everything dropped, pasted or picked comes through here. `zoneId` is the area it was dropped in, if any. */
  const takeIn = useCallback(async (d: Dropped, zoneId: string | null) => {
    if (!can.addProduct) { toast("You don't have permission to add products to this project."); return; }
    if (!d.cardId && !d.files.length && !d.urls.length) { toast("Drop pictures, a web link, or a product from the library."); return; }
    if (busy.current) { toast("Still adding the last ones. Drop these again in a moment."); return; }
    busy.current = true;
    const problems: string[] = [];
    try {
      if (d.cardId) {
        const r = await dropFromLibrary({ projectId: project.id, zoneId, cardId: d.cardId });
        if (landed(r)) setFromLibrary((old) => new Set(old).add(r.item.cardId)); else problems.push(r.error);
      }
      for (let i = 0; i < d.urls.length; i++) {
        setWork({ text: d.urls.length > 1 ? "Reading the links" : "Reading the link", done: i, total: d.urls.length });
        const r = await dropLink({ projectId: project.id, zoneId, url: d.urls[i] });
        if (!landed(r)) problems.push(r.error); else if (r.note) problems.push(r.note);
      }
      if (d.files.length) {
        let done = 0, unread = 0;
        const added: { cardId: string; file: File }[] = [];
        setWork({ text: "Adding pictures", done, total: d.files.length });
        await inTurns(d.files, 3, async (file) => {
          try {
            const blob = await downscale(file, 1600, 1600, 0.85);
            const fd = new FormData();
            fd.set("projectId", project.id);
            if (zoneId) fd.set("zoneId", zoneId);
            fd.set("name", file.name);
            fd.set("photo", new File([blob], "photo.jpg", { type: "image/jpeg" }));
            const r = await dropPhoto(fd);
            if (landed(r)) added.push({ cardId: r.item.cardId, file }); else problems.push(r.error);
          } catch { unread++; }
          setWork({ text: "Adding pictures", done: ++done, total: d.files.length });
        });
        if (unread) problems.push(`${unread} ${unread === 1 ? "file" : "files"} couldn't be read as ${unread === 1 ? "a picture" : "pictures"}.`);

        // The card filler looks at the new pictures a few at a time and gives each a plain name and a group.
        for (let i = 0; i < added.length; i += PICTURES_PER_READING) {
          setWork({ text: "Naming and sorting them", done: i, total: added.length });
          const batch = added.slice(i, i + PICTURES_PER_READING);
          const fd = new FormData();
          try {
            for (const b of batch) {
              fd.append("cardId", b.cardId);
              fd.append("thumb", new File([await downscale(b.file, 384, 384, 0.7)], "thumb.jpg", { type: "image/jpeg" }));
            }
            const r = await nameDropped(fd);
            if (!r.ok) { problems.push(r.error); break; }
            const byCard = new Map(r.named.map((n) => [n.cardId, n]));
            setItems((its) => its.map((it) => {
              const n = byCard.get(it.cardId);
              return n ? { ...it, title: n.title, groupName: n.groupName ?? it.groupName } : it;
            }));
          } catch { problems.push("The pictures are in, but they couldn't be named just now."); break; }
        }
      }
    } catch {
      problems.push(OFFLINE);
    } finally {
      busy.current = false;
      setWork(null);
    }
    [...new Set(problems)].slice(0, 3).forEach(toast);
  }, [can.addProduct, landed, project.id, toast]);

  // Paste works anywhere on the board, as long as the person isn't typing in a field.
  useEffect(() => {
    if (!can.addProduct) return;
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (!e.clipboardData) return;
      const d = readPaste(e.clipboardData);
      if (!d.files.length && !d.urls.length) return;
      e.preventDefault();
      void takeIn(d, null);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [can.addProduct, takeIn]);

  const onExternalDrop = useCallback((dt: DataTransfer, zoneId: string | null) => {
    setOver(false);
    void readDrop(dt).then((d) => takeIn(d, zoneId));
  }, [takeIn]);

  const addArea = (raw: string) => {
    const name = raw.trim().slice(0, 120);
    setNaming(false);
    if (!name) return;
    if (zones.some((z) => z.name.toLowerCase() === name.toLowerCase())) { toast("An area with that name already exists in this project."); return; }
    const el = viewport.current;
    const rects = zones.map((z) => drawnRect(z, placements));
    // Aim for the middle of the screen; from the Areas view, which has no canvas, aim beside the last area.
    const last = rects[rects.length - 1];
    const near = el && cam ? toWorld(cam, el.clientWidth / 2, el.clientHeight / 2)
      : last ? { x: last.x + last.w / 2, y: last.y + last.h / 2 } : { x: NEW_W / 2, y: NEW_H / 2 };
    const spot = freeSpot(rects, near);
    const frame: Frame = { id: uuidv7(), name, x: spot.x, y: spot.y, w: NEW_W, h: NEW_H };
    setZones((zs) => [...zs, frame]);
    if (el && cam) setCam(reveal(cam, frame, el.clientWidth, el.clientHeight));
    run(() => createFrame({ projectId: project.id, zoneId: frame.id, name, x: frame.x, y: frame.y }),
      () => setZones((zs) => zs.filter((z) => z.id !== frame.id)));
  };

  /* ---------- zoom controls ---------- */

  const zoomBy = (factor: number) => {
    const el = viewport.current;
    if (!el || !cam) return;
    setCam(zoomAt(cam, el.clientWidth / 2, el.clientHeight / 2, cam.z * factor));
  };
  const [fitSignal, setFitSignal] = useState(0);

  return (
    <div className="-m-8 h-[calc(100vh-3.5rem)] flex flex-col bg-canvas" data-board data-dragging-over={over || undefined}
      onDragOver={(e) => { if (can.addProduct && carriesSomething(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(e) => { if (can.addProduct && carriesSomething(e.dataTransfer)) { e.preventDefault(); onExternalDrop(e.dataTransfer, null); } }}>
      <header className="h-14 shrink-0 border-b border-hairline bg-surface/80 backdrop-blur px-4 flex items-center gap-4">
        <div className="flex-1 min-w-0 flex items-center gap-2.5">
          <Link href={`/app/projects/${project.id}`} aria-label="Back to the project"
            className="h-8 w-8 grid place-items-center rounded-[8px] text-ink-secondary hover:bg-hover hover:text-ink">←</Link>
          <h1 className="font-display text-[21px] leading-none truncate">{project.name}</h1>
          <span className="font-mono text-[11px] text-ink-muted shrink-0">{project.code}</span>
          {lockNote && <span className="pill pill-neutral shrink-0" title={lockNote}>View only</span>}
        </div>

        <div role="tablist" aria-label="Board view" className="shrink-0 flex rounded-[10px] bg-subtle border border-hairline p-0.5">
          {VIEWS.map((v) => (
            <button key={v.key} role="tab" aria-selected={view === v.key} onClick={() => setView(v.key)}
              className={`h-8 px-3.5 rounded-[8px] text-[13px] font-medium ${view === v.key ? "bg-surface text-ink shadow-card" : "text-ink-secondary hover:text-ink"}`}>
              {v.label}
            </button>
          ))}
        </div>

        <div className="flex-1 min-w-0 flex items-center justify-end gap-2">
          {view === "canvas" && cam && (
            <div className="flex items-center rounded-[10px] border border-hairline bg-surface">
              <button className="h-8 w-8 grid place-items-center text-ink-secondary hover:text-ink disabled:opacity-40" onClick={() => zoomBy(1 / 1.2)} disabled={cam.z <= ZOOM_MIN} aria-label="Zoom out">−</button>
              <button className="h-8 min-w-[52px] px-1 text-[12px] num text-ink-secondary hover:text-ink" onClick={() => setFitSignal((n) => n + 1)} title="Show every area">
                {Math.round(cam.z * 100)}%
              </button>
              <button className="h-8 w-8 grid place-items-center text-ink-secondary hover:text-ink disabled:opacity-40" onClick={() => zoomBy(1.2)} disabled={cam.z >= ZOOM_MAX} aria-label="Zoom in">+</button>
            </div>
          )}
          {can.createArea && view !== "list" && (naming ? (
            <form onSubmit={(e) => { e.preventDefault(); addArea(String(new FormData(e.currentTarget).get("name") ?? "")); }}>
              <input name="name" autoFocus maxLength={120} placeholder="Area name, e.g. Terrace" aria-label="New area name"
                onBlur={(e) => addArea(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Escape") setNaming(false); }}
                className="input h-9 w-[220px]" />
            </form>
          ) : (
            <button className="btn-quiet" onClick={() => setNaming(true)}>+ Area</button>
          ))}
          {can.addProduct && (
            <>
              <button type="button" className="btn-quiet" aria-pressed={library} onClick={() => setLibrary((v) => !v)} data-open-library>Library</button>
              <button type="button" className="btn-quiet" onClick={() => picker.current?.click()} data-add-pictures>Add pictures</button>
              <input ref={picker} type="file" accept="image/*" multiple hidden data-picture-input
                onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; void takeIn({ files, urls: [], cardId: null }, null); }} />
              <Link href={`/app/library/new?project=${project.id}`} className="btn-primary min-h-[36px] text-[13px] px-4">Add product</Link>
            </>
          )}
        </div>
      </header>

      <div className="flex-1 min-h-0 relative">
        {view === "canvas" && (
          <CanvasView
            projectId={project.id}
            zones={zones} setZones={setZones} items={items} placements={placements}
            can={can} cam={cam} setCam={setCam} viewport={viewport} fitSignal={fitSignal}
            onFrameChanged={onFrameChanged} onRename={onRename} onReposition={onReposition} onPlace={onPlace} onTakeOut={onTakeOut}
            onAddArea={() => setNaming(true)} onExternalDrop={onExternalDrop} onSetAside={onSetAside}
            selected={selected} onToggle={choosing ? onToggle : null} onChooseMany={choosing ? onChooseMany : null}
          />
        )}
        {(view === "areas" || view === "types") && (
          <GridView by={view === "areas" ? "area" : "type"} zones={zones} items={items} placements={placements} projectId={project.id}
            canAdd={can.addProduct} onSetAside={can.setAside ? onSetAside : null}
            selected={selected} onToggle={choosing ? onToggle : null} onChooseMany={choosing ? onChooseMany : null} />
        )}
        {view === "list" && <ListView zones={zones} items={items} placements={placements} altFor={can.findAlternatives ? project.id : null} projectId={project.id} onSetAside={can.setAside ? onSetAside : null}
          seeCost={can.seeCost} selected={selected} onToggle={choosing ? onToggle : null} onChooseMany={choosing ? onChooseMany : null} />}
        {choosing && <ActionBar projectId={project.id} chosen={chosen} can={can} usualPct={usualPct} onDone={onActed} onClear={clearChosen} toast={toast} />}
        {library && can.addProduct && (
          <LibraryPanel projectId={project.id} added={fromLibrary} onClose={() => setLibrary(false)}
            onAdd={(cardId) => void takeIn({ files: [], urls: [], cardId }, null)} />
        )}
        {over && can.addProduct && (
          <div className="pointer-events-none absolute inset-3 z-20 rounded-[20px] border-2 border-dashed border-[var(--ink-secondary)] bg-surface/40 grid place-items-end justify-center pb-8" data-drop-hint>
            <span className="rounded-full bg-ink text-surface text-[13px] px-4 h-9 inline-flex items-center shadow-lift">Drop on an area to put it there, or anywhere to add it to the project</span>
          </div>
        )}
        {lockNote && view === "canvas" && (
          <p className="absolute right-4 top-4 z-20 max-w-[320px] text-[12px] text-ink-secondary rounded-[10px] bg-surface/90 border border-hairline px-3 py-2 shadow-card">{lockNote}</p>
        )}
      </div>

      {work && (
        <div role="status" data-board-work className="fixed left-1/2 -translate-x-1/2 bottom-6 z-50 w-[320px] rounded-[14px] bg-surface border border-hairline shadow-lift px-4 py-3">
          <p className="text-[13px] flex justify-between gap-3"><span>{work.text}…</span><span className="num text-ink-muted">{work.done} of {work.total}</span></p>
          <div className="mt-2 h-[3px] rounded-full bg-subtle overflow-hidden">
            <div className="h-full rounded-full bg-ink/70 transition-[width] duration-300" style={{ width: `${work.total ? Math.max(4, (work.done / work.total) * 100) : 4}%` }} />
          </div>
        </div>
      )}

      <div aria-live="polite" className="fixed right-5 bottom-5 z-50 flex flex-col items-end gap-2">
        {toasts.map((t) => (
          <div key={t.id} className="max-w-[360px] rounded-[12px] bg-ink text-[13px] text-surface px-4 py-3 shadow-lift">{t.text}</div>
        ))}
      </div>
    </div>
  );
}

