import type { Standing } from "./item-steps";
/** Board geometry, in board units (one unit is one CSS pixel at 100% zoom). Pure, so the views share it. */

export type Frame = { id: string; name: string; x: number; y: number; w: number; h: number };
export type Item = {
  linkId: string; cardId: string; title: string; brand: string | null; imageUrl: string | null;
  quantity: string; currency: string; clientPrice: string | null; publicPrice: string | null;
  supplierName: string | null; groupName: string | null;
  /** Where it sits on the canvas while it is in no area; null until someone has put it somewhere. */
  looseX?: number | null; looseY?: number | null;
  /** The page the product came from, for the studio's own eyes only. */
  sourceUrl?: string | null;
  /** The studio's own note on this product in this project. */
  notes?: string | null;
  /** Who places the order: "studio", "client" or "contractor". */
  orderedBy?: string | null;
  /** When it should arrive: a day set by hand, or worked out from the day of the order and the supplier's lead time. */
  deliveryDate?: string | null; notOrderedSaid?: boolean; orderDate?: string | null; leadDays?: number | null; leadText?: string | null;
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
/** Room for the area's name, set large (founder, 23 Dec 2026: "maybe even twice the size"). */
export const HEADER_H = 78;
/** The canvas's dotted grid. Every area's corner and size sit on it (founder, 23 Dec 2026: "always keep them aligned on the grid"). */
export const GRID = 22;
export const snap = (v: number) => Math.round(v / GRID) * GRID;
export const snapUp = (v: number) => Math.ceil(v / GRID) * GRID;
export const MIN_W = 308;
export const MIN_H = 220;
export const NEW_W = 484;
export const NEW_H = 352;
export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 2;

export type Rect = { x: number; y: number; w: number; h: number };
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** How many products fit side by side in a frame of this width. */
export const columnsFor = (frameWidth: number) => Math.max(1, Math.floor((frameWidth - 2 * PAD + GAP) / (TILE_W + GAP)));

/**
 * The order of an area's products. The stored x and y of a product are only its place in line (founder, 23 Dec 2026:
 * products always sit in a grid): rows first, then left to right, and a product that has no place yet goes last, in
 * the order it arrived. `orderArea` writes x = 0, 1, 2… with y = 0; older hand-placed spots still read sensibly.
 */
export function gridOrder(placements: Placement[]): Placement[] {
  const row = (p: Placement) => (p.y == null || p.x == null ? Infinity : Math.floor((p.y - HEADER_H + TILE_H / 2) / (TILE_H + GAP)));
  return placements.map((p, i) => ({ p, i, r: row(p) }))
    .sort((a, b) => (a.r - b.r) || ((a.p.x ?? 0) - (b.p.x ?? 0)) || (a.i - b.i)).map((e) => e.p);
}

/** Where each product sits in a frame: always a tidy grid, as many across as the frame's width allows. */
export function resolvePositions(frameWidth: number, placements: Placement[]): Map<string, Point> {
  const out = new Map<string, Point>();
  const cols = columnsFor(frameWidth);
  gridOrder(placements).forEach((p, i) => out.set(p.id, { x: PAD + (i % cols) * (TILE_W + GAP), y: HEADER_H + Math.floor(i / cols) * (TILE_H + GAP) }));
  return out;
}

/** The place in line a product dropped at `spot` (its corner, inside the frame) takes among `others` products. */
export function dropIndex(frameWidth: number, spot: Point, others: number): number {
  const cols = columnsFor(frameWidth);
  const col = clamp(Math.round((spot.x - PAD) / (TILE_W + GAP)), 0, cols - 1);
  const row = Math.max(0, Math.round((spot.y - HEADER_H) / (TILE_H + GAP)));
  return Math.min(others, row * cols + col);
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
  return { w: snapUp(Math.max(frame.w, c.w)), h: snapUp(Math.max(frame.h, c.h)) };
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
export const gridSlot = (i: number): Point => ({ x: (i % 3) * 528, y: Math.floor(i / 3) * 396 });

/** The smallest gap between two areas: one dot of the grid (founder, 23 Dec 2026: two was too far apart). */
export const FRAME_GAP = GRID;

/** How tall a frame of this width is drawn when it holds `n` products in its tidy grid. */
export function heightFor(width: number, n: number): number {
  const cols = columnsFor(width);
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
  if (!rects.length) return { x: snap(near.x - NEW_W / 2), y: snap(near.y - NEW_H / 2) };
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
  return { x: snap(best.x), y: snap(best.y) };
}

/**
 * Areas never lie on top of each other (founder, 23 Dec 2026). Given every frame as it is drawn, returns the new
 * corner of each frame that has to move. The frame the person just moved (`yielding`) is the one that gives way: the
 * areas already there stay where they are ("the something else should not move") and it takes the shortest step that
 * clears them. With none named, the frames keep their reading order and a later one makes room for an earlier one.
 */
export function settle(rects: (Rect & { id: string })[], yielding?: string | null): Map<string, Point> {
  const order = [...rects].sort((a, b) => (a.id === yielding ? 1 : b.id === yielding ? -1 : 0) || a.y - b.y || a.x - b.x);
  const placed: Rect[] = [];
  const moved = new Map<string, Point>();
  const g = FRAME_GAP;
  const hit = (r: Rect) => placed.find((p) => r.x < p.x + p.w + g && p.x < r.x + r.w + g && r.y < p.y + p.h + g && p.y < r.y + r.h + g);
  for (const o of order) {
    // Every frame sits on the grid, so one that was left off it (an older board) is brought onto it here too.
    const r = { x: snap(o.x), y: snap(o.y), w: snapUp(o.w), h: snapUp(o.h) };
    for (let i = 0; i < 60; i++) {
      const p = hit(r);
      if (!p) break;
      const right = p.x + p.w + g - r.x, down = p.y + p.h + g - r.y, left = r.x + r.w + g - p.x, up = r.y + r.h + g - p.y;
      // The first tries take the shortest way out, whichever side that is; after that only right or down, which always ends.
      const step = i < 12 ? Math.min(right, down, left, up) : Math.min(right, down);
      if (step === down) r.y += down; else if (step === right) r.x += right; else if (step === up) r.y -= up; else r.x -= left;
    }
    placed.push(r);
    if (r.x !== o.x || r.y !== o.y) moved.set(o.id, { x: r.x, y: r.y });
  }
  return moved;
}

/**
 * A frame being resized stops at its neighbours: `next` with the borders that moved pulled back until it keeps the gap
 * to every other frame. Null when that leaves no room (it then stays as it was).
 */
export function resizeWithin(before: Rect, next: Rect, others: Rect[]): Rect | null {
  const g = FRAME_GAP;
  let l = next.x, t = next.y, r = next.x + next.w, b = next.y + next.h;
  const bl = before.x, bt = before.y, br = before.x + before.w, bb = before.y + before.h;
  for (let i = 0; i < 2 * others.length + 2; i++) {
    const o = others.find((o) => l < o.x + o.w + g && o.x < r + g && t < o.y + o.h + g && o.y < b + g);
    if (!o) return { x: l, y: t, w: r - l, h: b - t };
    // Only a border that moved outwards can be the one that reached the neighbour; the smallest pull-back wins.
    const ways: [number, () => void][] = [];
    if (r > br && o.x - g >= br) ways.push([r - (o.x - g), () => { r = o.x - g; }]);
    if (l < bl && o.x + o.w + g <= bl) ways.push([o.x + o.w + g - l, () => { l = o.x + o.w + g; }]);
    if (b > bb && o.y - g >= bb) ways.push([b - (o.y - g), () => { b = o.y - g; }]);
    if (t < bt && o.y + o.h + g <= bt) ways.push([o.y + o.h + g - t, () => { t = o.y + o.h + g; }]);
    if (!ways.length) return null;
    ways.sort((x, y) => x[0] - y[0])[0][1]();
  }
  return null;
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

/** A product in no area sits alone on the canvas (founder, 23 Dec 2026). These are its steps from one to the next. */
export const LOOSE_DX = 8 * GRID;
export const LOOSE_DY = 10 * GRID;
const LOOSE_ROWS = 6;

/**
 * Where each product that is in no area sits on the canvas: where it was last put, or, until someone has moved it,
 * in columns left of the areas, in the order they arrived.
 */
export function looseSpots(loose: { linkId: string; looseX?: number | null; looseY?: number | null }[], frames: Rect[]): Map<string, Point> {
  const out = new Map<string, Point>();
  // They gather at the top left (founder, 24 Dec 2026): left of the leftmost area, three dots away, from the top of the
  // highest area downwards; a full column starts another one further left. With no area yet they start at the origin.
  const left = frames.length ? Math.min(...frames.map((f) => f.x)) - 3 * GRID - TILE_W : 0;
  const top = frames.length ? Math.min(...frames.map((f) => f.y)) : 0;
  loose.forEach((it, i) => out.set(it.linkId, { x: left - Math.floor(i / LOOSE_ROWS) * LOOSE_DX, y: top + (i % LOOSE_ROWS) * LOOSE_DY }));
  return out;
}
