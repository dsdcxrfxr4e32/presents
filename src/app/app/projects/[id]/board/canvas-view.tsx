"use client";
import { boxOf, px } from "@/lib/ui-scale";
import { IconClose, IconOut, IconZen } from "@/components/icons";
import { productHref } from "@/lib/links";
import Image from "next/image";
import Link from "next/link";
import { AltButton } from "./alt-button";
import { carriesSomething } from "./drops";
import { EmptyHints } from "./empty-hints";
import { type Step } from "@/lib/item-steps";
import { standingTitle, stepLabel, stepOfItem } from "./standing";
import { useRouter } from "next/navigation";
import {
  memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type Dispatch, type RefObject, type SetStateAction,
  useSyncExternalStore,
} from "react";
import type { Can } from "./board";
import {
  HEADER_H, ZOOM_MAX, ZOOM_MIN, MIN_H, FRAME_GAP, resizeWithin, snap, snapUp, clampInside, displaySize, spotsAfter, fitCamera, zenCamera, gridOrder, heightFor, looseSpots, resolvePositions, toWorld, zoomAt,
  nearestFree, settle, pulledSize, photoBox, sizesOf, PLAIN_SHAPE, tileH, tileW, widthFor, wOf, hOf,
  type Cell, type Camera, type Frame, type Item, type Placement, type Point, type SizeOf, type TileSize,
} from "@/lib/board-geometry";

