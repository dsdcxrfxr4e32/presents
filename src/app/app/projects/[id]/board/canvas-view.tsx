"use client";
import { productHref } from "@/lib/links";
import Image from "next/image";
import Link from "next/link";
import { AltButton } from "./alt-button";
import { carriesSomething, type Dropped } from "./drops";
import { EmptyHints } from "./empty-hints";
import { STEP_LABEL, STEP_PILL } from "@/lib/item-steps";
import { standingTitle, stepOfItem, StepWord } from "./standing";
import { useRouter } from "next/navigation";
import {
  memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type Dispatch, type RefObject, type SetStateAction,
} from "react";
import type { Can } from "./board";
import {
  HEADER_H, TILE_IMG_H, TILE_W, ZOOM_MAX, ZOOM_MIN, MIN_H, MIN_W, FRAME_GAP, resizeWithin, snap, snapUp, clampInside, displaySize, dropIndex, fitCamera, gridOrder, heightFor, resolvePositions, toWorld, zoomAt,
  type Camera, type Frame, type Item, type Placement, type Point,
} from "@/lib/board-geometry";

type Target = { kind: "tray" } | { kind: "frame"; id: string } | null;
type Dragging = { linkId: string; placementId: string | null; zoneId: string | null; grab: Point; start: Point };
type Gesture =
  | { kind: "pan"; sx: number; sy: number; cam: Camera; /** A plain click here asks what to add: on bare canvas (null) or inside an area. */ spot?: { zoneId: string | null } }
  | { kind: "frame"; id: string; sx: number; sy: number; start: Frame; moved: boolean }
  | { kind: "resize"; id: string; sx: number; sy: number; start: Frame; /** How many products it holds: it never gets shorter than their grid needs. */ n: number; /** Which borders move: any of n, s, e, w. */ edge: string }
  | { kind: "card"; linkId: string; from: { zoneId: string; placementId: string } | null; sx: number; sy: number; grab: Point; active: boolean; lastX: number; tilt: number };

const EMPTY: Placement[] = [];
const sameTarget = (a: Target, b: Target) => (a?.kind ?? null) === (b?.kind ?? null) && (a?.kind !== "frame" || (b?.kind === "frame" && a.id === b.id));
/** One notch of a mouse wheel zooms by about a tenth. */
const WHEEL_STEP = 0.1;
const camKey = (projectId: string) => `presents-board-camera:${projectId}`;

function savedCamera(projectId: string): Camera | null {
  try {
    const c = JSON.parse(window.localStorage.getItem(camKey(projectId)) ?? "null") as Camera | null;
    if (c && [c.x, c.y, c.z].every(Number.isFinite) && c.z >= ZOOM_MIN && c.z <= ZOOM_MAX) return c;
  } catch { /* nothing saved */ }
  return null;
}

function useReducedMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduce(m.matches);
    sync();
    m.addEventListener("change", sync);
    return () => m.removeEventListener("change", sync);
  }, []);
  return reduce;
}

