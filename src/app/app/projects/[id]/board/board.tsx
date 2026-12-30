"use client";
import { boxOf } from "@/lib/ui-scale";
import { IconBack } from "@/components/icons";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { uuidv7 } from "uuidv7";
import { CanvasView } from "./canvas-view";
import { GridView, ListView } from "./list-views";
import { LibraryPanel } from "./library-panel";
import { ActionBar, ShowDialog } from "./action-bar";
import { acceptQuote, approve, editRow, recordAnswer, setOrderStatus, type RowField, type SelectResult } from "./select-actions";
import type { Tracking } from "@/lib/tracking-labels";
import { remindSupplier } from "../quotes/actions";
import { createFrame, deleteFrame, duplicateFrame, freshBoard, looseFate, moveLoose, removeLoose, takeOffMany, resizeTile, nameProject, orderArea, placeProduct, putInArea, renameFrame, saveFrame, setAside, takeOutOfArea, type BoardResult } from "./actions";
import { addNamed, copyTile, dropFromLibrary, dropLink, dropPhoto, nameDropped, type DropResult, type NamedResult } from "./drop-actions";
import { carriesSomething, readDrop, readPaste, takeHeldArea, takeHeldDrop, type Dropped } from "./drops";
import { useMac } from "./empty-hints";
import { AddSpot } from "./add-spot";
import { ImportDialog } from "./import-dialog";
import { clearCheck } from "./import-actions";
import { SHEET_ACCEPT } from "@/lib/sheet-read";
import { UNNAMED_PROJECT } from "@/lib/projects";
import type { ClientAnswer } from "@/lib/item-steps";
import { downscale } from "@/lib/images-client";
import {
  FRAME_GAP, NEW_H, NEW_W, ZOOM_MAX, ZOOM_MIN, asSize, drawnRect, freeSpot, gridOrder, resizeWithin, reveal, settle, sizesOf, snap, toWorld, zoomAt, type Cell, type Camera, type Frame, type Item, type Placement, type Point, type TileSize,
} from "@/lib/board-geometry";

type View = "canvas" | "areas" | "types" | "list";
export type Can = {
  /** The project is open, so its name can be changed from the board. */
  rename: boolean;
  seeProducts: boolean; edit: boolean; createArea: boolean; deleteArea: boolean; addProduct: boolean; findAlternatives: boolean; setAside: boolean; removeLoose: boolean;
  /** What the person may do to a selection of products. `seeCost`: may see what suppliers charge. */
  setPrice: boolean; editRow: boolean; seeCost: boolean; acceptQuote: boolean; askPrices: boolean; show: boolean; recordAnswer: boolean; approve: boolean; unapprove: boolean; order: boolean;
};
const mayChoose = (c: Can) => c.setPrice || c.askPrices || c.show || c.recordAnswer || c.approve || c.unapprove || c.order || c.setAside;
type Toast = { id: number; text: string };

const VIEWS: { key: View; label: string }[] = [
  { key: "canvas", label: "Board" }, { key: "list", label: "List" },
];
const OFFLINE = "That change couldn't be saved. Check your connection and try again.";
const PICTURES_PER_READING = 8;
/** The name a picture carries until someone, or the card filler, has looked at it (same text as lib/capture/pictures). */
const UNNAMED = "Unnamed product";
const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
/** A stored picture, small, for the card filler to look at. */
async function pictureOf(url: string): Promise<Blob> {
  const small = await fetch(`/_next/image?url=${encodeURIComponent(url)}&w=384&q=75`).catch(() => null);
  if (small?.ok) return small.blob();
  const full = await fetch(url);
  if (!full.ok) throw new Error("picture");
  return full.blob();
}
type Work = { text: string; done: number; total: number };

/** Runs jobs a few at a time, so a pile of pictures doesn't flood the connection. */
async function inTurns<T>(jobs: T[], width: number, run: (job: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, jobs.length) }, async () => {
    while (next < jobs.length) await run(jobs[next++]);
  }));
}