/** What a dragged product is over: an area, or the bare canvas, where it sits alone. */
type Target = { kind: "canvas" } | { kind: "frame"; id: string } | null;
type Dragging = { linkId: string; placementId: string | null; zoneId: string | null; grab: Point; start: Point };
type Gesture =
  | { kind: "pan"; sx: number; sy: number; cam: Camera; /** A plain click here asks what to add: on bare canvas (null) or inside an area. */ spot?: { zoneId: string | null } }
  | { kind: "frame"; id: string; sx: number; sy: number; start: Frame; moved: boolean; onName: boolean }
  | { kind: "resize"; id: string; sx: number; sy: number; start: Frame; /** The sizes of the products it holds, in line: it never gets smaller than they need. */ sizes: number[]; /** Which borders move: any of n, s, e, w. */ edge: string }
  | { kind: "size"; linkId: string; sx: number; sy: number; from: TileSize; now: TileSize; /** The photo's own shape, width over height. */ shape: number }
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
  onFrameChanged, onRename, onArrange, onPlace, onTakeOut, onMoveLoose, onSize, onAddArea, onExternalDrop, onSetAside, onLooseFate, onRemoveLoose, onQty, onDeleteArea, onDuplicateArea, selected, onToggle, onChooseMany, onBackgroundClick, onPickPictures, onPickSheet, zen, onZen,
}: {
  /** Zen mode: the one area that fills the screen while everything else is hidden. */
  zen: string | null; onZen: (zoneId: string | null) => void;
  projectId: string;
  zones: Frame[]; setZones: Dispatch<SetStateAction<Frame[]>>;
  items: Item[]; placements: Placement[];
  can: Can; cam: Camera | null; setCam: Dispatch<SetStateAction<Camera | null>>;
  viewport: RefObject<HTMLDivElement | null>; fitSignal: number;
  onFrameChanged: (next: Frame, before: Frame) => void;
  onRename: (zoneId: string, name: string) => void;
  onArrange: (zoneId: string, placementIds: string[], spots?: Map<string, Cell | null>) => void;
  onPlace: (linkId: string, toZoneId: string, fromZoneId: string | null, x: number, y: number, copy: boolean, at: number, spots?: Map<string, Cell | null>) => void;
  /** Out of one area; with a spot, it was dragged onto the bare canvas and stays there. */
  onTakeOut: (linkId: string, zoneId: string, at?: Point) => void;
  onMoveLoose: (linkId: string, at: Point) => void;
  /** A photo's corner was pulled to another size. */
  onSize: (linkId: string, size: TileSize) => void;
  onAddArea: () => void;
  /** A plain click on an empty spot, in page coordinates, with the area it fell in, if any. */
  onBackgroundClick: ((x: number, y: number, zoneId: string | null) => void) | null;
  onPickPictures: () => void;
  onPickSheet: () => void;
  /** Pictures, links or a library product dropped from outside the board; `zoneId` is the area under the pointer, if any. */
  onExternalDrop: (dt: DataTransfer, zoneId: string | null) => void;
  onSetAside: (linkId: string) => void;
  /** For a product outside the areas: is it used elsewhere in the studio? Null when it couldn't be checked or she may not remove. */
  onLooseFate: ((linkId: string) => Promise<boolean | null>) | null;
  onRemoveLoose: (linkId: string, forGood: boolean) => void;
  onDeleteArea: (zoneId: string) => void;
  onDuplicateArea: (zoneId: string) => void;
  /** How many of it the project needs, set on the tile itself (founder, 24 Dec 2026). Null when she may not edit. */
  onQty: ((linkId: string, by: 1 | -1, shown: number) => void) | null;
  /** The chosen products. A click on a product chooses it or lets it go; null when the person has nothing to do with a selection. */
  selected: Set<string>;
  onToggle: ((linkId: string) => void) | null;
  onChooseMany: ((linkIds: string[]) => void) | null;
}) {
  const router = useRouter();
  const reduce = useReducedMotion();
  const ghost = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const space = useRef(false);
  const dropRef = useRef<Target>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [panning, setPanning] = useState(false);
  const [dragging, setDragging] = useState<Dragging | null>(null);
  const [drop, setDrop] = useState<Target>(null);
  const [copyHint, setCopyHint] = useState(false);
  const [looseAsk, setLooseAsk] = useState<string | null>(null);
  const [headerAct, setHeaderAct] = useState<{ id: string; what: "rename" | "menu" } | null>(null);
  const [hoverLink, setHoverLink] = useState<string | null>(null);

  /** The product whose corner is being pulled, at the size it would take if let go now. */
  const [sizing, setSizing] = useState<{ linkId: string; size: TileSize } | null>(null);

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

  const saved = useMemo(() => sizesOf(items), [items]);
  const sizeOf = useCallback<SizeOf>((id) => (sizing?.linkId === id ? sizing.size : saved(id)), [sizing, saved]);

  /** A frame's spot and visible size on the board, grown to fit its products. */
  const frameRect = useCallback((f: Frame) => {
    const pos = resolvePositions(f.w, byZone.get(f.id) ?? EMPTY, sizeOf);
    return { x: f.x, y: f.y, ...displaySize(f, pos.values()), pos };
  }, [byZone, sizeOf]);

  /** While a photo is being pulled larger, the areas its own area grows into already stand where they will settle. */
  const shown = useMemo(() => {
    // Someone who can't move areas still never sees one lying on another.
    if (!sizing && can.edit) return zones;
    const moves = settle(zones.map((z) => { const { x, y, w, h } = frameRect(z); return { id: z.id, x, y, w, h }; }));
    return moves.size ? zones.map((z) => ({ ...z, ...moves.get(z.id) })) : zones;
  }, [sizing, zones, frameRect, can.edit]);

  /** Products in no area sit alone on the canvas (founder, 23 Dec 2026). */
  const loosePos = useMemo(() => looseSpots(unsorted, shown.map(frameRect), sizeOf), [unsorted, shown, frameRect, sizeOf]);
  // What "Fit" shows: the areas. Products in no area are left out of it (founder, 24 Dec 2026), unless there is no area yet.
  const everything = useCallback(() => (zones.length ? zones.map(frameRect) : [...loosePos.values()]), [zones, frameRect, loosePos]);

  /* ---------- camera: restore, fit, remember ---------- */

  useLayoutEffect(() => {
    const el = viewport.current;
    if (cam || !el) return;
    setCam(savedCamera(projectId) ?? fitCamera(everything(), el.clientWidth, el.clientHeight));
  }, [cam, projectId, everything, setCam, viewport]);

  const lastFit = useRef(fitSignal);
  useEffect(() => {
    const el = viewport.current;
    if (fitSignal === lastFit.current || !el) return;
    lastFit.current = fitSignal;
    setCam(fitCamera(everything(), el.clientWidth, el.clientHeight));
  }, [fitSignal, everything, setCam, viewport]);

  // Zen mode: the area fills the screen; leaving it brings the view back to where it was.
  const beforeZen = useRef<Camera | null>(null);
  const zenWas = useRef<string | null>(null);
  const zenBox = zen ? shown.find((x) => x.id === zen) : undefined;
  const zenRect = zenBox ? frameRect(zenBox) : null;
  const zenKey = zenRect ? `${zen}:${zenRect.x}:${zenRect.y}:${zenRect.w}:${zenRect.h}` : null;
  useLayoutEffect(() => {
    const el = viewport.current;
    if (zenKey === zenWas.current || !el || sizing) return;
    // It is fitted again when the area grows with a product that was made larger.
    if (zenRect) { if (!zenWas.current) beforeZen.current = cam; setCam(zenCamera(zenRect, el.clientWidth, el.clientHeight, 44)); }
    else if (beforeZen.current) setCam(beforeZen.current);
    zenWas.current = zenKey;
  }, [zenKey, zenRect, cam, setCam, viewport, sizing]);
  useEffect(() => { if (zen && !zones.some((z) => z.id === zen)) onZen(null); }, [zen, zones, onZen]);

  useEffect(() => {
    if (!cam || zen) return;
    const t = window.setTimeout(() => { try { window.localStorage.setItem(camKey(projectId), JSON.stringify(cam)); } catch { /* private mode */ } }, 400);
    return () => window.clearTimeout(t);
  }, [cam, projectId, zen]);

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
      const r = boxOf(el);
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
      setCam((c) => (c ? zoomAt(c, px(e.clientX) - r.left, px(e.clientY) - r.top, c.z * Math.exp(-by)) : c));
    };
    // Safari reports trackpad pinches as gesture events rather than ctrl + wheel.
    let pinchFrom: Camera | null = null;
    const onGestureStart = (e: Event) => { e.preventDefault(); setCam((c) => { pinchFrom = c; return c; }); };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const g = e as Event & { scale?: number; clientX?: number; clientY?: number };
      const r = boxOf(el);
      if (pinchFrom && g.scale) setCam(zoomAt(pinchFrom, (g.clientX != null ? px(g.clientX) : r.left + r.width / 2) - r.left, (g.clientY != null ? px(g.clientY) : r.top + r.height / 2) - r.top, pinchFrom.z * g.scale));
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
    setDragging(null); setDrop(null); setSizing(null); dropRef.current = null; setPanning(false); setCopyHint(false);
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
    const el = viewport.current;
    if (!el || !cam) return null;
    const r = boxOf(el);
    if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return null;
    const w = toWorld(cam, clientX - r.left, clientY - r.top);
    for (let i = zones.length - 1; i >= 0; i--) {
      if (zen && zones[i].id !== zen) continue;
      const f = frameRect(zones[i]);
      if (w.x >= f.x && w.x <= f.x + f.w && w.y >= f.y && w.y <= f.y + f.h) return { kind: "frame", id: zones[i].id };
    }
    return { kind: "canvas" };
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
    const r = boxOf(el);
    const tile = t.closest<HTMLElement>("[data-tile]");
    const corner = t.closest<HTMLElement>("[data-size-corner]");
    const looseEl = t.closest<HTMLElement>("[data-loose]");
    const resize = t.closest<HTMLElement>("[data-resize]");
    const header = t.closest<HTMLElement>("[data-frame-header]");
    const frameEl = t.closest<HTMLElement>("[data-frame]");
    const frame = frameEl ? zones.find((z) => z.id === frameEl.dataset.frame) : undefined;
    let g: Gesture | null = null;

    if (e.button === 1 || space.current) {
      if (inViewport) g = { kind: "pan", sx: px(e.clientX), sy: px(e.clientY), cam };
    } else if (can.edit && corner) {
      const linkId = corner.dataset.sizeCorner ?? "", from = saved(linkId);
      // The photo's own shape decides which sizes the corner offers, so the full picture always shows.
      const img = corner.parentElement?.querySelector<HTMLImageElement>("[data-photo] img");
      const shape = img?.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : PLAIN_SHAPE;
      g = { kind: "size", linkId, sx: px(e.clientX), sy: px(e.clientY), from, now: from, shape };
      setSizing({ linkId, size: from });
    } else if (can.edit && resize && frame) {
      const rect = frameRect(frame);
      g = { kind: "resize", id: frame.id, sx: px(e.clientX), sy: px(e.clientY), start: { ...frame, w: rect.w, h: rect.h }, sizes: gridOrder(byZone.get(frame.id) ?? EMPTY).map((p) => sizeOf(p.linkId)), edge: resize.dataset.resize || "se" };
      setZones((zs) => zs.map((z) => (z.id === frame.id ? { ...z, w: rect.w, h: rect.h } : z)));
    } else if (can.edit && looseEl) {
      const at = loosePos.get(looseEl.dataset.link ?? "");
      const w = toWorld(cam, px(e.clientX) - r.left, px(e.clientY) - r.top);
      if (at) g = { kind: "card", linkId: looseEl.dataset.link ?? "", from: null, sx: px(e.clientX), sy: px(e.clientY), grab: { x: w.x - at.x, y: w.y - at.y }, active: false, lastX: px(e.clientX), tilt: 0 };
    } else if ((can.edit || onToggle) && tile && frame) {
      const at = frameRect(frame).pos.get(tile.dataset.placement ?? "");
      if (at) {
        const w = toWorld(cam, px(e.clientX) - r.left, px(e.clientY) - r.top);
        g = {
          kind: "card", linkId: tile.dataset.link ?? "", from: { zoneId: frame.id, placementId: tile.dataset.placement ?? "" },
          sx: px(e.clientX), sy: px(e.clientY), grab: { x: w.x - frame.x - at.x, y: w.y - frame.y - at.y }, active: false, lastX: px(e.clientX), tilt: 0,
        };
      }
    } else if (can.edit && header && frame) {
      g = { kind: "frame", id: frame.id, sx: px(e.clientX), sy: px(e.clientY), start: frame, moved: false, onName: Boolean(t.closest("[data-area-title]")) };
    } else if (inViewport && !tile && !looseEl) {
      g = { kind: "pan", sx: px(e.clientX), sy: px(e.clientY), cam, spot: e.button === 0 && !header && !resize ? { zoneId: frame?.id ?? null } : undefined };
    }
    if (!g) return;
    gesture.current = g;
    if (g.kind === "pan") setPanning(true);
    // Cards and frames capture the pointer only once they really move (see onPointerMove), because a captured
    // pointer sends its double-click to the board instead of the title or card underneath it.
    if (g.kind === "pan" || g.kind === "resize" || g.kind === "size") e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || !cam) return;
    const dx = px(e.clientX) - g.sx, dy = px(e.clientY) - g.sy;
    if (g.kind === "pan") {
      setCam({ ...g.cam, x: g.cam.x + dx, y: g.cam.y + dy });
    } else if (g.kind === "frame") {
      if (zen) return;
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
      const want = resized(g.start, g.edge, dx / cam.z, dy / cam.z, g.sizes);
      setZones((zs) => {
        const fit = resizeWithin(g.start, want, zs.filter((z) => z.id !== g.id).map(frameRect));
        const ok = fit && fit.w >= widthFor(g.sizes) && fit.h >= Math.max(MIN_H, heightFor(fit.w, g.sizes));
        return ok ? zs.map((z) => (z.id === g.id ? { ...g.start, ...fit } : z)) : zs;
      });
    } else if (g.kind === "size") {
      const size = pulledSize(g.from, dx / cam.z, dy / cam.z, g.shape);
      if (size !== g.now) { g.now = size; setSizing({ linkId: g.linkId, size }); }
    } else {
      if (!g.active) {
        if (!can.edit || Math.hypot(dx, dy) < 4) return;
        g.active = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging({ linkId: g.linkId, placementId: g.from?.placementId ?? null, zoneId: g.from?.zoneId ?? null, grab: g.grab, start: { x: px(e.clientX), y: px(e.clientY) } });
      }
      moveGhost(px(e.clientX), px(e.clientY), g);
      const target = hitTarget(px(e.clientX), px(e.clientY));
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
      // A click that never became a drag: on the name it renames, on the rest of the title bar it opens the area's options.
      else if (now && g.kind === "frame" && e.button === 0) setHeaderAct({ id: g.id, what: g.onName ? "rename" : "menu" });
      return;
    }
    if (g.kind === "size") { setSizing(null); if (g.now !== g.from) onSize(g.linkId, g.now); return; }
    if (g.kind === "pan") {
      if (g.spot && !(zen && !g.spot.zoneId) && Math.hypot(px(e.clientX) - g.sx, px(e.clientY) - g.sy) < 4) onBackgroundClick?.(px(e.clientX), px(e.clientY), g.spot.zoneId);
      return;
    }
    // A click that never became a drag chooses the product, or lets it go. One in no area takes no part in that.
    if (!g.active) { if (e.button === 0 && g.from) onToggle?.(g.linkId); return; }
    const target = hitTarget(px(e.clientX), px(e.clientY));
    setDragging(null); setDrop(null); dropRef.current = null; setCopyHint(false);
    const el = viewport.current;
    if (!target || !el) return; // let go outside the canvas: it goes back where it was
    const r = boxOf(el);
    const w = toWorld(cam, px(e.clientX) - r.left, px(e.clientY) - r.top);
    if (target.kind === "canvas" && zen) return; // in Zen mode nothing leaves the area
    if (target.kind === "canvas") {
      // On the bare canvas it stays where it was dropped, on the dotted grid; let go on top of something, it settles beside it.
      const n = sizeOf(g.linkId);
      const others = [...zones.map(frameRect), ...[...loosePos].flatMap(([id, r]) => (id === g.linkId ? [] : [r]))];
      const at = nearestFree({ x: w.x - g.grab.x, y: w.y - g.grab.y, w: tileW(wOf(n)), h: tileH(hOf(n)) }, others);
      if (g.from) { if (!e.altKey) onTakeOut(g.linkId, g.from.zoneId, at); } else onMoveLoose(g.linkId, at);
      return;
    }
    const frame = zones.find((z) => z.id === target.id);
    if (!frame) return;
    const spot = clampInside({ x: w.x - frame.x - g.grab.x, y: w.y - frame.y - g.grab.y });
    // It stays where it is let go, on the dots (founder, 30 Dec 2026: "anywhere we want, not snap"); the others keep
    // their spots, and one let go on top of another settles beside it.
    const there = byZone.get(frame.id) ?? EMPTY;
    const line = gridOrder(there.filter((p) => p.linkId !== g.linkId));
    const mine = there.find((p) => p.linkId === g.linkId);
    const spots = spotsAfter(frame.w, there, { id: mine?.id ?? "new", linkId: g.linkId }, spot, sizeOf);
    if (mine && g.from && g.from.zoneId === frame.id) onArrange(frame.id, [...line.map((p) => p.id), mine.id], spots);
    else onPlace(g.linkId, frame.id, g.from?.zoneId ?? null, spot.x, spot.y, e.altKey, line.length, spots);
  };

  /** No product in the project yet: the canvas shows only how to bring the first ones in. */
  const blank = items.length === 0;
  const onOpen = useCallback((cardId: string) => router.push(productHref(cardId, projectId, "board")), [router, projectId]);
  const dot = cam ? 22 * cam.z : 22;
  const dragItem = dragging ? itemsById.get(dragging.linkId) : undefined;

  return (
    <div className="absolute inset-0 flex" style={{ touchAction: "none" }}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={cancel}
      onDragOver={(e) => {
        if (!can.addProduct || !carriesSomething(e.dataTransfer)) return;
        e.preventDefault();
        const t = can.edit ? hitTarget(px(e.clientX), px(e.clientY)) : null;
        const next = t?.kind === "frame" ? t : null;
        if (next?.id !== (drop?.kind === "frame" ? drop.id : undefined)) setDrop(next);
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null); }}
      onDrop={(e) => {
        if (!can.addProduct || !carriesSomething(e.dataTransfer)) return;
        e.preventDefault();
        e.stopPropagation();
        const t = can.edit ? hitTarget(px(e.clientX), px(e.clientY)) : null;
        setDrop(null);
        onExternalDrop(e.dataTransfer, t?.kind === "frame" ? t.id : null);
      }}>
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
          {(zen ? shown.filter((f) => f.id === zen) : shown).map((f) => (
            <FrameView key={f.id} zen={zen === f.id} onZen={onZen} frame={f} list={byZone.get(f.id) ?? EMPTY} items={itemsById} sizeOf={sizeOf} sizing={sizing?.linkId ?? null} areasCount={areasCount}
              hoverLink={hoverLink} setHoverLink={setHoverLink} isTarget={drop?.kind === "frame" && drop.id === f.id}
              draggingPlacement={dragging?.placementId ?? null} canEdit={can.edit} altFor={can.findAlternatives ? projectId : null} projectId={projectId}
              onRename={onRename} onOpen={onOpen} onSetAside={can.setAside ? onSetAside : null} onQty={onQty}
              act={headerAct?.id === f.id ? headerAct.what : null} setAct={(what) => setHeaderAct(what ? { id: f.id, what } : null)}
              onDelete={can.deleteArea ? onDeleteArea : null} onDuplicate={can.createArea ? onDuplicateArea : null}
              selected={selected} onChooseMany={onChooseMany} />
          ))}
          {can.seeProducts && !zen && unsorted.map((it) => {
            const at = loosePos.get(it.linkId);
            if (!at) return null;
            return (
              <div key={it.linkId} data-loose data-link={it.linkId} aria-label={`${it.title}, in no area`}
                className={`group absolute ${sizing?.linkId === it.linkId ? "z-10" : ""} ${sizing ? TILE_EASE : ""} ${can.edit ? "cursor-grab" : ""} ${dragging?.linkId === it.linkId && !dragging.zoneId ? "opacity-30" : ""}`}
                style={{ left: at.x, top: at.y, width: at.w }} onDoubleClick={() => onOpen(it.cardId)}>
                <TileFace item={it} size={sizeOf(it.linkId)} count={0} loose sizing={sizing?.linkId === it.linkId} />
                {can.edit && <SizeCorner linkId={it.linkId} title={it.title} size={sizeOf(it.linkId)} url={it.imageUrl} on={sizing?.linkId === it.linkId} />}
                <div className="absolute right-1.5 top-1.5 flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                  <Link href={productHref(it.cardId, projectId, "board")} aria-label={`Open ${it.title}`} className="tile-btn"><IconOut /></Link>
                  {onLooseFate && <button type="button" data-no-gesture aria-label={`Remove ${it.title}`} title="Take off this project. It stays in the library." className="tile-btn" data-loose-remove onClick={() => setLooseAsk(it.linkId)}><IconClose /></button>}
                </div>
                {looseAsk === it.linkId && onLooseFate && (
                  <LooseAsk title={it.title} onClose={() => setLooseAsk(null)} onYes={() => { setLooseAsk(null); onRemoveLoose(it.linkId, false); }} />
                )}
              </div>
            );
          })}
        </div>

        {blank && can.addProduct && (
          zones.length === 0 ? (
            <div className="absolute inset-0 grid place-items-center pointer-events-none p-6">
              <div className="pointer-events-auto"><EmptyHints onPickPictures={onPickPictures} onPickSheet={onPickSheet} /></div>
            </div>
          ) : (
            <div className="absolute inset-x-0 bottom-6 flex justify-center pointer-events-none px-6">
              <div className="pointer-events-auto"><EmptyHints compact onPickPictures={onPickPictures} /></div>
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

      </div>

      {dragging && dragItem && cam && (
        <div ref={ghost} aria-hidden className="pointer-events-none fixed left-0 top-0 z-[60]"
          style={{
            width: tileW(wOf(sizeOf(dragging.linkId))), transformOrigin: `${dragging.grab.x}px ${dragging.grab.y}px`,
            transform: `translate3d(${dragging.start.x - dragging.grab.x}px, ${dragging.start.y - dragging.grab.y}px, 0) scale(${cam.z * (reduce ? 1 : 1.03)})`,
          }}>
          <TileFace item={dragItem} size={sizeOf(dragging.linkId)} count={0} lifted loose={!dragging.zoneId} />
          {copyHint && <span className="absolute -right-3 -top-3 rounded-full bg-ink text-surface text-[11px] font-medium px-2.5 h-6 inline-flex items-center shadow-card">+ second area</span>}
        </div>
      )}
    </div>
  );
}

const FrameView = memo(function FrameView({
  frame, list, items, sizeOf, sizing, areasCount, hoverLink, setHoverLink, isTarget, draggingPlacement, canEdit, altFor, projectId, onRename, onOpen, onQty, act, setAct, onDelete, onDuplicate, selected, onChooseMany, zen, onZen,
}: {
  zen: boolean; onZen: (zoneId: string | null) => void;
  frame: Frame; list: Placement[]; items: Map<string, Item>; sizeOf: SizeOf; /** The product being resized, wherever it is. */ sizing: string | null; areasCount: Map<string, number>;
  hoverLink: string | null; setHoverLink: (id: string | null) => void; isTarget: boolean; draggingPlacement: string | null;
  canEdit: boolean; altFor: string | null; projectId: string;
  onRename: (zoneId: string, name: string) => void; onOpen: (cardId: string) => void;
  onSetAside: ((linkId: string) => void) | null;
  /** What a click on the title bar asked for: the name being typed over, or the options open. */
  act: "rename" | "menu" | null; setAct: (what: "rename" | "menu" | null) => void;
  onDelete: ((zoneId: string) => void) | null; onDuplicate: ((zoneId: string) => void) | null;
  onQty: ((linkId: string, by: 1 | -1, shown: number) => void) | null;
  selected: Set<string>; onChooseMany: ((linkIds: string[]) => void) | null;
}) {
  const pos = useMemo(() => resolvePositions(frame.w, list, sizeOf), [frame.w, list, sizeOf]);
  const size = displaySize(frame, pos.values());
  const renaming = act === "rename";
  const setRenaming = (on: boolean) => setAct(on ? "rename" : null);
  return (
    <section data-frame={frame.id} aria-label={frame.name}
      className={`absolute rounded-[20px] border ${sizing ? "transition-[left,top,background-color,border-color,box-shadow] motion-reduce:transition-none" : "transition-[background-color,border-color,box-shadow]"} duration-150 ${isTarget ? "bg-surface border-[var(--ink-secondary)] shadow-lift" : "bg-surface/85 border-strong shadow-card"}`}
      style={{ left: frame.x, top: frame.y, width: size.w, height: size.h }}>
      <div data-frame-header className={`absolute inset-x-0 top-0 px-[22px] pt-[18px] flex items-start gap-3 rounded-t-[20px] ${canEdit ? "cursor-grab active:cursor-grabbing" : ""}`}
        style={{ height: HEADER_H - 8 }} onDoubleClick={() => canEdit && setRenaming(true)}>
        {renaming ? (
          <input data-no-gesture autoFocus defaultValue={frame.name} maxLength={120} aria-label="Area name"
            className="input h-11 max-w-[360px] font-name text-[28px]"
            onBlur={(e) => { setRenaming(false); onRename(frame.id, e.currentTarget.value); }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") { e.currentTarget.value = frame.name; e.currentTarget.blur(); }
            }} />
        ) : (
          <h2 className="font-name text-[32px] leading-none pb-[9px] border-b border-strong truncate max-w-[75%]" data-area-title title={canEdit ? "Click to rename. Drag to move." : undefined}>
            {frame.name}
          </h2>
        )}
        {!renaming && (
          <button type="button" data-no-gesture data-zen={zen ? "on" : "off"} aria-pressed={zen} title={zen ? "Leave Zen mode (Esc)" : "Zen mode: only this area, on the whole screen"}
            className="group/zen mt-[1px] h-8 shrink-0 inline-flex items-center gap-2 rounded-[8px] px-2 text-ink-muted hover:bg-hover hover:text-ink"
            onClick={() => onZen(zen ? null : frame.id)}>
            <IconZen on={zen} size={18} />
            <span className={`text-[13px] font-medium ${zen ? "" : "opacity-0 group-hover/zen:opacity-100 group-focus-visible/zen:opacity-100"}`}>{zen ? "Leave Zen mode" : "Zen mode"}</span>
          </button>
        )}
        <span className="ml-auto pt-0.5 text-[11px] text-ink-muted num" data-area-count>{list.length || ""}</span>
      </div>
      {act === "menu" && (
        <AreaMenu name={frame.name} count={list.length} onClose={() => setAct(null)} onRename={() => setAct("rename")}
          onDuplicate={onDuplicate ? () => { setAct(null); onDuplicate(frame.id); } : null}
          onChooseAll={onChooseMany && list.length > 0 ? () => { setAct(null); onChooseMany(list.map((p) => p.linkId)); } : null}
          onDelete={onDelete ? () => { setAct(null); onDelete(frame.id); } : null} />
      )}
      {/* A product let go is at its new spot at once: it never slides there from the old one. Only while a corner is pulled do the others glide aside. */}
      {list.map((p) => {
        const item = items.get(p.linkId);
        const at = pos.get(p.id);
        if (!item || !at) return null;
        return (
          <div key={p.id} data-tile data-placement={p.id} data-link={p.linkId} data-chosen={selected.has(p.linkId) || undefined}
            className={`group absolute ${sizing ? TILE_EASE : ""} ${sizing === p.linkId ? "z-10" : ""} ${canEdit ? "cursor-grab" : ""} ${draggingPlacement === p.id ? "opacity-30" : ""}`}
            style={{ left: at.x, top: at.y, width: at.w }}
            onPointerEnter={() => setHoverLink(p.linkId)} onPointerLeave={() => setHoverLink(null)}
            onDoubleClick={() => onOpen(item.cardId)}>
            <TileFace item={item} size={sizeOf(p.linkId)} sizing={sizing === p.linkId} count={areasCount.get(p.linkId) ?? 1} highlighted={hoverLink === p.linkId && (areasCount.get(p.linkId) ?? 1) > 1} chosen={selected.has(p.linkId)} steps={!!onQty} />
            {onQty && <QtyStepper size={sizeOf(p.linkId)} url={item.imageUrl} title={item.title} quantity={Number(item.quantity) || 1} onStep={(by) => onQty(p.linkId, by, Number(item.quantity) || 1)} />}
            {canEdit && <SizeCorner linkId={p.linkId} title={item.title} size={sizeOf(p.linkId)} url={item.imageUrl} on={sizing === p.linkId} />}
            <div className="absolute right-1.5 top-1.5 flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
              {altFor && <AltButton projectId={altFor} linkId={p.linkId} title={item.title} back={`/app/projects/${altFor}/board`} />}
              <Link href={productHref(item.cardId, projectId, "board")} aria-label={`Open ${item.title}`} className="tile-btn"><IconOut /></Link>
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
        <div key={edge} data-resize={edge} hidden={zen} aria-hidden className={`absolute ${cursor}`} style={style} />
      ))}
      {canEdit && !zen && (
        <div aria-hidden className="pointer-events-none absolute right-0 bottom-0 h-6 w-6 grid place-items-center text-ink-muted">
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.2"><path d="M9 3 3 9M9 6.5 6.5 9" /></svg>
        </div>
      )}
    </section>
  );
});

/** Products glide to their new places when the others make room; still for people who asked for less motion. */
const TILE_EASE = "transition-[left,top,width] duration-200 ease-out motion-reduce:transition-none";

/**
 * The corner that makes a photo larger or smaller (founder, 30 Dec 2026): a dark curve that hugs the photo's own rounded
 * lower right corner from outside and shows under the pointer (his pick of three, over the round knob: "i dont like it").
 * Pulled, the photo takes one of three sizes and the others make room at once. The place to grab is larger than the line.
 */
function SizeCorner({ linkId, title, size, url, on }: { linkId: string; title: string; size: TileSize; url?: string | null; on: boolean }) {
  const shape = useShape(url);
  const box = photoBox(size, url ? shape : PLAIN_SHAPE);
  return (
    <div data-size-corner={linkId} title={on ? undefined : "Pull to resize"} aria-label={`Resize ${title}`}
      className={`absolute h-[34px] w-[34px] cursor-nwse-resize ${on ? "" : "opacity-0 group-hover:opacity-100"}`}
      style={{ left: box.w - 25, top: box.h - 25, clipPath: "polygon(100% 0, 100% 100%, 0 100%, 0 62%, 62% 62%, 62% 0)" }}>
      {/* While it is pulled the photo wears its outline, and the curve would only double it. */}
      <svg viewBox="0 0 34 34" className={`block h-full w-full ${on ? "invisible" : ""}`} fill="none" stroke="#161616" strokeWidth="3" strokeLinecap="round" aria-hidden>
        <path d="M30 4V13A17 17 0 0 1 13 30H4" />
      </svg>
    </div>
  );
}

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
 * The frame after its `edge` borders moved by dx, dy. The opposite border stays where it is. Its products, of these `sizes` in line,
 * rearrange into as many columns as the new width takes, and the frame is never smaller than they need.
 */
function resized(start: Frame, edge: string, dx: number, dy: number, sizes: number[]): Frame {
  // Each border that moves lands on the canvas grid; the opposite one stays where it is.
  const right = start.x + start.w, bottom = start.y + start.h;
  let { x, y, w, h } = start;
  const slim = snapUp(widthFor(sizes));
  if (edge.includes("e")) w = Math.max(slim, snap(right + dx) - x);
  if (edge.includes("w")) { x = Math.min(snap(start.x + dx), right - slim); w = right - x; }
  const least = snapUp(Math.max(MIN_H, heightFor(Math.round(w), sizes)));
  if (edge.includes("s")) h = Math.max(least, snap(bottom + dy) - y);
  else if (edge.includes("n")) { y = Math.min(snap(start.y + dy), bottom - least); h = bottom - y; }
  else h = Math.max(least, h);
  return { ...start, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/**
 * Asked once, right at the product, before the × takes it off the project (founder, 27 Dec 2026: "Prior to removing
 * from the project, it should have a pop-up confirmation"). Nothing is deleted: its card stays in the library.
 */
function LooseAsk({ title, onClose, onYes }: { title: string; onClose: () => void; onYes: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const t = setTimeout(() => { window.addEventListener("pointerdown", away, true); window.addEventListener("keydown", key); }, 0);
    return () => { clearTimeout(t); window.removeEventListener("pointerdown", away, true); window.removeEventListener("keydown", key); };
  }, [onClose]);
  return (
    <div ref={box} data-loose-ask data-no-gesture role="alertdialog" aria-label={`Take ${title} off this project?`} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
      className="absolute z-40 left-0 top-[calc(100%+6px)] w-[264px] rounded-[14px] border border-strong bg-surface p-4 shadow-lift cursor-default">
      <p className="text-[13px] leading-snug text-ink">Take “{title}” off this project?</p>
      <p className="mt-1 text-[12px] leading-snug text-ink-muted">It stays in the library.</p>
      <div className="mt-3 flex gap-2">
        <button type="button" autoFocus className="btn-primary h-8 px-3 text-[12.5px]" data-loose-yes onClick={onYes}>Take it off</button>
        <button type="button" className="btn-quiet h-8 px-3 text-[12.5px]" onClick={onClose}>Keep it</button>
      </div>
    </div>
  );
}

/**
 * The options of an area, opened by a click on its title bar (founder, 24 Dec 2026). Deleting asks once, in place:
 * the area goes and its products stay on the canvas, outside the areas.
 */
function AreaMenu({ name, count, onClose, onRename, onDuplicate, onChooseAll, onDelete }: {
  name: string; count: number; onClose: () => void; onRename: () => void;
  onDuplicate: (() => void) | null; onChooseAll: (() => void) | null; onDelete: (() => void) | null;
}) {
  const [sure, setSure] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    // Listening starts after the click that opened it has finished.
    const t = setTimeout(() => { window.addEventListener("pointerdown", away, true); window.addEventListener("keydown", key); }, 0);
    return () => { clearTimeout(t); window.removeEventListener("pointerdown", away, true); window.removeEventListener("keydown", key); };
  }, [onClose]);
  const row = "w-full text-left rounded-[8px] px-3 py-2 text-[13px] text-ink hover:bg-hover";
  return (
    <div ref={box} data-area-menu data-no-gesture role="menu" aria-label={`Options for ${name}`}
      className="absolute left-[22px] z-20 w-[248px] rounded-[14px] border border-strong bg-surface p-1.5 shadow-lift" style={{ top: HEADER_H - 12 }}>
      {sure ? (
        <div className="p-2.5" data-area-delete-ask>
          <p className="text-[13px] leading-snug text-ink">Delete “{name}”?</p>
          <p className="mt-1 text-[12px] leading-snug text-ink-muted">
            {count > 0 ? `Its ${count === 1 ? "product stays" : `${count} products stay`} on the board, outside the areas.` : "It holds no products."}
          </p>
          <div className="mt-3 flex gap-2">
            <button type="button" className="btn-primary h-8 px-3 text-[12.5px]" data-area-delete-yes onClick={onDelete ?? undefined}>Delete area</button>
            <button type="button" className="btn-quiet h-8 px-3 text-[12.5px]" onClick={() => setSure(false)}>Keep it</button>
          </div>
        </div>
      ) : (
        <>
          <button type="button" role="menuitem" className={row} data-area-do="rename" onClick={onRename}>Rename</button>
          {onDuplicate && <button type="button" role="menuitem" className={row} data-area-do="duplicate" onClick={onDuplicate}>Duplicate, with its products</button>}
          {onChooseAll && <button type="button" role="menuitem" className={row} data-area-do="choose" onClick={onChooseAll}>Choose all its products</button>}
          {onDelete && <button type="button" role="menuitem" className={`${row} text-[var(--pill-red-ink)]`} data-area-do="delete" onClick={() => setSure(true)}>Delete area</button>}
        </>
      )}
    </div>
  );
}