export function CanvasView({
  projectId, zones, setZones, items, placements, can, cam, setCam, viewport, fitSignal,
  onFrameChanged, onRename, onArrange, onPlace, onTakeOut, onAddArea, onExternalDrop, onSetAside, onQty, selected, onToggle, onChooseMany, onBackgroundClick, onTake, onPickPictures, onPickSheet,
}: {
  projectId: string;
  zones: Frame[]; setZones: Dispatch<SetStateAction<Frame[]>>;
  items: Item[]; placements: Placement[];
  can: Can; cam: Camera | null; setCam: Dispatch<SetStateAction<Camera | null>>;
  viewport: RefObject<HTMLDivElement | null>; fitSignal: number;
  onFrameChanged: (next: Frame, before: Frame) => void;
  onRename: (zoneId: string, name: string) => void;
  onArrange: (zoneId: string, placementIds: string[]) => void;
  onPlace: (linkId: string, toZoneId: string, fromZoneId: string | null, x: number, y: number, copy: boolean, at: number) => void;
  onTakeOut: (linkId: string, zoneId: string) => void;
  onAddArea: () => void;
  /** A plain click on an empty spot, in page coordinates, with the area it fell in, if any. */
  onBackgroundClick: ((x: number, y: number, zoneId: string | null) => void) | null;
  onTake: (d: Dropped) => void;
  onPickPictures: () => void;
  onPickSheet: () => void;
  /** Pictures, links or a library product dropped from outside the board; `zoneId` is the area under the pointer, if any. */
  onExternalDrop: (dt: DataTransfer, zoneId: string | null) => void;
  onSetAside: (linkId: string) => void;
  /** How many of it the project needs, set on the tile itself (founder, 24 Dec 2026). Null when she may not edit. */
  onQty: ((linkId: string, by: 1 | -1, shown: number) => void) | null;
  /** The chosen products. A click on a product chooses it or lets it go; null when the person has nothing to do with a selection. */
  selected: Set<string>;
  onToggle: ((linkId: string) => void) | null;
  onChooseMany: ((linkIds: string[]) => void) | null;
}) {
  const router = useRouter();
  const reduce = useReducedMotion();
  const tray = useRef<HTMLElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const space = useRef(false);
  const dropRef = useRef<Target>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [panning, setPanning] = useState(false);
  const [dragging, setDragging] = useState<Dragging | null>(null);
  const [drop, setDrop] = useState<Target>(null);
  const [copyHint, setCopyHint] = useState(false);
  const [hoverLink, setHoverLink] = useState<string | null>(null);

  const itemsById = useMemo(() => new Map(items.map((it) => [it.linkId, it])), [items]);
  const byZone = useMemo(() => {
    const m = new Map<string, Placement[]>();
    for (const p of [...placements].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      if (!itemsById.has(p.linkId)) continue;
      m.set(p.zoneId, [...(m.get(p.zoneId) ?? []), p]);
    }
    return m;
  }, [placements, itemsById]);
  const areasCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of placements) m.set(p.linkId, (m.get(p.linkId) ?? 0) + 1);
    return m;
  }, [placements]);
  const unsorted = useMemo(() => items.filter((it) => !areasCount.has(it.linkId)), [items, areasCount]);

  /** A frame's spot and visible size on the board, grown to fit its products. */
  const frameRect = useCallback((f: Frame) => {
    const pos = resolvePositions(f.w, byZone.get(f.id) ?? EMPTY);
    return { x: f.x, y: f.y, ...displaySize(f, pos.values()), pos };
  }, [byZone]);

  /* ---------- camera: restore, fit, remember ---------- */

  useLayoutEffect(() => {
    const el = viewport.current;
    if (cam || !el) return;
    setCam(savedCamera(projectId) ?? fitCamera(zones.map(frameRect), el.clientWidth, el.clientHeight));
  }, [cam, projectId, zones, frameRect, setCam, viewport]);

  const lastFit = useRef(fitSignal);
  useEffect(() => {
    const el = viewport.current;
    if (fitSignal === lastFit.current || !el) return;
    lastFit.current = fitSignal;
    setCam(fitCamera(zones.map(frameRect), el.clientWidth, el.clientHeight));
  }, [fitSignal, zones, frameRect, setCam, viewport]);

  useEffect(() => {
    if (!cam) return;
    const t = window.setTimeout(() => { try { window.localStorage.setItem(camKey(projectId), JSON.stringify(cam)); } catch { /* private mode */ } }, 400);
    return () => window.clearTimeout(t);
  }, [cam, projectId]);

  /* ---------- wheel, pinch and keys ---------- */

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    // Scrolling zooms towards the pointer, as on a map (founder, 23 Dec 2026): the mouse wheel a notch at a time, and
    // two fingers on a trackpad or a touch mouse smoothly. The background is dragged to move around. A wheel and a
    // trackpad send the same event, so they are told apart by its shape: a wheel moves straight up or down in whole
    // notches, a trackpad in fine steps. One gesture is read one way throughout.
    let device: "wheel" | "trackpad" = "trackpad", lastAt = 0;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.deltaY === 0) return;
      const r = el.getBoundingClientRect();
      const k = e.deltaMode === 1 ? 16 : 1;
      const pinch = e.ctrlKey || e.metaKey;
      if (!pinch) {
        const notch = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
        const wheelLike = e.deltaMode !== 0 || (e.deltaX === 0 && ((notch != null && notch !== 0 && notch % 120 === 0) || !Number.isInteger(e.deltaY)));
        if (e.timeStamp - lastAt > 250) device = wheelLike ? "wheel" : "trackpad";
        else if (!wheelLike) device = "trackpad";
        lastAt = e.timeStamp;
      }
      const by = pinch ? Math.max(-40, Math.min(40, e.deltaY * k)) * 0.006
        : device === "wheel" ? Math.sign(e.deltaY) * WHEEL_STEP
        : Math.max(-80, Math.min(80, e.deltaY * k)) * 0.0025;
      setCam((c) => (c ? zoomAt(c, e.clientX - r.left, e.clientY - r.top, c.z * Math.exp(-by)) : c));
    };
    // Safari reports trackpad pinches as gesture events rather than ctrl + wheel.
    let pinchFrom: Camera | null = null;
    const onGestureStart = (e: Event) => { e.preventDefault(); setCam((c) => { pinchFrom = c; return c; }); };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const g = e as Event & { scale?: number; clientX?: number; clientY?: number };
      const r = el.getBoundingClientRect();
      if (pinchFrom && g.scale) setCam(zoomAt(pinchFrom, (g.clientX ?? r.left + r.width / 2) - r.left, (g.clientY ?? r.top + r.height / 2) - r.top, pinchFrom.z * g.scale));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGestureChange);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
    };
  }, [setCam, viewport]);

  const cancel = useCallback(() => {
    const g = gesture.current;
    gesture.current = null;
    if (g?.kind === "frame" || g?.kind === "resize") setZones((zs) => zs.map((z) => (z.id === g.id ? g.start : z)));
    setDragging(null); setDrop(null); dropRef.current = null; setPanning(false); setCopyHint(false);
  }, [setZones]);

  useEffect(() => {
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    const down = (e: KeyboardEvent) => {
      if (e.key === "Escape" && gesture.current) cancel();
      if (e.code === "Space" && !typing(e.target)) { e.preventDefault(); space.current = true; setSpaceHeld(true); }
      if (e.key === "Alt" && gesture.current?.kind === "card" && gesture.current.from) setCopyHint(true);
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") { space.current = false; setSpaceHeld(false); }
      if (e.key === "Alt") setCopyHint(false);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, [cancel]);

  /* ---------- pointer gestures ---------- */

  const hitTarget = (clientX: number, clientY: number): Target => {
    const t = tray.current?.getBoundingClientRect();
    if (t && clientX >= t.left && clientX <= t.right && clientY >= t.top && clientY <= t.bottom) return { kind: "tray" };
    const el = viewport.current;
    if (!el || !cam) return null;
    const r = el.getBoundingClientRect();
    if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return null;
    const w = toWorld(cam, clientX - r.left, clientY - r.top);
    for (let i = zones.length - 1; i >= 0; i--) {
      const f = frameRect(zones[i]);
      if (w.x >= f.x && w.x <= f.x + f.w && w.y >= f.y && w.y <= f.y + f.h) return { kind: "frame", id: zones[i].id };
    }
    return null;
  };

  const moveGhost = (clientX: number, clientY: number, g: Extract<Gesture, { kind: "card" }>) => {
    if (!ghost.current || !cam) return;
    const speed = clientX - g.lastX;
    g.lastX = clientX;
    g.tilt = reduce ? 0 : g.tilt * 0.75 + Math.max(-1.5, Math.min(1.5, speed * 0.3)) * 0.25;
    ghost.current.style.transform = `translate3d(${clientX - g.grab.x}px, ${clientY - g.grab.y}px, 0) scale(${cam.z * (reduce ? 1 : 1.03)}) rotate(${g.tilt.toFixed(2)}deg)`;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.button !== 0 && e.button !== 1) || !cam) return;
    const t = e.target as HTMLElement;
    if (t.closest("button, a, input, textarea, select, [data-no-gesture]")) return;
    const el = viewport.current;
    if (!el) return;
    const inViewport = el.contains(t);
    const r = el.getBoundingClientRect();
    const tile = t.closest<HTMLElement>("[data-tile]");
    const trayItem = t.closest<HTMLElement>("[data-tray-item]");
    const resize = t.closest<HTMLElement>("[data-resize]");
    const header = t.closest<HTMLElement>("[data-frame-header]");
    const frameEl = t.closest<HTMLElement>("[data-frame]");
    const frame = frameEl ? zones.find((z) => z.id === frameEl.dataset.frame) : undefined;
    let g: Gesture | null = null;

    if (e.button === 1 || space.current) {
      if (inViewport) g = { kind: "pan", sx: e.clientX, sy: e.clientY, cam };
    } else if (can.edit && resize && frame) {
      const rect = frameRect(frame);
      g = { kind: "resize", id: frame.id, sx: e.clientX, sy: e.clientY, start: { ...frame, w: rect.w, h: rect.h }, n: rect.pos.size, edge: resize.dataset.resize || "se" };
      setZones((zs) => zs.map((z) => (z.id === frame.id ? { ...z, w: rect.w, h: rect.h } : z)));
    } else if ((can.edit || onToggle) && tile && frame) {
      const at = frameRect(frame).pos.get(tile.dataset.placement ?? "");
      if (at) {
        const w = toWorld(cam, e.clientX - r.left, e.clientY - r.top);
        g = {
          kind: "card", linkId: tile.dataset.link ?? "", from: { zoneId: frame.id, placementId: tile.dataset.placement ?? "" },
          sx: e.clientX, sy: e.clientY, grab: { x: w.x - frame.x - at.x, y: w.y - frame.y - at.y }, active: false, lastX: e.clientX, tilt: 0,
        };
      }
    } else if ((can.edit || onToggle) && trayItem) {
      g = { kind: "card", linkId: trayItem.dataset.link ?? "", from: null, sx: e.clientX, sy: e.clientY, grab: { x: TILE_W / 2, y: TILE_IMG_H / 2 }, active: false, lastX: e.clientX, tilt: 0 };
    } else if (can.edit && header && frame) {
      g = { kind: "frame", id: frame.id, sx: e.clientX, sy: e.clientY, start: frame, moved: false };
    } else if (inViewport && !tile) {
      g = { kind: "pan", sx: e.clientX, sy: e.clientY, cam, spot: e.button === 0 && !header && !resize ? { zoneId: frame?.id ?? null } : undefined };
    }
    if (!g) return;
    gesture.current = g;
    if (g.kind === "pan") setPanning(true);
    // Cards and frames capture the pointer only once they really move (see onPointerMove), because a captured
    // pointer sends its double-click to the board instead of the title or card underneath it.
    if (g.kind === "pan" || g.kind === "resize") e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || !cam) return;
    const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
    if (g.kind === "pan") {
      setCam({ ...g.cam, x: g.cam.x + dx, y: g.cam.y + dy });
    } else if (g.kind === "frame") {
      if (!g.moved) {
        if (Math.hypot(dx, dy) < 3) return;
        g.moved = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      // It stops at its neighbours while it is dragged (founder, 23 Dec 2026): a step that would bring it closer than
      // the gap is not taken, and it slides along the neighbour's side instead.
      const want = { x: snap(g.start.x + dx / cam.z), y: snap(g.start.y + dy / cam.z) };
      setZones((zs) => {
        const me = zs.find((z) => z.id === g.id);
        if (!me) return zs;
        const size = frameRect(me), others = zs.filter((z) => z.id !== g.id).map(frameRect);
        const free = (x: number, y: number) => !others.some((o) => x < o.x + o.w + FRAME_GAP && o.x < x + size.w + FRAME_GAP && y < o.y + o.h + FRAME_GAP && o.y < y + size.h + FRAME_GAP);
        // An older board may hold it on top of another already: then it may move freely until it is clear.
        const at = !free(me.x, me.y) || free(want.x, want.y) ? want : free(want.x, me.y) ? { x: want.x, y: me.y } : free(me.x, want.y) ? { x: me.x, y: want.y } : me;
        return at.x === me.x && at.y === me.y ? zs : zs.map((z) => (z.id === g.id ? { ...z, x: at.x, y: at.y } : z));
      });
    } else if (g.kind === "resize") {
      // A border stops at a neighbour too: the step that would cross the gap is not taken.
      const want = resized(g.start, g.edge, dx / cam.z, dy / cam.z, g.n);
      setZones((zs) => {
        const fit = resizeWithin(g.start, want, zs.filter((z) => z.id !== g.id).map(frameRect));
        const ok = fit && fit.w >= MIN_W && fit.h >= Math.max(MIN_H, heightFor(fit.w, g.n));
        return ok ? zs.map((z) => (z.id === g.id ? { ...g.start, ...fit } : z)) : zs;
      });
    } else {
      if (!g.active) {
        if (!can.edit || Math.hypot(dx, dy) < 4) return;
        g.active = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging({ linkId: g.linkId, placementId: g.from?.placementId ?? null, zoneId: g.from?.zoneId ?? null, grab: g.grab, start: { x: e.clientX, y: e.clientY } });
      }
      moveGhost(e.clientX, e.clientY, g);
      const target = hitTarget(e.clientX, e.clientY);
      if (!sameTarget(target, dropRef.current)) { dropRef.current = target; setDrop(target); }
      const copy = e.altKey && g.from != null;
      setCopyHint((was) => (was === copy ? was : copy));
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    gesture.current = null;
    setPanning(false);
    if (!g || !cam) return;
    if (g.kind === "frame" || g.kind === "resize") {
      const now = zones.find((z) => z.id === g.id);
      if (now && (g.kind === "resize" || g.moved)) onFrameChanged(now, g.start);
      return;
    }
    if (g.kind === "pan") {
      if (g.spot && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < 4) onBackgroundClick?.(e.clientX, e.clientY, g.spot.zoneId);
      return;
    }
    // A click that never became a drag chooses the product, or lets it go.
    if (!g.active) { if (e.button === 0) onToggle?.(g.linkId); return; }
    const target = hitTarget(e.clientX, e.clientY);
    setDragging(null); setDrop(null); dropRef.current = null; setCopyHint(false);
    if (!target) return; // dropped on bare canvas: it goes back where it was
    if (target.kind === "tray") {
      if (g.from) onTakeOut(g.linkId, g.from.zoneId);
      return;
    }
    const frame = zones.find((z) => z.id === target.id);
    const el = viewport.current;
    if (!frame || !el) return;
    const r = el.getBoundingClientRect();
    const w = toWorld(cam, e.clientX - r.left, e.clientY - r.top);
    const spot = clampInside({ x: w.x - frame.x - g.grab.x, y: w.y - frame.y - g.grab.y });
    // Products always sit in a grid: a drop picks the place in line, and the others move along.
    const line = gridOrder(byZone.get(frame.id) ?? EMPTY).filter((p) => p.linkId !== g.linkId).map((p) => p.id);
    const at = dropIndex(frameRect(frame).w, spot, line.length);
    if (g.from && g.from.zoneId === frame.id) { line.splice(at, 0, g.from.placementId); onArrange(frame.id, line); }
    else onPlace(g.linkId, frame.id, g.from?.zoneId ?? null, spot.x, spot.y, e.altKey, at);
  };

  /** No product in the project yet: the canvas shows only how to bring the first ones in. */
  const blank = items.length === 0;
  const onOpen = useCallback((cardId: string) => router.push(productHref(cardId, projectId, "board")), [router, projectId]);
  const dot = cam ? 22 * cam.z : 22;
  const dragItem = dragging ? itemsById.get(dragging.linkId) : undefined;
  const fromName = dragging?.zoneId ? zones.find((z) => z.id === dragging.zoneId)?.name : undefined;

  return (
    <div className="absolute inset-0 flex" style={{ touchAction: "none" }}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={cancel}
      onDragOver={(e) => {
        if (!can.addProduct || !carriesSomething(e.dataTransfer)) return;
        e.preventDefault();
        const t = can.edit ? hitTarget(e.clientX, e.clientY) : null;
        const next = t?.kind === "frame" ? t : null;
        if (next?.id !== (drop?.kind === "frame" ? drop.id : undefined)) setDrop(next);
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null); }}
      onDrop={(e) => {
        if (!can.addProduct || !carriesSomething(e.dataTransfer)) return;
        e.preventDefault();
        e.stopPropagation();
        const t = can.edit ? hitTarget(e.clientX, e.clientY) : null;
        setDrop(null);
        onExternalDrop(e.dataTransfer, t?.kind === "frame" ? t.id : null);
      }}>
      {/* Shown only while a product waits outside the areas (founder, 23 Dec 2026: an empty panel has no place here). */}
      {can.seeProducts && !blank && (unsorted.length > 0 || dragging?.zoneId) && (
        <aside ref={tray} aria-label="Products not in an area yet"
          className={`relative w-[260px] shrink-0 border-r border-hairline flex flex-col ${drop?.kind === "tray" ? "bg-hover" : "bg-surface/70"}`}>
          <div className="px-4 pt-4 pb-3 border-b border-hairline">
            <div className="flex items-start justify-between gap-2">
              <h2 className="font-display text-[19px] leading-tight">Not in an area yet</h2>
              {onChooseMany && unsorted.length > 0 && (
                <button type="button" className="text-[12px] text-ink-muted hover:text-ink underline underline-offset-4" data-choose-all="tray"
                  onClick={() => onChooseMany(unsorted.map((it) => it.linkId))}>{unsorted.every((it) => selected.has(it.linkId)) ? "Let go" : "Choose all"}</button>
              )}
            </div>
            <p className="text-[12px] text-ink-muted mt-1">
              <span className="num">{unsorted.length}</span> {unsorted.length === 1 ? "product" : "products"}{unsorted.length && can.edit ? ". Drag one onto an area." : ""}
            </p>
          </div>
          <ul className="flex-1 overflow-y-auto p-2 space-y-0.5">
            {unsorted.map((it) => (
              <li key={it.linkId} data-tray-item data-link={it.linkId} data-chosen={selected.has(it.linkId) || undefined}
                className={`group relative flex items-center gap-3 rounded-[10px] p-2 select-none hover:bg-hover ${can.edit ? "cursor-grab" : ""} ${dragging?.linkId === it.linkId ? "opacity-35" : ""} ${selected.has(it.linkId) ? "bg-hover outline-2 -outline-offset-2 outline-[var(--ink-primary)]" : ""}`}
                onDoubleClick={() => onOpen(it.cardId)}>
                <span className="relative h-12 w-12 shrink-0 rounded-[8px] bg-matte overflow-hidden">
                  {it.imageUrl && <Image src={it.imageUrl} alt="" fill sizes="96px" draggable={false} className="object-contain p-1 mix-blend-multiply pointer-events-none" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] leading-snug line-clamp-2">{it.title}</span>
                  <span className="block text-[12px] text-ink-muted truncate"><StepWord item={it} /></span>
                </span>
                {/* The name gets the whole row; the row's buttons show when the pointer or the keyboard is on it. */}
                <span className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5 rounded-full bg-hover pl-2 py-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
                  {can.findAlternatives && <AltButton projectId={projectId} linkId={it.linkId} title={it.title} back={`/app/projects/${projectId}/board`} className="tile-btn" />}
                  <Link href={productHref(it.cardId, projectId, "board")} aria-label={`Open ${it.title}`} className="tile-btn">↗</Link>
                  {can.setAside && (
                    <button type="button" aria-label={`Set ${it.title} aside`} title="Set aside: off the board, kept in the archive"
                      onClick={() => onSetAside(it.linkId)} className="tile-btn" data-set-aside>⊘</button>
                  )}
                </span>
              </li>
            ))}
            {unsorted.length === 0 && (
              <li className="px-3 py-4 text-[13px] text-ink-muted">
                {items.length ? "Every product is in an area." : can.addProduct ? "No products yet. Drop pictures or web links anywhere on the board, and they land here or in the area you drop them on." : "No products in this project."}
              </li>
            )}
          </ul>
          {dragging?.zoneId && (
            <div className={`pointer-events-none absolute inset-2 rounded-[14px] border-2 border-dashed grid place-items-center p-6 text-center text-[13px] ${drop?.kind === "tray" ? "border-[var(--ink-secondary)] text-ink bg-surface/80" : "border-strong text-ink-secondary bg-surface/60"}`}>
              Drop here to take it out of {fromName ?? "this area"}
            </div>
          )}
        </aside>
      )}

      <div ref={viewport} className="relative flex-1 overflow-hidden select-none"
        style={{
          backgroundImage: "radial-gradient(circle, var(--canvas-dot) 1px, transparent 1.4px)",
          backgroundSize: `${dot}px ${dot}px`,
          // Half a cell back, so the dots stand on the grid lines the areas snap to.
          backgroundPosition: cam ? `${cam.x - dot / 2}px ${cam.y - dot / 2}px` : undefined,
          cursor: panning ? "grabbing" : spaceHeld ? "grab" : undefined,
        }}>
        <div className="absolute left-0 top-0 origin-top-left will-change-transform"
          style={{ transform: cam ? `translate3d(${cam.x}px, ${cam.y}px, 0) scale(${cam.z})` : undefined, visibility: cam ? "visible" : "hidden", ["--inv" as string]: cam ? 1 / cam.z : 1 }}>
          {zones.map((f) => (
            <FrameView key={f.id} frame={f} list={byZone.get(f.id) ?? EMPTY} items={itemsById} areasCount={areasCount}
              hoverLink={hoverLink} setHoverLink={setHoverLink} isTarget={drop?.kind === "frame" && drop.id === f.id}
              draggingPlacement={dragging?.placementId ?? null} canEdit={can.edit} altFor={can.findAlternatives ? projectId : null} projectId={projectId}
              onRename={onRename} onTakeOut={onTakeOut} onOpen={onOpen} onSetAside={can.setAside ? onSetAside : null} onQty={onQty}
              selected={selected} onChooseMany={onChooseMany} />
          ))}
        </div>

        {blank && can.addProduct && (
          zones.length === 0 ? (
            <div className="absolute inset-0 grid place-items-center pointer-events-none p-6">
              <div className="pointer-events-auto"><EmptyHints onPickPictures={onPickPictures} onPickSheet={onPickSheet} onTake={onTake} /></div>
            </div>
          ) : (
            <div className="absolute inset-x-0 bottom-6 flex justify-center pointer-events-none px-6">
              <div className="pointer-events-auto"><EmptyHints compact onPickPictures={onPickPictures} onTake={onTake} /></div>
            </div>
          )
        )}
        {blank && !can.addProduct && (
          <div className="absolute inset-0 grid place-items-center pointer-events-none p-6">
            <p className="max-w-[360px] text-center font-display text-[22px] leading-snug text-ink-secondary" data-empty-note>
              {can.createArea && zones.length === 0 ? "Nothing here yet. Start with an area for each room." : "Nothing in this project yet."}
            </p>
          </div>
        )}
        {!blank && zones.length === 0 && can.createArea && (
          <div className="absolute inset-x-0 bottom-6 flex justify-center pointer-events-none px-6" data-next-step>
            <p className="pointer-events-auto rounded-full bg-surface border border-hairline shadow-card pl-5 pr-1.5 h-12 inline-flex items-center gap-4 text-[13px] text-ink-secondary">
              Next, make an area for each room and drag the products into it.
              <button className="btn-primary min-h-[36px] text-[13px] px-4" onClick={onAddArea}>+ Area</button>
            </p>
          </div>
        )}

        {zones.length > 0 && !blank && (
          <p className="pointer-events-none absolute left-4 bottom-3 max-w-[640px] text-[11px] leading-relaxed text-ink-muted">
            Scroll or pinch to zoom in and out. Drag the background to move around.
            {(can.addProduct || can.createArea) && ` Click an empty spot to add ${can.addProduct ? "a product" : ""}${can.addProduct && can.createArea ? " or " : ""}${can.createArea ? "an area" : ""}.`}
            {can.addProduct && " Drop or paste pictures and web links anywhere."}
            {can.edit && " Drag an area by its title. Hold Option (⌥) on a Mac, or Alt on Windows, as you drop a product to put it in a second area too."}
          </p>
        )}
      </div>

      {dragging && dragItem && cam && (
        <div ref={ghost} aria-hidden className="pointer-events-none fixed left-0 top-0 z-[60]"
          style={{
            width: TILE_W, transformOrigin: `${dragging.grab.x}px ${dragging.grab.y}px`,
            transform: `translate3d(${dragging.start.x - dragging.grab.x}px, ${dragging.start.y - dragging.grab.y}px, 0) scale(${cam.z * (reduce ? 1 : 1.03)})`,
          }}>
          <TileFace item={dragItem} count={0} lifted />
          {copyHint && <span className="absolute -right-3 -top-3 rounded-full bg-ink text-surface text-[11px] font-medium px-2.5 h-6 inline-flex items-center shadow-card">+ second area</span>}
        </div>
      )}
    </div>
  );
}

