import type { Standing } from "./item-steps";
/** Board geometry, in board units (one unit is one CSS pixel at 100% zoom). Pure, so the views share it. */

export type Frame = { id: string; name: string; x: number; y: number; w: number; h: number };
export type Item = {
  linkId: string; cardId: string; title: string; brand: string | null; imageUrl: string | null;
  quantity: string; currency: string; clientPrice: string | null; publicPrice: string | null;
  supplierName: string | null; groupName: string | null;
  /** The page the product came from, for the studio's own eyes only. */
  sourceUrl?: string | null;
  /** The studio's own note on this product in this project. */
  notes?: string | null;
  /** Parts of the line to check after it came in from a sheet: name, area, price, link, client, quantity, cost. */
  checks?: string[];
  /** The newest note the client wrote about this product on a link, in their own words. */
  clientNote?: { body: string; by: string; at: string; more: number } | null;
  /** Set while the price is a rough estimate: the plus-or-minus percentage. */
  roughPct?: string | null;
  /** An accepted AI alternative (spec 3.4.5): marked on its tile so it reads as the second option beside the original. */
  isAlternative?: boolean;
  /** Where the product stands by itself: its step, the flags left on it, its cost and price. Missing on a product added a moment ago. */
  standing?: Standing;
};
/** A product's spot inside one area's frame, relative to the frame's corner. Null x/y: not placed by hand yet. */
export type Placement = { id: string; linkId: string; zoneId: string; x: number | null; y: number | null };
export type Point = { x: number; y: number };
export type Camera = { x: number; y: number; z: number };

export const TILE_W = 148;
export const TILE_IMG_H = 156;
export const TILE_H = 196;
export const GAP = 18;
export const PAD = 22;
export const HEADER_H = 56;
export const MIN_W = 300;
export const MIN_H = 220;
export const NEW_W = 480;
export const NEW_H = 360;
export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 2;

export type Rect = { x: number; y: number; w: number; h: number };
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Where each product sits in a frame. Hand-placed products keep their spot; the rest fill the first
 * free cells of a tidy grid, in the order they arrived, so nothing ever lands on top of something else.
 */
export function resolvePositions(frameWidth: number, placements: Placement[]): Map<string, Point> {
  const out = new Map<string, Point>();
  const taken: Rect[] = [];
  for (const p of placements) {
    if (p.x == null || p.y == null) continue;
    out.set(p.id, { x: p.x, y: p.y });
    taken.push({ x: p.x, y: p.y, w: TILE_W, h: TILE_H });
  }
  const cols = Math.max(1, Math.floor((frameWidth - 2 * PAD + GAP) / (TILE_W + GAP)));
  let slot = 0;
  for (const p of placements) {
    if (out.has(p.id)) continue;
    for (;; slot++) {
      const cell = { x: PAD + (slot % cols) * (TILE_W + GAP), y: HEADER_H + Math.floor(slot / cols) * (TILE_H + GAP), w: TILE_W, h: TILE_H };
      if (taken.some((t) => overlaps(t, cell))) continue;
      out.set(p.id, { x: cell.x, y: cell.y });
      taken.push(cell);
      slot++;
      break;
    }
  }
  return out;
}

/** The smallest frame that still shows every product inside it. */
export function contentSize(positions: Iterable<Point>): { w: number; h: number } {
  let w = MIN_W, h = MIN_H;
  for (const p of positions) {
    w = Math.max(w, p.x + TILE_W + PAD);
    h = Math.max(h, p.y + TILE_H + PAD);
  }
  return { w, h };
}

/** A frame grows to fit what's in it, so a product is never cut off by a frame drawn too small. */
export function displaySize(frame: Frame, positions: Iterable<Point>): { w: number; h: number } {
  const c = contentSize(positions);
  return { w: Math.max(frame.w, c.w), h: Math.max(frame.h, c.h) };
}

/** Keeps a dropped product inside its frame's working area, below the title. */
export function clampInside(p: Point): Point {
  return { x: Math.round(Math.max(8, p.x)), y: Math.round(Math.max(HEADER_H - 8, p.y)) };
}

/** Where a frame is drawn: its stored corner, grown to fit the products placed in it. */
export function drawnRect(frame: Frame, placements: Placement[]): Rect {
  const pos = resolvePositions(frame.w, placements.filter((p) => p.zoneId === frame.id));
  return { x: frame.x, y: frame.y, ...displaySize(frame, pos.values()) };
}

/** The tidy layout new projects start with: three areas across, one row under the next. */
export const gridSlot = (i: number): Point => ({ x: (i % 3) * 520, y: Math.floor(i / 3) * 400 });

export const FRAME_GAP = 40;