/** How many of this product the project needs: one click more or fewer, on the tile. It shows when the pointer is on the tile. */
function QtyStepper({ size, url, title, quantity, onStep }: { size: TileSize; url?: string | null; title: string; quantity: number; onStep: (by: 1 | -1) => void }) {
  const shape = useShape(url);
  const box = photoBox(size, url ? shape : PLAIN_SHAPE);
  return (
    <div data-qty data-no-gesture className="absolute flex items-center h-6 rounded-full border border-hairline bg-surface shadow-card opacity-0 group-hover:opacity-100 focus-within:opacity-100"
      style={{ top: box.h - 30, right: tileW(wOf(size)) - box.w + 6 }}>
      <button type="button" data-qty-less disabled={quantity <= 1} aria-label={`One fewer ${title}`} title="One fewer"
        onClick={() => onStep(-1)} className="h-6 w-6 grid place-items-center rounded-full text-[14px] leading-none text-ink-secondary hover:text-ink disabled:opacity-35">−</button>
      <span className="num min-w-[16px] text-center text-[11.5px] font-medium text-ink" data-qty-n aria-label={`${quantity} of ${title}`}>{quantity}</span>
      <button type="button" data-qty-more aria-label={`One more ${title}`} title="One more"
        onClick={() => onStep(1)} className="h-6 w-6 grid place-items-center rounded-full text-[14px] leading-none text-ink-secondary hover:text-ink">+</button>
    </div>
  );
}

