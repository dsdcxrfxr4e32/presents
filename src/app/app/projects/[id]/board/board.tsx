"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { uuidv7 } from "uuidv7";
import { CanvasView } from "./canvas-view";
import { AreasView, ListView } from "./list-views";
import { createFrame, movePlacement, placeProduct, renameFrame, saveFrame, takeOutOfArea, type BoardResult } from "./actions";
import {
  NEW_H, NEW_W, ZOOM_MAX, ZOOM_MIN, drawnRect, freeSpot, reveal, toWorld, zoomAt, type Camera, type Frame, type Item, type Placement,
} from "@/lib/board-geometry";

type View = "canvas" | "areas" | "list";
export type Can = { seeProducts: boolean; edit: boolean; createArea: boolean; addProduct: boolean; findAlternatives: boolean };
type Toast = { id: number; text: string };

const VIEWS: { key: View; label: string }[] = [
  { key: "canvas", label: "Canvas" }, { key: "areas", label: "Areas" }, { key: "list", label: "List" },
];
const OFFLINE = "That change couldn't be saved. Check your connection and try again.";

export function Board({ project, initialZones, initialItems, initialPlacements, initialView, can, lockNote }: {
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
  const items = initialItems;
  const [view, setView] = useState<View>(initialView);
  const [cam, setCam] = useState<Camera | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [naming, setNaming] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const toastSeq = useRef(0);
  // The change handlers read the latest board from here, so they keep one identity and the canvas can skip re-rendering frames.
  const latest = useRef({ zones, placements });
  useEffect(() => { latest.current = { zones, placements }; });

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
    <div className="-m-8 h-[calc(100vh-3.5rem)] flex flex-col bg-canvas">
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
          {can.addProduct && <Link href={`/app/library/new?project=${project.id}`} className="btn-primary min-h-[36px] text-[13px] px-4">Add product</Link>}
        </div>
      </header>

      <div className="flex-1 min-h-0 relative">
        {view === "canvas" && (
          <CanvasView
            projectId={project.id}
            zones={zones} setZones={setZones} items={items} placements={placements}
            can={can} cam={cam} setCam={setCam} viewport={viewport} fitSignal={fitSignal}
            onFrameChanged={onFrameChanged} onRename={onRename} onReposition={onReposition} onPlace={onPlace} onTakeOut={onTakeOut}
            onAddArea={() => setNaming(true)}
          />
        )}
        {view === "areas" && <AreasView zones={zones} items={items} placements={placements} projectId={project.id} canAdd={can.addProduct} />}
        {view === "list" && <ListView zones={zones} items={items} placements={placements} altFor={can.findAlternatives ? project.id : null} projectId={project.id} />}
        {lockNote && view === "canvas" && (
          <p className="absolute right-4 top-4 z-20 max-w-[320px] text-[12px] text-ink-secondary rounded-[10px] bg-surface/90 border border-hairline px-3 py-2 shadow-card">{lockNote}</p>
        )}
      </div>

      <div aria-live="polite" className="fixed right-5 bottom-5 z-50 flex flex-col items-end gap-2">
        {toasts.map((t) => (
          <div key={t.id} className="max-w-[360px] rounded-[12px] bg-ink text-[13px] text-surface px-4 py-3 shadow-lift">{t.text}</div>
        ))}
      </div>
    </div>
  );
}