/** How tall a frame of this width is drawn when it holds `n` products in its tidy grid. */
export function heightFor(width: number, n: number): number {
  const cols = Math.max(1, Math.floor((width - 2 * PAD + GAP) / (TILE_W + GAP)));
  return Math.max(MIN_H, HEADER_H + Math.ceil(n / cols) * (TILE_H + GAP) - GAP + PAD);
}

/** A frame for an area that arrives with `n` products at once: wide enough that it reads as a block, not a ribbon. */
export function sizeFor(n: number): { w: number; h: number } {
  const cols = clamp(Math.ceil(Math.sqrt(n * 1.2)), 2, 8);
  const w = Math.max(NEW_W, 2 * PAD + cols * TILE_W + (cols - 1) * GAP);
  return { w, h: Math.max(NEW_H, heightFor(w, n)) };
}

/**
 * Where a new frame goes so it never lands on another one. The candidates are the tidy grid slots and the spots
 * lined up beside each existing frame; the free one nearest `near` wins. An empty board puts it at `near`.
 */
export function freeSpot(rects: Rect[], near: Point): Point {
  if (!rects.length) return { x: Math.round(near.x - NEW_W / 2), y: Math.round(near.y - NEW_H / 2) };
  const m = FRAME_GAP - 1;
  const free = (p: Point) => !rects.some((r) => overlaps({ x: p.x - m, y: p.y - m, w: NEW_W + 2 * m, h: NEW_H + 2 * m }, r));
  const candidates: Point[] = [];
  for (let i = 0; i < rects.length + 3; i++) candidates.push(gridSlot(i));
  for (const r of rects) {
    candidates.push(
      { x: r.x + r.w + FRAME_GAP, y: r.y }, { x: r.x, y: r.y + r.h + FRAME_GAP },
      { x: r.x - NEW_W - FRAME_GAP, y: r.y }, { x: r.x, y: r.y - NEW_H - FRAME_GAP },
    );
  }
  // New areas read like the page, so a spot that grows the board upwards or leftwards must be clearly nearer to win.
  const minX = Math.min(...rects.map((r) => r.x)), minY = Math.min(...rects.map((r) => r.y));
  const cost = (p: Point) => Math.hypot(p.x + NEW_W / 2 - near.x, p.y + NEW_H / 2 - near.y) * (p.x < minX || p.y < minY ? 1.5 : 1);
  // The spot right of the rightmost frame is always free, so there is always an answer.
  const best = candidates.filter(free).sort((a, b) => cost(a) - cost(b))[0];
  return { x: Math.round(best.x), y: Math.round(best.y) };
}

export const toWorld = (cam: Camera, sx: number, sy: number): Point => ({ x: (sx - cam.x) / cam.z, y: (sy - cam.y) / cam.z });

/** The camera unchanged if `rect` is already in view; otherwise one centred on it, zoomed out only if it must be. */
export function reveal(cam: Camera, rect: Rect, vw: number, vh: number): Camera {
  const sx = rect.x * cam.z + cam.x, sy = rect.y * cam.z + cam.y;
  if (sx >= 0 && sy >= 0 && sx + rect.w * cam.z <= vw && sy + rect.h * cam.z <= vh) return cam;
  const z = clamp(Math.min(cam.z, (vw - 128) / rect.w, (vh - 128) / rect.h), ZOOM_MIN, ZOOM_MAX);
  return { x: Math.round(vw / 2 - (rect.x + rect.w / 2) * z), y: Math.round(vh / 2 - (rect.y + rect.h / 2) * z), z };
}

/** Zooms around a point on screen so the spot under the pointer stays put. */
export function zoomAt(cam: Camera, sx: number, sy: number, nextZ: number): Camera {
  const z = clamp(nextZ, ZOOM_MIN, ZOOM_MAX);
  return { x: sx - ((sx - cam.x) * z) / cam.z, y: sy - ((sy - cam.y) * z) / cam.z, z };
}

/** A camera that shows every frame, at no more than 100%. */
export function fitCamera(rects: Rect[], vw: number, vh: number): Camera {
  if (!rects.length) return { x: Math.round(vw / 2 - NEW_W / 2), y: 72, z: 1 };
  const minX = Math.min(...rects.map((r) => r.x)), minY = Math.min(...rects.map((r) => r.y));
  const maxX = Math.max(...rects.map((r) => r.x + r.w)), maxY = Math.max(...rects.map((r) => r.y + r.h));
  const margin = 64;
  const z = clamp(Math.min((vw - 2 * margin) / (maxX - minX), (vh - 2 * margin) / (maxY - minY), 1), ZOOM_MIN, ZOOM_MAX);
  return { x: Math.round((vw - (maxX - minX) * z) / 2 - minX * z), y: Math.round(Math.max(margin, (vh - (maxY - minY) * z) / 2) - minY * z), z };
}