/**
 * The only statuses a tile shows (founder, 27 Dec 2026: "why have them here the statuses maybe they are spamming our view";
 * his pick of three, "Only what needs you"): a client's no and a client who wants changes, in red. Everything else is
 * in the list and under the pointer.
 */
const NEEDS_HER: ReadonlySet<Step> = new Set<Step>(["client_no", "client_price", "client_cheaper"]);

/**
 * The mark before a product's status, drawn (founder, 27 Dec 2026, of the typed cross that sat off centre in its circle:
 * "look at the icon. Does it look right to you?"; his pick of three, the red ring): a thin red ring with a red cross
 * for a client's no, or a stroke and a dot for a client who wants changes, each exactly in the middle. Never a typed letter.
 */
function StepMark({ step }: { step: Step }) {
  return (
    <svg data-step-mark aria-hidden viewBox="0 0 16 16" width="1em" height="1em" fill="none" stroke="#C23A2B" strokeWidth="1.5" strokeLinecap="round" className="block shrink-0">
      <circle cx="8" cy="8" r="7.1" />
      {step === "client_no"
        ? <path d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8" />
        : <><path d="M8 4.4v4.4" /><circle cx="8" cy="11.4" r="0.5" fill="#C23A2B" strokeWidth="1" /></>}
    </svg>
  );
}