const FrameView = memo(function FrameView({
  frame, list, items, areasCount, hoverLink, setHoverLink, isTarget, draggingPlacement, canEdit, altFor, projectId, onRename, onTakeOut, onOpen, onSetAside, onQty, selected, onChooseMany,
}: {
  frame: Frame; list: Placement[]; items: Map<string, Item>; areasCount: Map<string, number>;
  hoverLink: string | null; setHoverLink: (id: string | null) => void; isTarget: boolean; draggingPlacement: string | null;
  canEdit: boolean; altFor: string | null; projectId: string;
  onRename: (zoneId: string, name: string) => void; onTakeOut: (linkId: string, zoneId: string) => void; onOpen: (cardId: string) => void;
  onSetAside: ((linkId: string) => void) | null;
  onQty: ((linkId: string, by: 1 | -1, shown: number) => void) | null;
  selected: Set<string>; onChooseMany: ((linkIds: string[]) => void) | null;
}) {
  const pos = useMemo(() => resolvePositions(frame.w, list), [frame.w, list]);
  const size = displaySize(frame, pos.values());
  const [renaming, setRenaming] = useState(false);
  return (
    <section data-frame={frame.id} aria-label={frame.name}
      className={`absolute rounded-[20px] border transition-[background-color,border-color,box-shadow] duration-150 ${isTarget ? "bg-surface border-[var(--ink-secondary)] shadow-lift" : "bg-surface/85 border-strong shadow-card"}`}
      style={{ left: frame.x, top: frame.y, width: size.w, height: size.h }}>
      <div data-frame-header className={`absolute inset-x-0 top-0 px-[22px] pt-[18px] flex items-start gap-3 rounded-t-[20px] ${canEdit ? "cursor-grab active:cursor-grabbing" : ""}`}
        style={{ height: HEADER_H - 8 }} onDoubleClick={() => canEdit && setRenaming(true)}>
        {renaming ? (
          <input data-no-gesture autoFocus defaultValue={frame.name} maxLength={120} aria-label="Area name"
            className="input h-11 max-w-[360px] font-display text-[28px]"
            onBlur={(e) => { setRenaming(false); onRename(frame.id, e.currentTarget.value); }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") { e.currentTarget.value = frame.name; e.currentTarget.blur(); }
            }} />
        ) : (
          <h2 className="font-display text-[32px] leading-none pb-[9px] border-b border-strong truncate max-w-[75%]" data-area-title title={canEdit ? "Drag to move. Double-click to rename." : undefined}>
            {frame.name}
          </h2>
        )}
        {onChooseMany && list.length > 0 && !renaming && (
          <button type="button" className="ml-auto pt-0.5 text-[11px] text-ink-muted hover:text-ink underline underline-offset-4" data-choose-all={frame.id}
            onClick={() => onChooseMany(list.map((p) => p.linkId))}>{list.every((p) => selected.has(p.linkId)) ? "Let go" : "Choose all"}</button>
        )}
        <span className={`${onChooseMany && list.length > 0 && !renaming ? "" : "ml-auto "}pt-0.5 text-[11px] text-ink-muted num`}>{list.length || ""}</span>
      </div>
      {list.map((p) => {
        const item = items.get(p.linkId);
        const at = pos.get(p.id);
        if (!item || !at) return null;
        return (
          <div key={p.id} data-tile data-placement={p.id} data-link={p.linkId} data-chosen={selected.has(p.linkId) || undefined}
            className={`group absolute transition-[left,top] duration-200 ease-out motion-reduce:transition-none ${canEdit ? "cursor-grab" : ""} ${draggingPlacement === p.id ? "opacity-30" : ""}`}
            style={{ left: at.x, top: at.y, width: TILE_W }}
            onPointerEnter={() => setHoverLink(p.linkId)} onPointerLeave={() => setHoverLink(null)}
            onDoubleClick={() => onOpen(item.cardId)}>
            <TileFace item={item} count={areasCount.get(p.linkId) ?? 1} highlighted={hoverLink === p.linkId && (areasCount.get(p.linkId) ?? 1) > 1} chosen={selected.has(p.linkId)} />
            {onQty && <QtyStepper title={item.title} quantity={Number(item.quantity) || 1} onStep={(by) => onQty(p.linkId, by, Number(item.quantity) || 1)} />}
            <div className="absolute right-1.5 top-1.5 flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
              {altFor && <AltButton projectId={altFor} linkId={p.linkId} title={item.title} back={`/app/projects/${altFor}/board`} />}
              <Link href={productHref(item.cardId, projectId, "board")} aria-label={`Open ${item.title}`} className="tile-btn">↗</Link>
              {canEdit && (
                <button type="button" aria-label={`Take ${item.title} out of ${frame.name}`} title={`Take it out of ${frame.name}`}
                  onClick={() => onTakeOut(p.linkId, p.zoneId)} className="tile-btn">×</button>
              )}
              {onSetAside && (
                <button type="button" aria-label={`Set ${item.title} aside`} title="Set aside: off the board, kept in the archive"
                  onClick={() => onSetAside(p.linkId)} className="tile-btn" data-set-aside>⊘</button>
              )}
            </div>
          </div>
        );
      })}
      {list.length === 0 && (
        <p className="pointer-events-none absolute left-[22px] right-[22px] font-display italic text-[15px] text-ink-muted" style={{ top: HEADER_H + 6 }}>
          {canEdit ? "Drag products here." : "No products in this area yet."}
        </p>
      )}
      {canEdit && EDGES.map(([edge, cursor, style]) => (
        <div key={edge} data-resize={edge} aria-hidden className={`absolute ${cursor}`} style={style} />
      ))}
      {canEdit && (
        <div aria-hidden className="pointer-events-none absolute right-0 bottom-0 h-6 w-6 grid place-items-center text-ink-muted">
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.2"><path d="M9 3 3 9M9 6.5 6.5 9" /></svg>
        </div>
      )}
    </section>
  );
});