export function Board({ project, initialZones, initialItems, initialPlacements, initialView, can, lockNote, usualPct, suppliers, hasLibrary, listStart = null }: {
  /** What the list is narrowed to when the page opens from a notice or from the project's page. */
  listStart?: string | null;
  /** The studio already has products in its library. Only then does an empty project offer it. */
  hasLibrary: boolean;
  /** The studio's supplier names, offered while a supplier is typed into the list. */
  suppliers: string[];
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
  const listHome = useRef<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  /** The area that photos chosen from the small question on the canvas go into. */
  const pickInto = useRef<string | null>(null);
  /** Where she clicked an empty spot: on the screen (for the small question), on the board (for a new area), and in which area. */
  const [spot, setSpot] = useState<{ x: number; y: number; world: { x: number; y: number } | null; zoneId: string | null } | null>(null);
  const spotRef = useRef(spot);
  spotRef.current = spot;
  const sheetPicker = useRef<HTMLInputElement>(null);
  /** A studio's own sheet, waiting in the short review before it becomes lines. */
  const [sheet, setSheet] = useState<File | null>(null);
  const busy = useRef(false);
  const [view, setView] = useState<View>(initialView);
  const [cam, setCam] = useState<Camera | null>(null);
  const camRef = useRef(cam);
  camRef.current = cam;
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [naming, setNaming] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const toastSeq = useRef(0);
  // The change handlers read the latest board from here, so they keep one identity and the canvas can skip re-rendering frames.
  const latest = useRef({ zones, placements, items });
  useLayoutEffect(() => { latest.current = { zones, placements, items }; });
  const selectedNow = useRef(selected);
  useEffect(() => { selectedNow.current = selected; });

  const toast = useCallback((text: string) => {
    const id = ++toastSeq.current;
    setToasts((t) => [...t.slice(-2), { id, text }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);

  /** Optimistic: the board has already changed; if the server refuses, put it back and say why (spec 6.6). */
  // Undo (founder, 24 Dec 2026): whatever moves on the board can be taken back, newest first, with the button or ⌘Z.
  // Each handler leaves the way back here; `acts` lets a way back call a handler defined further down.
  const undoStack = useRef<{ what: string; back: () => void }[]>([]);
  const undoing = useRef(false);
  const [undoCount, setUndoCount] = useState(0);
  const acts = useRef<{
    onPlace?: (linkId: string, toZoneId: string, fromZoneId: string | null, x: number, y: number, copy: boolean, at: number) => void;
    onTakeOut?: (linkId: string, zoneId: string) => void;
    onArrange?: (zoneId: string, ids: string[], spots?: Map<string, Cell | null>) => void;
    onFrameChanged?: (moved: Frame, before: Frame) => void;
    setQty?: (linkId: string, quantity: number) => void;
    onMoveLoose?: (linkId: string, at: Point | null) => void;
    onSize?: (linkId: string, size: TileSize) => void;
  }>({});
  const remember = useCallback((what: string, back: () => void) => {
    if (undoing.current) return;
    undoStack.current.push({ what, back });
    if (undoStack.current.length > 50) undoStack.current.shift();
    setUndoCount(undoStack.current.length);
  }, []);

  const run = useCallback((call: () => Promise<BoardResult>, undo: () => void) => {
    pending.current++;
    call().then((r) => { if (!r.ok) { undo(); toast(r.error); } }).catch(() => { undo(); toast(OFFLINE); }).finally(() => { pending.current--; });
  }, [toast]);

  /* ---------- seeing each other's changes ---------- */

  // Several people work on one project at once. Every change saves by itself, and the board takes in what the
  // others did every little while, as long as nothing of this person's own is half done.
  const pending = useRef(0);
  const stamp = useRef(0);
  const holding = useRef(false);
  useEffect(() => { stamp.current++; }, [zones, placements, items]);
  useEffect(() => {
    const down = () => { holding.current = true; };
    const up = () => { holding.current = false; };
    const quiet = () => !busy.current && !namingNow.current && pending.current === 0 && !holding.current && document.visibilityState === "visible";
    let running = false;
    const look = async () => {
      if (running || !quiet()) return;
      running = true;
      const at = stamp.current;
      try {
        const r = await freshBoard({ projectId: project.id });
        if (r.ok && stamp.current === at && quiet()) {
          setZones(r.zones); setItems(r.items); setPlacements(r.placements);
          const live = new Set(r.items.map((it) => it.linkId));
          setSelected((old) => ([...old].every((id) => live.has(id)) ? old : new Set([...old].filter((id) => live.has(id)))));
        }
      } catch { /* offline for a moment: the next look will do */ }
      running = false;
    };
    const timer = window.setInterval(look, 20_000);
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    window.addEventListener("focus", look);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      window.removeEventListener("focus", look);
    };
  }, [project.id]);

  // A phone opens on the list: the canvas is made for a mouse and a wide screen.
  useEffect(() => {
    if (initialView === "canvas" && !new URL(window.location.href).searchParams.has("view") && window.matchMedia("(max-width: 767px)").matches) setView("list");
  }, [initialView]);

  // Keep the chosen view in the address bar without reloading anything.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (view === "canvas") url.searchParams.delete("view"); else url.searchParams.set("view", view);
    window.history.replaceState(null, "", url);
  }, [view]);

  /* ---------- changes ---------- */

  // Areas never lie on top of each other. The areas already there stay put: one dropped onto another settles beside it,
  // and one stretched towards another stops at it. Only an area that grows with its products pushes the ones after it.
  const [settleTick, setSettleTick] = useState(0);
  const anchor = useRef<string | null>(null);
  const onFrameChanged = useCallback((moved: Frame, before: Frame) => {
    if (moved.x === before.x && moved.y === before.y && moved.w === before.w && moved.h === before.h) return;
    let next = moved;
    if (moved.w !== before.w || moved.h !== before.h) {
      // Stretched onto a neighbour: the neighbour stays, and this area stops beside it.
      const { zones: zs, placements: ps } = latest.current;
      const sizeOf = sizesOf(latest.current.items);
      const drawn = drawnRect(moved, ps, sizeOf);
      const fit = resizeWithin(drawnRect(before, ps, sizeOf), drawn, zs.filter((z) => z.id !== moved.id).map((z) => drawnRect(z, ps, sizeOf)));
      const kept = fit && { ...moved, ...fit };
      // Pulled back so far that its products no longer fit: it stays as it was.
      next = kept && drawnRect(kept, ps, sizeOf).w === fit.w && drawnRect(kept, ps, sizeOf).h === fit.h ? kept : fit && fit.w === drawn.w && fit.h === drawn.h ? moved : before;
      if (next !== moved) setZones((now) => now.map((z) => (z.id === next.id ? next : z)));
      if (next === before) return;
    }
    run(() => saveFrame({ projectId: project.id, zoneId: next.id, x: next.x, y: next.y, w: next.w, h: next.h }),
      () => setZones((zs) => zs.map((z) => (z.id === before.id ? before : z))));
    anchor.current = next.id;
    setSettleTick((n) => n + 1);
    const now = next;
    remember(`“${now.name}” is back where it was`, () => acts.current.onFrameChanged?.(before, now));
  }, [project.id, run, remember]);
  // Before the screen is painted, so an area that grew is never seen lying on its neighbour.
  useLayoutEffect(() => {
    if (!can.edit) return;
    const { zones: zs, placements: ps } = latest.current;
    const sizeOf = sizesOf(latest.current.items);
    const fixed = anchor.current;
    anchor.current = null;
    const moves = settle(zs.map((z) => ({ id: z.id, ...drawnRect(z, ps, sizeOf) })), fixed);
    if (!moves.size) return;
    setZones((now) => now.map((z) => { const m = moves.get(z.id); return m ? { ...z, x: m.x, y: m.y } : z; }));
    for (const z of zs) {
      const m = moves.get(z.id);
      if (m) run(() => saveFrame({ projectId: project.id, zoneId: z.id, x: m.x, y: m.y, w: z.w, h: z.h }), () => setZones((now) => now.map((n) => (n.id === z.id ? { ...n, x: z.x, y: z.y } : n))));
    }
    // `latest` is read on purpose: this runs after a frame change or a change of products, never while a frame is being dragged.
  }, [settleTick, placements, zones.length, can.edit, project.id, run]);

  const onRename = useCallback((zoneId: string, name: string) => {
    const clean = name.trim().slice(0, 120);
    const before = latest.current.zones.find((z) => z.id === zoneId);
    if (!before || !clean || clean === before.name) return;
    setZones((zs) => zs.map((z) => (z.id === zoneId ? { ...z, name: clean } : z)));
    run(() => renameFrame({ projectId: project.id, zoneId, name: clean }),
      () => setZones((zs) => zs.map((z) => (z.id === zoneId ? { ...z, name: before.name } : z))));
  }, [project.id, run]);

  /** Puts an area's products in this order, first to last. */
  const onArrange = useCallback((zoneId: string, ids: string[], spots?: Map<string, Cell | null>) => {
    const before = latest.current.placements;
    const there = gridOrder(before.filter((p) => p.zoneId === zoneId));
    const was = there.map((p) => p.id);
    // The way back also puts every product on the spot it had, or lets it flow again if it had none.
    const wasSpots = new Map(there.map((p) => [p.id, p.c != null && p.r != null ? { c: p.c, r: p.r } : null]));
    remember(spots ? "It is back where it was" : "The order is back as it was", () => acts.current.onArrange?.(zoneId, was, wasSpots));
    const rank = new Map(ids.map((id, i) => [id, i]));
    setPlacements((ps) => ps.map((p) => (rank.has(p.id) ? { ...p, x: rank.get(p.id)!, y: 0, ...(spots ? { c: spots.get(p.id)?.c ?? null, r: spots.get(p.id)?.r ?? null } : {}) } : p)));
    run(() => orderArea({ projectId: project.id, zoneId, placementIds: ids, ...(spots ? { spots: ids.map((id) => spots.get(id) ?? null) } : {}) }), () => setPlacements(before));
  }, [project.id, run, remember]);

  const onPlace = useCallback((linkId: string, toZoneId: string, fromZoneId: string | null, x: number, y: number, copy: boolean, at: number, spots?: Map<string, Cell | null>) => {
    const { placements, zones } = latest.current;
    const existing = placements.find((p) => p.linkId === linkId && p.zoneId === toZoneId);
    const from = fromZoneId ? placements.find((p) => p.linkId === linkId && p.zoneId === fromZoneId) ?? null : null;
    const moving = Boolean(from) && !copy;
    const added: Placement = existing ? { ...existing, x, y } : { id: uuidv7(), linkId, zoneId: toZoneId, x, y };
    // The spot it was dropped on comes under the name "new" while it has no id of its own yet.
    const spotOf = (id: string) => spots?.get(id) ?? (id === added.id ? spots?.get("new") : null) ?? null;
    // It takes the place in line it was dropped on; the products after it move along.
    const line = gridOrder(placements.filter((p) => p.zoneId === toZoneId && p.id !== added.id)).map((p) => p.id);
    line.splice(Math.min(at, line.length), 0, added.id);
    const title = latest.current.items.find((it) => it.linkId === linkId)?.title ?? "The product";
    if (existing && !moving) {
      const was = gridOrder(placements.filter((p) => p.zoneId === toZoneId)).map((p) => p.id);
      remember(`“${title}” is back in its place`, () => acts.current.onArrange?.(toZoneId, was));
    } else if (moving && from && fromZoneId) {
      const wasAt = gridOrder(placements.filter((p) => p.zoneId === fromZoneId)).findIndex((p) => p.id === from.id);
      remember(`“${title}” is back in ${zones.find((z) => z.id === fromZoneId)?.name ?? "its area"}`, () => acts.current.onPlace?.(linkId, fromZoneId, toZoneId, 0, 0, false, Math.max(0, wasAt)));
    } else {
      remember(`“${title}” is out of ${zones.find((z) => z.id === toZoneId)?.name ?? "the area"} again`, () => acts.current.onTakeOut?.(linkId, toZoneId));
    }
    const rank = new Map(line.map((id, i) => [id, i]));
    setPlacements((ps) => [
      ...ps.filter((p) => p.id !== added.id && !(moving && from && p.id === from.id)),
      added,
    ].map((p) => (rank.has(p.id) ? { ...p, x: rank.get(p.id)!, y: 0, ...(spots ? { c: spotOf(p.id)?.c ?? null, r: spotOf(p.id)?.r ?? null } : {}) } : p)));
    if (existing && copy) toast(`It's already in ${zones.find((z) => z.id === toZoneId)?.name ?? "that area"}, so it was moved there.`);
    run(async () => {
      const placed = await placeProduct({ projectId: project.id, linkId, toZoneId, fromZoneId: from ? fromZoneId : null, placementId: added.id, x, y, copy });
      if (!placed.ok) return placed;
      // An older board may hold this product in that area under another id, so the order is saved by what the server has.
      return orderArea({ projectId: project.id, zoneId: toZoneId, placementIds: line, ...(spots ? { spots: line.map(spotOf) } : {}) });
    }, () => setPlacements(placements));
  }, [project.id, run, toast, remember]);

  // A product in no area goes back to one piece, as the server does when its last area is left (founder, 24 Dec 2026).
  useEffect(() => {
    const placed = new Set(placements.map((p) => p.linkId));
    const reset = (it: (typeof items)[number]) => !placed.has(it.linkId) && Number(it.quantity) !== 1;
    if (items.some(reset)) {
      setItems((its) => its.map((it) => (reset(it) ? { ...it, quantity: "1.00" } : it)));
    }
  }, [placements, items]);

  const onTakeOut = useCallback((linkId: string, zoneId: string, at?: Point) => {
    const before = latest.current.placements.find((p) => p.linkId === linkId && p.zoneId === zoneId);
    if (!before) return;
    {
      const { placements: ps, items: its, zones: zs } = latest.current;
      const wasAt = gridOrder(ps.filter((p) => p.zoneId === zoneId)).findIndex((p) => p.id === before.id);
      const item = its.find((it) => it.linkId === linkId);
      const pieces = Number(item?.quantity) || 1;
      const last = !ps.some((p) => p.linkId === linkId && p.id !== before.id);
      remember(`“${item?.title ?? "The product"}” is back in ${zs.find((z) => z.id === zoneId)?.name ?? "its area"}`, () => {
        acts.current.onPlace?.(linkId, zoneId, null, 0, 0, false, Math.max(0, wasAt));
        // Leaving its last area put it back to one piece; the way back gives it its number again.
        if (last && pieces !== 1) acts.current.setQty?.(linkId, pieces);
      });
    }
    setPlacements((ps) => ps.filter((p) => p.id !== before.id));
    setItems((its) => its.map((it) => (it.linkId === linkId ? { ...it, looseX: at?.x ?? null, looseY: at?.y ?? null } : it)));
    // A product in no area takes no part in what is chosen.
    if (!latest.current.placements.some((p) => p.linkId === linkId && p.id !== before.id)) setSelected((old) => { if (!old.has(linkId)) return old; const next = new Set(old); next.delete(linkId); return next; });
    run(() => takeOutOfArea({ projectId: project.id, linkId, zoneId, ...(at ?? {}) }), () => setPlacements((ps) => [...ps, before]));
  }, [project.id, run, remember]);

  /** "Set aside" (founder, 27 Dec 2026: "it should just land in the board, just outside an existing area"): the product leaves every area it is in and waits on the board. One that is ready to order or ordered stays. */
  const onAsideMany = useCallback((linkIds: string[]) => {
    const { placements: ps, items: its } = latest.current;
    let moved = 0, kept = 0;
    for (const id of linkIds) {
      const it = its.find((x) => x.linkId === id);
      if (it?.standing?.approved) { kept += 1; continue; }
      const mine = ps.filter((p) => p.linkId === id);
      for (const p of mine) onTakeOut(id, p.zoneId);
      if (mine.length) moved += 1;
    }
    const said = moved ? `${moved} ${moved === 1 ? "product" : "products"} set aside. ${moved === 1 ? "It waits" : "They wait"} on the board, outside the areas.` : "";
    const stay = kept ? `${kept} ${kept === 1 ? "is" : "are"} ready to order, so ${kept === 1 ? "it stays" : "they stay"}.` : "";
    if (said || stay) toast([said, stay].filter(Boolean).join(" "));
  }, [onTakeOut, toast]);

  /** "Take off this project" in the bar of ticked products (founder, 30 Dec 2026): out of the areas and off the project in one step; the cards stay in the library. */
  const onTakeOffMany = useCallback((linkIds: string[]) => {
    const { items: wasItems, placements: wasPlaces } = latest.current;
    run(async () => {
      const r = await takeOffMany({ projectId: project.id, linkIds });
      if (!r.ok) return r;
      const gone = new Set(r.off);
      const back = wasItems.filter((it) => gone.has(it.linkId)).map((it) => ({ it, zoneId: wasPlaces.find((p) => p.linkId === it.linkId)?.zoneId ?? null }));
      setItems((its) => its.filter((it) => !gone.has(it.linkId)));
      setPlacements((ps) => ps.filter((p) => !gone.has(p.linkId)));
      setSelected(new Set());
      const n = r.off.length;
      const said = n ? `${n} ${n === 1 ? "product is" : "products are"} off this project and ${n === 1 ? "stays" : "stay"} in the library.` : "";
      const stay = r.kept ? `${r.kept} ${r.kept === 1 ? "is" : "are"} ready to order or ordered, so ${r.kept === 1 ? "it stays" : "they stay"}.` : "";
      toast([said, stay].filter(Boolean).join(" ") || "Nothing to change.");
      if (n) remember(n === 1 ? `“${back[0].it.title}” is back on the project` : `${n} products are back on the project`, () => {
        pending.current++;
        (async () => {
          for (const { it, zoneId } of back) {
            const again = await dropFromLibrary({ projectId: project.id, zoneId, cardId: it.cardId });
            if (!again.ok) { toast(again.error); continue; }
            const size = asSize(it.size);
            setItems((all) => (all.some((x) => x.linkId === again.item.linkId) ? all : [...all, { ...again.item, size }]));
            if (again.placement) setPlacements((ps) => [...ps, again.placement!]);
            if (size !== 1) await resizeTile({ projectId: project.id, linkId: again.item.linkId, size });
          }
        })().catch(() => toast(OFFLINE)).finally(() => { pending.current--; });
      });
      return { ok: true as const };
    }, () => {});
  }, [project.id, run, toast, remember]);

  const onLooseFate = useCallback(async (linkId: string): Promise<boolean | null> => {
    const r = await looseFate({ projectId: project.id, linkId }).catch(() => null);
    return r && r.ok ? r.usedElsewhere : null;
  }, [project.id]);
  const onRemoveLoose = useCallback((linkId: string, forGood: boolean) => {
    const was = latest.current.items;
    const item = was.find((it) => it.linkId === linkId);
    if (!item) return;
    setItems((its) => its.filter((it) => it.linkId !== linkId));
    run(async () => {
      const r = await removeLoose({ projectId: project.id, linkId, forGood });
      if (r.ok) {
        toast(forGood ? `“${item.title}” is deleted for good.` : `“${item.title}” is off this project and stays in the library.`);
        // The × never deletes (founder, 27 Dec 2026), so Undo can always bring the product back from the library.
        if (!forGood) remember(`“${item.title}” is back on the project`, () => {
          pending.current++;
          dropFromLibrary({ projectId: project.id, zoneId: null, cardId: item.cardId })
            .then(async (back) => {
              if (!back.ok) { toast(back.error); return; }
              // It comes back as she left it: its size and its spot.
              const id = back.item.linkId, size = asSize(item.size);
              const at = item.looseX != null && item.looseY != null ? { x: item.looseX, y: item.looseY } : null;
              setItems((all) => (all.some((it) => it.linkId === id) ? all : [...all, { ...back.item, size, looseX: at?.x ?? null, looseY: at?.y ?? null }]));
              if (size !== 1) await resizeTile({ projectId: project.id, linkId: id, size });
              if (at) await moveLoose({ projectId: project.id, linkId: id, x: at.x, y: at.y });
            })
            .catch(() => toast(OFFLINE)).finally(() => { pending.current--; });
        });
      }
      return r;
    }, () => setItems(was));
  }, [project.id, run, toast, remember]);

  /** Null puts it back among the products that gather at the top left. */
  const onMoveLoose = useCallback((linkId: string, at: Point | null) => {
    const was = latest.current.items.find((it) => it.linkId === linkId);
    if (!was || (at && was.looseX === at.x && was.looseY === at.y)) return;
    remember(`“${was.title}” is back where it was`, () => acts.current.onMoveLoose?.(linkId, was.looseX != null && was.looseY != null ? { x: was.looseX, y: was.looseY } : null));
    setItems((its) => its.map((it) => (it.linkId === linkId ? { ...it, looseX: at?.x ?? null, looseY: at?.y ?? null } : it)));
    run(() => moveLoose({ projectId: project.id, linkId, x: at?.x ?? null, y: at?.y ?? null }), () => setItems((its) => its.map((it) => (it.linkId === linkId ? { ...it, looseX: was.looseX, looseY: was.looseY } : it))));
  }, [project.id, run, remember]);

  /** Three sizes on the board (founder, 30 Dec 2026): the others make room, and an area that grows pushes the ones after it. */
  const onSize = useCallback((linkId: string, size: TileSize) => {
    const it = latest.current.items.find((x) => x.linkId === linkId);
    const was = asSize(it?.size);
    if (!it || was === size) return;
    remember(`“${it.title}” is back to its size`, () => acts.current.onSize?.(linkId, was));
    const show = (n: TileSize) => { setItems((its) => its.map((x) => (x.linkId === linkId ? { ...x, size: n } : x))); setSettleTick((t) => t + 1); };
    show(size);
    run(() => resizeTile({ projectId: project.id, linkId, size }), () => show(was));
  }, [project.id, run, remember]);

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
  /** Only products in an area are part of the project's list and next steps (founder, 23 Dec 2026); the rest wait on the canvas. */
  const inArea = useMemo(() => { const placed = new Set(placements.map((p) => p.linkId)); return items.filter((it) => placed.has(it.linkId)); }, [items, placements]);
  const waiting = items.length - inArea.length;
  const chosen = inArea.filter((it) => selected.has(it.linkId));

  /** After an action: each product takes its new standing, and the ones set aside leave the board. */
  const onActed = useCallback((r: Extract<SelectResult, { ok: true }>) => {
    const gone = new Set(r.gone ?? []);
    setItems((its) => its.filter((it) => !gone.has(it.linkId)).map((it) => {
      const st = r.standing[it.linkId];
      const sup = r.supplierFor?.linkIds.includes(it.linkId) ? { supplierName: r.supplierFor.name } : {};
      return st ? { ...it, standing: st, clientPrice: st.clientPrice, ...sup } : it;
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

  /* ---------- the list, edited like a sheet ---------- */

  const onRowEdit = useCallback(async (linkId: string, field: RowField, value: string): Promise<boolean> => {
    try {
      const r = await editRow({ projectId: project.id, linkId, field, value });
      if (!r.ok) { toast(r.error); return false; }
      const st = r.standing[linkId];
      setItems((its) => its.map((it) => (it.linkId === linkId ? { ...it, ...r.row, ...(st ? { standing: st, clientPrice: st.clientPrice } : {}) } : it)));
      if (r.note) toast(r.note);
      return true;
    } catch { toast(OFFLINE); return false; }
  }, [project.id, toast]);

  const onAcceptQuote = useCallback(async (quoteId: string, linkId?: string, reject?: boolean) => {
    try {
      const r = await acceptQuote({ projectId: project.id, quoteId, linkId, reject });
      if (!r.ok) { toast(r.error); return; }
      // An accepted price makes its supplier the line's supplier (founder, 28 Dec 2026).
      setItems((its) => its.map((it) => { const st = r.standing[it.linkId]; return st ? { ...it, standing: st, clientPrice: st.clientPrice, ...(!reject && st.supplier && st.supplier.price === st.cost ? { supplierName: st.supplier.name } : {}) } : it; }));
      toast(reject ? (linkId ? "Rejected. The product keeps its price." : "Offer rejected. Nothing changed on the products.") : linkId ? "Accepted. The price is on the product." : "Quotation accepted. Its prices are on the products.");
    } catch { toast(OFFLINE); }
  }, [project.id, toast]);

  /** A reminder to a supplier who has not answered (founder, 28 Dec 2026): by email when there is an address, otherwise as words to paste. */
  const onRemind = useCallback(async (rfqId: string) => {
    try {
      const r = await remindSupplier(project.id, rfqId);
      if (!r.ok) { toast(r.error); return; }
      if (r.emailed) { toast(`Reminder sent to ${r.supplier}.`); return; }
      try { await navigator.clipboard.writeText(r.text); toast(`${r.supplier} has no email here, so the reminder is copied. Paste it into your own email or message.`); }
      catch { toast(`The reminder for ${r.supplier} could not be copied. Open the request under Quotations to send it yourself.`); }
    } catch { toast(OFFLINE); }
  }, [project.id, toast]);

  /** The quantity being clicked up or down, per product, so quick clicks count from the last click and not from the last save. */
  const qtyNow = useRef(new Map<string, number>());
  const onQty = useCallback((linkId: string, by: 1 | -1, shown: number) => {
    const from = qtyNow.current.get(linkId) ?? shown;
    const quantity = Math.max(1, (by > 0 ? Math.floor(from) : Math.ceil(from)) + by);
    if (quantity === from) return;
    qtyNow.current.set(linkId, quantity);
    remember(`Back to ${from} ${from === 1 ? "piece" : "pieces"}`, () => acts.current.setQty?.(linkId, from));
    setItems((its) => its.map((it) => (it.linkId === linkId ? { ...it, quantity: quantity.toFixed(2) } : it)));
    void onRowEdit(linkId, "quantity", String(quantity)).then(() => { if (qtyNow.current.get(linkId) === quantity) qtyNow.current.delete(linkId); });
  }, [onRowEdit, remember]);
  const setQty = useCallback((linkId: string, quantity: number) => {
    qtyNow.current.delete(linkId);
    setItems((its) => its.map((it) => (it.linkId === linkId ? { ...it, quantity: quantity.toFixed(2) } : it)));
    void onRowEdit(linkId, "quantity", String(quantity));
  }, [onRowEdit]);
  useEffect(() => { acts.current = { onPlace, onTakeOut, onArrange, onFrameChanged, setQty, onMoveLoose, onSize }; });
  const undo = useCallback(() => {
    const last = undoStack.current.pop();
    setUndoCount(undoStack.current.length);
    if (!last) return;
    undoing.current = true;
    try { last.back(); } finally { undoing.current = false; }
    toast(`Undone. ${last.what}.`);
  }, [toast]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.closest("dialog, [role=dialog]"))) return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo]);

  const seen = useRef<(linkId: string, field: string) => void>(() => {});
  /** One tap for what the client said. Taking back an answer the client gave on a link is theirs to do, so it stays. */
  const onAnswer = useCallback((linkId: string, answer: ClientAnswer | "clear" | "asked" | "never") => {
    recordAnswer({ projectId: project.id, linkIds: [linkId], answer }).then((r) => {
      if (!r.ok) { toast("error" in r ? r.error : OFFLINE); return; }
      onActed(r);
      if (r.note) toast(r.note);
      // An answer she gives herself settles what the sheet left unclear.
      if (answer !== "clear" && answer !== "asked" && answer !== "never" && latest.current.items.find((it) => it.linkId === linkId)?.checks?.includes("client")) seen.current(linkId, "client");
      if ((answer === "clear" || answer === "never") && r.standing[linkId]?.client) toast("That answer came from the client on a link, so it stays.");
    }).catch(() => toast(OFFLINE));
  }, [onActed, project.id, toast]);

  const settled = useCallback((r: SelectResult) => {
    if (!r.ok) { toast("error" in r ? r.error : r.ask); return; }
    onActed(r);
    if (r.note) toast(r.note);
  }, [onActed, toast]);
  const onReady = useCallback((linkId: string, ready: boolean) => {
    approve({ projectId: project.id, linkIds: [linkId], approved: ready }).then(settled).catch(() => toast(OFFLINE));
  }, [project.id, settled, toast]);
  const onOrderStatus = useCallback((linkId: string, status: Tracking) => {
    const d = new Date();
    setOrderStatus({ projectId: project.id, linkIds: [linkId], status, today: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }).then(settled).catch(() => toast(OFFLINE));
  }, [project.id, settled, toast]);

  const onArea = useCallback((linkId: string, zoneId: string) => {
    const before = latest.current.placements.find((p) => p.linkId === linkId && p.zoneId === zoneId);
    if (before) {
      setPlacements((ps) => ps.filter((p) => p.id !== before.id));
      run(() => takeOutOfArea({ projectId: project.id, linkId, zoneId }), () => setPlacements((ps) => [...ps, before]));
      return;
    }
    const added: Placement = { id: uuidv7(), linkId, zoneId, x: null, y: null };
    setPlacements((ps) => [...ps, added]);
    run(() => putInArea({ projectId: project.id, linkId, zoneId, placementId: added.id }), () => setPlacements((ps) => ps.filter((p) => p.id !== added.id)));
  }, [project.id, run]);

  /* ---------- taking in photos, links and library products ---------- */

  const landed = useCallback((r: DropResult): r is Extract<DropResult, { ok: true }> => {
    if (!r.ok) return false;
    setItems((its) => (its.some((it) => it.linkId === r.item.linkId) ? its : [...its, r.item]));
    if (r.placement) setPlacements((ps) => [...ps, r.placement!]);
    return true;
  }, []);

  /* ---------- naming pictures, quietly ---------- */

  const nameQueue = useRef<{ cardId: string; file?: File; url?: string }[]>([]);
  const namingNow = useRef(false);
  const alive = useRef(true);
  const [toName, setToName] = useState(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  /**
   * The card filler names and sorts new pictures eight at a time, paced to the AI plan's requests per minute, so a pile
   * of 300 takes a few minutes while she already works with them. It never blocks anything; if it can't go on, it says so once.
   */
  const runNaming = useCallback(async () => {
    if (namingNow.current) return;
    namingNow.current = true;
    let fails = 0;
    try {
      while (alive.current && nameQueue.current.length) {
        const batch = nameQueue.current.slice(0, PICTURES_PER_READING);
        setToName(nameQueue.current.length);
        const fd = new FormData();
        for (const b of batch) {
          try {
            const thumb = await downscale(b.file ?? await pictureOf(b.url!), 384, 384, 0.7);
            fd.append("cardId", b.cardId);
            fd.append("thumb", new File([thumb], "thumb.jpg", { type: "image/jpeg" }));
          } catch { /* a picture that can't be read keeps its name */ }
        }
        let pause = 0;
        if (fd.has("cardId")) {
          let r: NamedResult;
          try { r = await nameDropped(fd); } catch { r = { ok: false, error: OFFLINE, retry: true }; }
          if (!r.ok) {
            if (!r.retry || ++fails >= 3) { if (alive.current) toast(r.error); break; }
            await sleep(30_000);
            continue;
          }
          fails = 0;
          pause = r.pauseMs;
          const byCard = new Map(r.named.map((n) => [n.cardId, n]));
          setItems((its) => its.map((it) => {
            const n = byCard.get(it.cardId);
            return n ? { ...it, title: it.title === UNNAMED ? n.title : it.title, groupName: n.groupName ?? it.groupName } : it;
          }));
        }
        nameQueue.current = nameQueue.current.filter((q) => !batch.includes(q));
        if (nameQueue.current.length && pause) await sleep(pause);
      }
    } finally {
      nameQueue.current = [];
      namingNow.current = false;
      if (alive.current) setToName(0);
    }
  }, [toast]);

  // A product saved in the window over this board (founder, 24 Dec 2026): the server sends the board's lines again, and only
  // what the product itself says is taken from them. Places, areas and quantities on this screen stay as they are.
  const sent = useRef(initialItems);
  useEffect(() => {
    if (sent.current === initialItems) return;
    const before = new Map(sent.current.map((it) => [it.linkId, it]));
    const fresh = new Map(initialItems.map((it) => [it.linkId, it]));
    sent.current = initialItems;
    const keys = ["title", "brand", "imageUrl", "currency", "clientPrice", "publicPrice", "supplierName", "groupName", "sourceUrl", "standing"] as const;
    setItems((list) => list.map((it) => {
      const now = fresh.get(it.linkId), was = before.get(it.linkId);
      if (!now) return it;
      const changed = keys.filter((k) => JSON.stringify(now[k]) !== JSON.stringify(was?.[k]));
      return changed.length ? { ...it, ...Object.fromEntries(changed.map((k) => [k, now[k]])) } : it;
    }));
  }, [initialItems]);

  // Pictures that were still waiting for a name when the board was last closed pick up where they stopped.
  useEffect(() => {
    if (!can.addProduct) return;
    const waiting = initialItems.filter((it) => it.title === UNNAMED && it.imageUrl).map((it) => ({ cardId: it.cardId, url: it.imageUrl! }));
    if (!waiting.length) return;
    nameQueue.current.push(...waiting.filter((w, i) => waiting.findIndex((x) => x.cardId === w.cardId) === i));
    void runNaming();
  }, [can.addProduct, initialItems, runNaming]);

  /** Everything dropped, pasted or picked comes through here. `zoneId` is the area it was dropped in, if any. */
  const takeIn = useCallback(async (d: Dropped, into: string | null) => {
    // Off the canvas the views are kept by area, so what comes in without one goes into the first area.
    const zoneId = into ?? listHome.current;
    if (!can.addProduct) { toast("You don't have permission to add products to this project."); return; }
    if (d.sheet && !d.cardId) { setSheet(d.sheet); return; }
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

        // Naming and sorting goes on behind her back, a few pictures at a time; the products are usable meanwhile.
        nameQueue.current.push(...added);
        void runNaming();
      }
    } catch {
      problems.push(OFFLINE);
    } finally {
      busy.current = false;
      setWork(null);
    }
    [...new Set(problems)].slice(0, 3).forEach(toast);
  }, [can.addProduct, landed, project.id, runNaming, toast]);

  /** A new line typed at the foot of the list: a pasted link is read like a dropped one, anything else is the product's name. */
  const onAddRow = useCallback(async (text: string, zoneId: string): Promise<boolean> => {
    if (/^(https?:\/\/|www\.)\S+$/i.test(text)) {
      if (busy.current) { toast("Still adding the last ones. Try again in a moment."); return false; }
      await takeIn({ files: [], urls: [/^https?:/i.test(text) ? text : `https://${text}`], cardId: null }, zoneId);
      return true;
    }
    try {
      const r = await addNamed({ projectId: project.id, name: text, zoneId });
      if (!landed(r)) { toast(r.error); return false; }
      return true;
    } catch { toast(OFFLINE); return false; }
  }, [landed, project.id, takeIn, toast]);

  // Paste works anywhere on the board, as long as the person isn't typing in a field.
  /* ---------- copy a tile, paste it beside itself (founder, 24 Dec 2026) ---------- */

  const tileClip = useRef<string[]>([]);
  const pasteTiles = useCallback(() => {
    if (!can.addProduct || !can.edit) return;
    for (const linkId of tileClip.current) {
      const { placements: ps, items: its } = latest.current;
      const home = gridOrder(ps.filter((p) => p.linkId === linkId))[0] ?? ps.find((p) => p.linkId === linkId);
      const src = its.find((it) => it.linkId === linkId);
      if (!home || !src) continue;
      pending.current++;
      copyTile({ projectId: project.id, linkId, zoneId: home.zoneId }).then((r) => {
        if (!landed(r)) { toast(r.ok ? OFFLINE : r.error); return; }
        const made = r.item.linkId;
        toast(`“${src.title}” is pasted beside itself.`);
        remember(`The pasted “${src.title}” is gone`, () => {
          setItems((all) => all.filter((it) => it.linkId !== made));
          setPlacements((all) => all.filter((p) => p.linkId !== made));
          pending.current++;
          takeOutOfArea({ projectId: project.id, linkId: made, zoneId: home.zoneId })
            .then((out) => (out.ok ? removeLoose({ projectId: project.id, linkId: made, forGood: false }) : out))
            .then((out) => { if (!out.ok) toast(out.error); }).catch(() => toast(OFFLINE)).finally(() => { pending.current--; });
        });
      }).catch(() => toast(OFFLINE)).finally(() => { pending.current--; });
    }
  }, [can.addProduct, can.edit, project.id, landed, remember, toast]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.closest("dialog, [role=dialog]"))) return;
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.key.toLowerCase() !== "c") return;
      if (window.getSelection()?.toString()) return;
      const chosen = [...selectedNow.current].filter((id) => latest.current.placements.some((p) => p.linkId === id));
      if (!chosen.length) return;
      tileClip.current = chosen;
      // The clipboard takes the names, so an older copied link is not pasted in their place.
      void navigator.clipboard?.writeText(chosen.map((id) => latest.current.items.find((it) => it.linkId === id)?.title ?? "").join("\n")).catch(() => {});
      toast(chosen.length === 1 ? "Copied. Paste it with ⌘V or Ctrl+V." : `${chosen.length} products copied. Paste them with ⌘V or Ctrl+V.`);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toast]);

  useEffect(() => {
    if (!can.addProduct) return;
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (!e.clipboardData) return;
      const d = readPaste(e.clipboardData);
      if (!d.files.length && !d.urls.length) {
        if (tileClip.current.length) { e.preventDefault(); pasteTiles(); }
        return;
      }
      e.preventDefault();
      // With the small question open, the paste answers it: the product goes where she clicked.
      const into = spotRef.current?.zoneId ?? null;
      setSpot(null);
      void takeIn(d, into);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [can.addProduct, takeIn, pasteTiles]);

  const onExternalDrop = useCallback((dt: DataTransfer, zoneId: string | null) => {
    setOver(false);
    void readDrop(dt).then((d) => takeIn(d, zoneId));
  }, [takeIn]);

  // Pictures or a link dropped on the studio's first screen started this project; they were held for this board.
  const takeInRef = useRef(takeIn);
  takeInRef.current = takeIn;
  useEffect(() => {
    const d = takeHeldDrop();
    if (d) void takeInRef.current(d, null);
  }, []);
  const onPickPictures = useCallback(() => picker.current?.click(), []);
  const onPickSheet = useCallback(() => sheetPicker.current?.click(), []);

  /** The sheet's lines are in: show them at once, as the list they came from. */
  const onSheetIn = useCallback(async () => {
    setView("list");
    try {
      const r = await freshBoard({ projectId: project.id });
      if (r.ok) { setZones(r.zones); setItems(r.items); setPlacements(r.placements); }
    } catch { /* the board looks again by itself in a moment */ }
  }, [project.id]);

  /** She looked at a marked cell and it is right. */
  const onSeen = useCallback((linkId: string, field: string) => {
    setItems((its) => its.map((it) => (it.linkId === linkId ? { ...it, checks: (it.checks ?? []).filter((f) => f !== field) } : it)));
    clearCheck({ projectId: project.id, linkId, field: field as Parameters<typeof clearCheck>[0]["field"] }).then((r) => { if (!r.ok) toast(r.error); }).catch(() => toast(OFFLINE));
  }, [project.id, toast]);
  seen.current = onSeen;

  /** No product yet: the board shows the canvas with its two hints and nothing that competes with them. */
  const blank = items.length === 0 && can.addProduct;
  const shown: View = blank ? "canvas" : view;
  listHome.current = shown === "canvas" ? null : zones[0]?.id ?? null;
  const mac = useMac();
  const stage = useRef<HTMLDivElement>(null);
  const openAtPress = useRef(false);
  const closeSpot = useCallback(() => setSpot(null), []);
  const onBackgroundClick = useCallback((x: number, y: number, zoneId: string | null) => {
    // The click that puts the question away doesn't ask it again somewhere else.
    if (openAtPress.current) { openAtPress.current = false; return; }
    const r = stage.current ? boxOf(stage.current) : null;
    const v = viewport.current ? boxOf(viewport.current) : null;
    const c = camRef.current;
    if (!r) return;
    setSpot({
      x: Math.max(12, Math.min(x - r.left - 20, r.width - 352)), y: Math.max(12, Math.min(y - r.top - 22, r.height - 128)),
      world: v && c ? toWorld(c, x - v.left, y - v.top) : null, zoneId: can.edit ? zoneId : null,
    });
  }, [can.edit]);
  useEffect(() => { if (shown !== "canvas") setSpot(null); }, [shown]);

  const [name, setName] = useState(project.name);
  const [renaming, setRenaming] = useState(false);
  const unnamed = name === UNNAMED_PROJECT;
  const saveName = (raw: string) => {
    setRenaming(false);
    const next = raw.trim();
    if (!next || next === name) return;
    const before = name;
    setName(next);
    void nameProject({ projectId: project.id, name: next }).then((r) => { if (!r.ok) { setName(before); toast(r.error); } });
  };

  /** Adds an area. From a click on the canvas it goes where she clicked; from the button, to the middle of the screen. */
  const addArea = (raw: string, at?: { x: number; y: number } | null) => {
    const name = raw.trim().slice(0, 120);
    setNaming(false);
    if (!name) return;
    if (zones.some((z) => z.name.toLowerCase() === name.toLowerCase())) { toast("An area with that name already exists in this project."); return; }
    const el = viewport.current;
    const sizeOf = sizesOf(items);
    const rects = zones.map((z) => drawnRect(z, placements, sizeOf));
    // Aim for the middle of the screen; from the Areas view, which has no canvas, aim beside the last area.
    const last = rects[rects.length - 1];
    const near = at ?? (el && cam ? toWorld(cam, el.clientWidth / 2, el.clientHeight / 2)
      : last ? { x: last.x + last.w / 2, y: last.y + last.h / 2 } : { x: NEW_W / 2, y: NEW_H / 2 });
    // Its corner sits where she clicked when there is room; otherwise it goes to the nearest free place.
    const corner = at ? { x: snap(at.x - 24), y: snap(at.y - 24) } : null;
    const m = FRAME_GAP - 1;
    const fits = corner && !rects.some((r) => corner.x - m < r.x + r.w && r.x < corner.x + NEW_W + m && corner.y - m < r.y + r.h && r.y < corner.y + NEW_H + m);
    const spot = fits ? corner : freeSpot(rects, near);
    const frame: Frame = { id: uuidv7(), name, x: spot.x, y: spot.y, w: NEW_W, h: NEW_H };
    setZones((zs) => [...zs, frame]);
    if (el && cam) setCam(reveal(cam, frame, el.clientWidth, el.clientHeight));
    run(() => createFrame({ projectId: project.id, zoneId: frame.id, name, x: frame.x, y: frame.y }),
      () => setZones((zs) => zs.filter((z) => z.id !== frame.id)));
  };

  /** The area goes; its products stay on the canvas, outside the areas (one in another area too stays there). */
  const onDeleteArea = (zoneId: string) => {
    const zone = zones.find((z) => z.id === zoneId);
    if (!zone) return;
    const gone = placements.filter((p) => p.zoneId === zoneId);
    const kept = new Set(placements.filter((p) => p.zoneId !== zoneId).map((p) => p.linkId));
    const loose = gone.filter((p) => !kept.has(p.linkId)).map((p) => p.linkId);
    setZones((zs) => zs.filter((z) => z.id !== zoneId));
    setPlacements((ps) => ps.filter((p) => p.zoneId !== zoneId));
    if (loose.length) setSelected((old) => { const next = new Set(old); for (const id of loose) next.delete(id); return next; });
    run(() => deleteFrame({ projectId: project.id, zoneId }), () => { setZones(zones); setPlacements(placements); });
    toast(loose.length ? `“${zone.name}” is deleted. ${loose.length === 1 ? "Its product waits" : `Its ${loose.length} products wait`} on the board, left of the areas.` : `“${zone.name}” is deleted.`);
  };

  /** A second area like this one, beside it, holding the same products. */
  const onDuplicateArea = (zoneId: string) => {
    const zone = zones.find((z) => z.id === zoneId);
    if (!zone) return;
    const taken = new Set(zones.map((z) => z.name.toLowerCase()));
    let n = 2;
    while (taken.has(`${zone.name} ${n}`.toLowerCase())) n++;
    const name = `${zone.name} ${n}`.slice(0, 120);
    const sizeOf = sizesOf(items);
    const rects = zones.map((z) => drawnRect(z, placements, sizeOf));
    const mine = drawnRect(zone, placements, sizeOf);
    const copy: Frame = { id: uuidv7(), name, x: mine.x + mine.w + FRAME_GAP, y: mine.y, w: zone.w, h: zone.h };
    const copies: Placement[] = gridOrder(placements.filter((p) => p.zoneId === zoneId)).map((p) => ({ ...p, id: uuidv7(), zoneId: copy.id }));
    // Beside the original when there is room; otherwise the shortest step that clears the areas already there.
    const moved = settle([...rects.map((r, i) => ({ ...r, id: zones[i].id })), { ...drawnRect(copy, copies, sizeOf), id: copy.id }], copy.id).get(copy.id);
    if (moved) { copy.x = moved.x; copy.y = moved.y; }
    setZones((zs) => [...zs, copy]);
    setPlacements((ps) => [...ps, ...copies]);
    const el = viewport.current;
    if (el && cam) setCam(reveal(cam, copy, el.clientWidth, el.clientHeight));
    run(() => duplicateFrame({ projectId: project.id, fromZoneId: zoneId, zoneId: copy.id, name, x: copy.x, y: copy.y, placements: copies.map((p, i) => ({ id: p.id, linkId: p.linkId, order: i, c: p.c ?? null, r: p.r ?? null })) }),
      () => { setZones((zs) => zs.filter((z) => z.id !== copy.id)); setPlacements((ps) => ps.filter((p) => p.zoneId !== copy.id)); });
  };

  // An area named on the studio's first screen started this project; it was held for this board.
  const addAreaRef = useRef(addArea);
  addAreaRef.current = addArea;
  useEffect(() => { const n = takeHeldArea(); if (n) addAreaRef.current(n); }, []);

  /* ---------- zoom controls ---------- */

  const zoomBy = (factor: number) => {
    const el = viewport.current;
    if (!el || !cam) return;
    setCam(zoomAt(cam, el.clientWidth / 2, el.clientHeight / 2, cam.z * factor));
  };
  const router = useRouter();
  const [showOne, setShowOne] = useState<string | null>(null);
  const [fitSignal, setFitSignal] = useState(0);
  // Zen mode (founder, 30 Dec 2026): one area alone on the whole screen; the bars, the other areas and the loose products are hidden.
  const [zen, setZen] = useState<string | null>(null);
  useEffect(() => {
    if (!zen) return;
    const key = (e: KeyboardEvent) => {
      const t = e.target;
      if (e.key !== "Escape" || (t instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) || document.querySelector("[data-area-menu], dialog[open], [data-add-spot]")) return;
      // With products chosen, the first Escape lets them go and the next one leaves.
      if (selected.size === 0) setZen(null);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [zen, selected]);
  const inZen = zen != null && shown === "canvas";

  return (
    <div className={`${inZen ? "fixed inset-0 z-40" : "-m-4 md:-m-8 h-[calc(100dvh/var(--ui,1)-var(--bar))]"} flex flex-col bg-canvas`} data-board data-zen-on={inZen || undefined} data-dragging-over={over || undefined}
      onDragOver={(e) => { if (can.addProduct && carriesSomething(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(e) => { if (can.addProduct && carriesSomething(e.dataTransfer)) { e.preventDefault(); onExternalDrop(e.dataTransfer, (e.target as HTMLElement).closest?.("[data-zone]")?.getAttribute("data-zone") ?? null); } }}>
      <header hidden={inZen} className="min-h-14 md:h-[76px] shrink-0 border-b border-hairline bg-surface/80 backdrop-blur px-3 md:px-4 py-2 md:py-0 flex flex-wrap md:flex-nowrap items-center gap-x-4 gap-y-2">
        <div className="basis-full md:basis-0 flex-1 min-w-0 flex items-center gap-2.5">
          <Link href={`/app/projects/${project.id}`} aria-label="Back to the project"
            className="h-10 w-10 shrink-0 grid place-items-center rounded-[8px] text-[22px] leading-none text-ink-secondary hover:bg-hover hover:text-ink"><IconBack /></Link>
          {renaming ? (
            <form className="min-w-0 flex-1 max-w-[560px]" onSubmit={(e) => { e.preventDefault(); saveName(String(new FormData(e.currentTarget).get("name") ?? "")); }}>
              <input name="name" autoFocus defaultValue={unnamed ? "" : name} maxLength={160} placeholder="Project name, e.g. Seaside house" aria-label="Project name"
                onBlur={(e) => saveName(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Escape") setRenaming(false); }}
                className="input !h-[52px] w-full font-display !text-[28px] md:!text-[36px]" data-project-name-input />
            </form>
          ) : can.rename ? (
            <button type="button" onClick={() => setRenaming(true)} title="Click to rename this project" data-project-name
              className={`min-w-0 rounded-[8px] px-1.5 -mx-1.5 h-[52px] font-display text-[28px] md:text-[38px] leading-[1.2] truncate text-left hover:bg-hover ${unnamed ? "text-ink-muted underline decoration-dashed decoration-1 underline-offset-[6px]" : ""}`}>
              <h1 className="truncate">{unnamed ? "Name this project" : name}</h1>
            </button>
          ) : (
            <h1 className="font-display text-[28px] md:text-[38px] leading-[1.2] truncate">{name}</h1>
          )}
          <span className="font-mono text-[14px] text-ink-muted shrink-0">{project.code}</span>
          {lockNote && <span className="pill pill-neutral shrink-0" title={lockNote}>View only</span>}
        </div>
        {/* The zoom sits left of the view switch, so the switch and the buttons never change place between views (founder, 23 Dec 2026). */}
        {can.edit && !blank && (
          <button data-undo className="shrink-0 h-8 px-3 rounded-[10px] border border-hairline bg-surface text-[12px] font-medium text-ink-secondary hover:text-ink disabled:opacity-40"
            onClick={undo} disabled={undoCount === 0} title="Undo the last move (⌘Z, or Ctrl+Z on Windows)">Undo</button>
        )}
        {shown === "canvas" && cam && !blank && (
          <div data-zoom className="shrink-0 flex items-center rounded-[10px] border border-hairline bg-surface">
            <button className="h-8 w-8 grid place-items-center text-ink-secondary hover:text-ink disabled:opacity-40" onClick={() => zoomBy(1 / 1.2)} disabled={cam.z <= ZOOM_MIN} aria-label="Zoom out">−</button>
            <button className="h-8 min-w-[52px] px-1 text-[12px] num text-ink-secondary hover:text-ink" onClick={() => setFitSignal((n) => n + 1)} title="Show every area">
              {Math.round(cam.z * 100)}%
            </button>
            <button className="h-8 w-8 grid place-items-center text-ink-secondary hover:text-ink disabled:opacity-40" onClick={() => zoomBy(1.2)} disabled={cam.z >= ZOOM_MAX} aria-label="Zoom in">+</button>
            <button data-fit className="h-8 px-3 border-l border-hairline text-[12px] font-medium text-ink-secondary hover:text-ink" onClick={() => setFitSignal((n) => n + 1)} title="Fit every area on the screen">Fit</button>
          </div>
        )}

        <div role="tablist" aria-label="Board view" hidden={blank} className={`shrink-0 rounded-[10px] bg-subtle border border-hairline p-0.5 ${blank ? "" : "flex"}`}>
          {VIEWS.map((v) => (
            <button key={v.key} role="tab" aria-selected={view === v.key} onClick={() => setView(v.key)}
              className={`h-8 px-3.5 rounded-[8px] text-[13px] font-medium ${view === v.key ? "bg-surface text-ink shadow-card" : "text-ink-secondary hover:text-ink"}`}>
              {v.label}
            </button>
          ))}
          <Link href={`/app/projects/${project.id}/quotes`} data-view-quotes title="Quotations for this project"
            className="h-8 px-3.5 rounded-[8px] text-[13px] font-medium text-ink-secondary hover:text-ink inline-flex items-center">
            Quotations
          </Link>
        </div>

        <div className="flex-1 md:flex-none min-w-0 flex items-center justify-end gap-2 whitespace-nowrap">
          {/* Library first; then the ways to add, one style, side by side (founder, 23 Dec 2026). An area is added by a click on
              the canvas, so the bar has no button for it; only the name box shows here when the canvas asks for one. */}
          {can.addProduct && (!blank || hasLibrary) && <span className="hidden md:contents"><button type="button" className="btn-quiet" aria-pressed={library} onClick={() => setLibrary((v) => !v)} data-open-library>{blank ? "Bring from the library" : "Library"}</button></span>}
          <span className="hidden md:contents">
          {can.createArea && (naming ? (
            <form onSubmit={(e) => { e.preventDefault(); addArea(String(new FormData(e.currentTarget).get("name") ?? "")); }}>
              <input name="name" autoFocus maxLength={120} placeholder="Area name, e.g. Terrace" aria-label="New area name"
                onBlur={(e) => addArea(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Escape") setNaming(false); }}
                className="input h-9 w-[220px]" />
            </form>
          ) : null)}
          </span>
          {can.addProduct && (
            <>
              {!blank && <button type="button" className="btn-quiet" onClick={() => picker.current?.click()} data-add-pictures>+ Pictures</button>}
              <input ref={sheetPicker} type="file" accept={SHEET_ACCEPT} hidden data-sheet-input
                onChange={(e) => { const f = e.target.files?.[0] ?? null; e.target.value = ""; if (f) setSheet(f); }} />
              <input ref={picker} type="file" accept="image/*" multiple hidden data-picture-input
                onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; const into = pickInto.current; pickInto.current = null; if (files.length) void takeIn({ files, urls: [], cardId: null }, into); }} />
              {!blank && <span className="hidden md:contents"><Link href={`/app/library/new?project=${project.id}`} className="btn-quiet" data-add-product>+ Product</Link></span>}
            </>
          )}
        </div>
      </header>

      <div ref={stage} className="flex-1 min-h-0 relative" onPointerDownCapture={() => { openAtPress.current = spotRef.current != null; }}>
        {shown === "canvas" && (
          <CanvasView
            projectId={project.id}
            zones={zones} setZones={setZones} items={items} placements={placements}
            can={can} cam={cam} setCam={setCam} viewport={viewport} fitSignal={fitSignal}
            onFrameChanged={onFrameChanged} onRename={onRename} onArrange={onArrange} onPlace={onPlace} onTakeOut={onTakeOut} onMoveLoose={onMoveLoose} onSize={onSize} onLooseFate={can.removeLoose ? onLooseFate : null} onRemoveLoose={onRemoveLoose}
            onAddArea={() => setNaming(true)} onExternalDrop={onExternalDrop} onSetAside={onSetAside} onQty={can.editRow ? onQty : null} onDeleteArea={onDeleteArea} onDuplicateArea={onDuplicateArea}
            onBackgroundClick={can.addProduct || can.createArea ? onBackgroundClick : null} onPickPictures={onPickPictures} onPickSheet={onPickSheet}
            selected={selected} onToggle={choosing ? onToggle : null} onChooseMany={choosing ? onChooseMany : null}
            zen={inZen ? zen : null} onZen={setZen}
          />
        )}
        {spot && shown === "canvas" && (
          <AddSpot at={spot} mac={mac} product={can.addProduct} area={can.createArea} areaName={spot.zoneId ? zones.find((z) => z.id === spot.zoneId)?.name : null}
            onTake={(d) => void takeIn(d, spot.zoneId)} onArea={(n) => addArea(n, spot.world)} onClose={closeSpot}
            onPickPictures={() => { pickInto.current = spot.zoneId; picker.current?.click(); }} />
        )}
        {(shown === "areas" || shown === "types") && (
          <GridView by={shown === "areas" ? "area" : "type"} zones={zones} items={inArea} placements={placements} projectId={project.id}
            canAdd={can.addProduct} onSetAside={can.setAside ? onSetAside : null}
            selected={selected} onToggle={choosing ? onToggle : null} onChooseMany={choosing ? onChooseMany : null} />
        )}
        {shown === "list" && <ListView zones={zones} items={inArea} waiting={waiting} placements={placements} altFor={can.findAlternatives ? project.id : null} projectId={project.id}
          seeCost={can.seeCost} selected={selected} onToggle={choosing ? onToggle : null} onChooseMany={choosing ? onChooseMany : null}
          onEdit={can.editRow ? onRowEdit : null} onAcceptQuote={can.acceptQuote ? onAcceptQuote : null} onAnswer={can.recordAnswer ? onAnswer : null} onArea={can.edit ? onArea : null} onAddRow={can.addProduct ? onAddRow : null} suppliers={suppliers}
          onSeen={can.editRow ? onSeen : null} onPickSheet={can.addProduct ? onPickSheet : null}
          onReady={can.approve && can.unapprove ? onReady : null} onOrderStatus={can.order ? onOrderStatus : null} onShow={can.show ? setShowOne : null} onRemind={can.askPrices ? onRemind : null} start={listStart} />}
        {showOne && items.some((it) => it.linkId === showOne) && <ShowDialog projectId={project.id} chosen={items.filter((it) => it.linkId === showOne)} suggested={unnamed ? "" : name} onClose={() => setShowOne(null)}
          onMade={(r) => onActed({ ok: true, standing: r.standing, done: r.shown })} onFull={() => router.push(`/app/projects/${project.id}/presentations/new?links=${showOne}`)} />}
        {sheet && can.addProduct && <ImportDialog projectId={project.id} file={sheet} can={{ seeCost: can.seeCost }} onClose={() => setSheet(null)} onDone={() => void onSheetIn()} />}
        {choosing && <ActionBar projectId={project.id} projectName={name} chosen={chosen} can={can} usualPct={usualPct} onDone={onActed} onClear={clearChosen} onAside={onAsideMany} onTakeOff={can.removeLoose ? onTakeOffMany : null} toast={toast} suppliers={suppliers} />}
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

      {toName > 0 && !work && (
        <p role="status" data-naming className="fixed left-4 bottom-4 z-40 rounded-full bg-surface border border-hairline shadow-card px-3.5 h-8 inline-flex items-center gap-2 text-[12px] text-ink-secondary">
          <span className="h-1.5 w-1.5 rounded-full bg-ink/60 animate-pulse" aria-hidden />
          Naming and sorting <span className="num">{toName}</span> {toName === 1 ? "picture" : "pictures"}. You can keep working.
        </p>
      )}

      <div aria-live="polite" className={`fixed right-5 z-50 flex flex-col items-end gap-2 ${choosing && chosen.length > 0 ? "bottom-[92px]" : "bottom-5"}`}>
        {toasts.map((t) => (
          <div key={t.id} className="max-w-[360px] rounded-[12px] bg-ink text-[13px] text-surface px-4 py-3 shadow-lift">{t.text}</div>
        ))}
      </div>
    </div>
  );
}