/** Each photo's own shape, width over height, learned when it loads; the card, its corner and its buttons follow it. */
const shapes = new Map<string, number>();
const watching = new Set<() => void>();
const watch = (fn: () => void) => { watching.add(fn); return () => { watching.delete(fn); }; };
function learnShape(url: string, shape: number) {
  if (shapes.get(url) === shape) return;
  shapes.set(url, shape);
  watching.forEach((fn) => fn());
}
const useShape = (url: string | null | undefined) => useSyncExternalStore(watch, () => (url ? shapes.get(url) ?? null : null), () => null);

/**
 * A product on the board. The photo stays clean (founder, 24 Dec 2026: tiles with labels on the photo "look like shit"):
 * only the number of pieces sits on it. Where the product stands is one line under its name.
 */
export function TileFace({ item, size = 1, sizing = false, count, highlighted = false, lifted = false, chosen = false, loose = false, steps = false }: { item: Item; /** Its size on the board, wide and tall each on its own; the photo grows with it and fills it, the name doesn't. */ size?: TileSize; /** Its corner is being pulled. */ sizing?: boolean; count: number; highlighted?: boolean; lifted?: boolean; chosen?: boolean; /** In no area: it takes no part in the project's steps, so it shows none. */ loose?: boolean; /** Under the pointer a "− n +" takes the badge's place. */ steps?: boolean }) {
  const qty = Number(item.quantity);
  const step = stepOfItem(item);
  const shape = useShape(item.imageUrl);
  const box = photoBox(size, item.imageUrl ? shape : PLAIN_SHAPE);
  return (
    <>
      <div data-photo className={`relative rounded-[12px] bg-white overflow-hidden transition-[height,width] duration-200 ease-out motion-reduce:transition-none ${sizing ? "outline-2 outline-offset-2 outline-[#161616]" : ""} ${lifted ? "shadow-lift" : "shadow-card"} ${chosen ? "outline-[2.5px] outline-offset-2 outline-[var(--ink-primary)]" : highlighted ? "outline-2 outline-offset-2 outline-[var(--ink-secondary)]" : ""}`}
        style={{ height: box.h, width: box.w }}>
        {item.imageUrl ? (
          // The whole photo always shows (founder, 30 Dec 2026, of a sofa cut off at both sides). At the smallest size
          // it stands on a white card the same as every other; enlarged, the card is the photo ("as immersive as possible").
          <Image src={item.imageUrl} alt="" fill sizes={`${2 * tileW(wOf(size))}px`} draggable={false}
            onLoad={(e) => { const i = e.currentTarget; if (i.naturalWidth && i.naturalHeight) learnShape(item.imageUrl!, i.naturalWidth / i.naturalHeight); }}
            className={`pointer-events-none ${size === 1 ? "object-contain scale-[1.06]" : shape ? "object-cover" : "object-contain"}`} />
        ) : (
          <span className="absolute inset-0 grid place-items-center p-4 text-center font-display italic text-[15px] leading-snug text-[#6B645A]">{item.title}</span>
        )}
        {(count > 1 || item.isAlternative) && !chosen && (
          <span className="absolute left-1.5 top-1.5 flex gap-1 opacity-0 group-hover:opacity-100">
            {item.isAlternative && <span className="rounded-full bg-surface/95 px-2 h-5 inline-flex items-center text-[11px] font-medium text-ink-secondary shadow-card" data-alt-mark>Alternative</span>}
            {count > 1 && <span className="rounded-full bg-surface/95 px-2 h-5 inline-flex items-center text-[11px] font-medium text-ink-secondary num shadow-card">{count} areas</span>}
          </span>
        )}
        {/* How many the project needs, always in sight on the photo (founder, 24 Dec 2026). Under the pointer the stepper takes its place. */}
        {qty > 1 && <span className={`absolute right-1.5 bottom-1.5 h-[18px] px-1.5 rounded-full bg-ink text-surface inline-flex items-center justify-center text-[10.5px] font-medium num ${steps ? "group-hover:opacity-0 group-focus-within:opacity-0" : ""}`} data-qty-badge aria-label={`${qty} pieces`}>× {qty}</span>}
        {chosen && <span className="absolute left-1.5 top-1.5 h-5 w-5 rounded-full bg-ink text-surface grid place-items-center text-[11px] leading-none" aria-hidden data-chosen-mark>✓</span>}
      </div>
      <p className="mt-2 text-[12.5px] leading-snug text-ink truncate" title={[item.title, item.brand, loose ? null : standingTitle(item)].filter(Boolean).join(", ")}>{item.title}</p>
      {loose ? (
        <p className="text-[11.5px] leading-snug text-ink-muted truncate">{item.brand ?? ""}</p>
      ) : NEEDS_HER.has(step) ? (
        <p className="mt-0.5 flex items-center gap-1.5 text-[11.5px] leading-snug text-[#B03A2E]" title={standingTitle(item)} data-step={step}>
          <StepMark step={step} /><span className="truncate">{stepLabel(item)}</span>
        </p>
      ) : (
        // Every other status lives in the list and under the pointer on the name; the board stays quiet.
        <span hidden data-step={step} />
      )}
    </>
  );
}