/** How thick a border's grip is on screen (the canvas sets --inv to 1 / zoom, so it stays the same at any zoom). */
const GRIP = "calc(10px * var(--inv, 1))";
const HALF = "calc(-5px * var(--inv, 1))";
const CORNER = "calc(18px * var(--inv, 1))";
const OUT = "calc(-7px * var(--inv, 1))";
/** Every border of an area resizes it: the four sides one way, the four corners both ways. Corners come last, on top. */
const EDGES: [string, string, React.CSSProperties][] = [
  ["n", "cursor-ns-resize", { left: 0, right: 0, top: HALF, height: GRIP }],
  ["s", "cursor-ns-resize", { left: 0, right: 0, bottom: HALF, height: GRIP }],
  ["w", "cursor-ew-resize", { top: 0, bottom: 0, left: HALF, width: GRIP }],
  ["e", "cursor-ew-resize", { top: 0, bottom: 0, right: HALF, width: GRIP }],
  ["nw", "cursor-nwse-resize", { left: OUT, top: OUT, width: CORNER, height: CORNER }],
  ["ne", "cursor-nesw-resize", { right: OUT, top: OUT, width: CORNER, height: CORNER }],
  ["sw", "cursor-nesw-resize", { left: OUT, bottom: OUT, width: CORNER, height: CORNER }],
  ["se", "cursor-nwse-resize", { right: OUT, bottom: OUT, width: CORNER, height: CORNER }],
];

/**
 * The frame after its `edge` borders moved by dx, dy. The opposite border stays where it is. Its `n` products
 * rearrange into as many columns as the new width takes, and the frame is never shorter than that grid.
 */
function resized(start: Frame, edge: string, dx: number, dy: number, n: number): Frame {
  // Each border that moves lands on the canvas grid; the opposite one stays where it is.
  const right = start.x + start.w, bottom = start.y + start.h;
  let { x, y, w, h } = start;
  if (edge.includes("e")) w = Math.max(MIN_W, snap(right + dx) - x);
  if (edge.includes("w")) { x = Math.min(snap(start.x + dx), right - MIN_W); w = right - x; }
  const least = snapUp(Math.max(MIN_H, heightFor(Math.round(w), n)));
  if (edge.includes("s")) h = Math.max(least, snap(bottom + dy) - y);
  else if (edge.includes("n")) { y = Math.min(snap(start.y + dy), bottom - least); h = bottom - y; }
  else h = Math.max(least, h);
  return { ...start, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/** How many of this product the project needs: one click more or fewer, on the tile. It shows when the pointer is on the tile. */
function QtyStepper({ title, quantity, onStep }: { title: string; quantity: number; onStep: (by: 1 | -1) => void }) {
  return (
    <div data-qty data-no-gesture className="absolute right-1.5 flex items-center h-6 rounded-full border border-hairline bg-surface shadow-card opacity-0 group-hover:opacity-100 focus-within:opacity-100"
      style={{ top: TILE_IMG_H - 30 }}>
      <button type="button" data-qty-less disabled={quantity <= 1} aria-label={`One fewer ${title}`} title="One fewer"
        onClick={() => onStep(-1)} className="h-6 w-6 grid place-items-center rounded-full text-[14px] leading-none text-ink-secondary hover:text-ink disabled:opacity-35">−</button>
      <span className="num min-w-[16px] text-center text-[11.5px] font-medium text-ink" data-qty-n aria-label={`${quantity} of ${title}`}>{quantity}</span>
      <button type="button" data-qty-more aria-label={`One more ${title}`} title="One more"
        onClick={() => onStep(1)} className="h-6 w-6 grid place-items-center rounded-full text-[14px] leading-none text-ink-secondary hover:text-ink">+</button>
    </div>
  );
}

/** The photo-print look of a product on the board (design reference 03): warm mat, soft shadow, quiet caption. */
function TileFace({ item, count, highlighted = false, lifted = false, chosen = false }: { item: Item; count: number; highlighted?: boolean; lifted?: boolean; chosen?: boolean }) {
  const qty = Number(item.quantity);
  const step = stepOfItem(item);
  return (
    <>
      <div className={`relative rounded-[12px] bg-matte overflow-hidden ${lifted ? "shadow-lift" : "shadow-card"} ${chosen ? "outline-[2.5px] outline-offset-2 outline-[var(--ink-primary)]" : highlighted ? "outline-2 outline-offset-2 outline-[var(--ink-secondary)]" : ""}`}
        style={{ height: TILE_IMG_H }}>
        {item.imageUrl ? (
          <Image src={item.imageUrl} alt="" fill sizes="296px" draggable={false} className="object-contain p-3 mix-blend-multiply pointer-events-none" />
        ) : (
          <span className="absolute inset-0 grid place-items-center p-4 text-center font-display italic text-[15px] leading-snug text-ink-muted">{item.title}</span>
        )}
        {(count > 1 || item.isAlternative) && (
          <span className="absolute left-2 top-2 flex gap-1">
            {item.isAlternative && <span className="rounded-full bg-surface/90 px-2 h-5 inline-flex items-center text-[11px] font-medium text-ink-secondary" data-alt-mark>Alternative</span>}
            {count > 1 && <span className="rounded-full bg-surface/90 px-2 h-5 inline-flex items-center text-[11px] font-medium text-ink-secondary num">{count} areas</span>}
          </span>
        )}
        <span className="absolute left-2 bottom-2 rounded-full bg-surface" title={standingTitle(item)}>
          <span className={`pill ${STEP_PILL[step]}`} data-step={step}>{STEP_LABEL[step]}</span>
        </span>
        {chosen && <span className="absolute right-2 bottom-2 h-5 w-5 rounded-full bg-ink text-surface grid place-items-center text-[11px] leading-none" aria-hidden data-chosen-mark>✓</span>}
      </div>
      <p className="mt-2 text-[12.5px] leading-snug text-ink truncate">{item.title}</p>
      <p className="text-[11.5px] leading-snug text-ink-muted truncate">
        {qty > 1 && <span className="num">{qty} × </span>}{item.brand ?? ""}
      </p>
    </>
  );
}
