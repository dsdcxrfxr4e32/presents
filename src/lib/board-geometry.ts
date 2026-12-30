import type { Standing } from "./item-steps";
/** Board geometry, in board units (one unit is one CSS pixel at 100% zoom). Pure, so the views share it. */

export type Frame = { id: string; name: string; x: number; y: number; w: number; h: number };
export type Item = {
  linkId: string; cardId: string; title: string; brand: string | null; imageUrl: string | null;
  quantity: string; currency: string; clientPrice: string | null; publicPrice: string | null;
  supplierName: string | null; groupName: string | null;
  /** How large it is drawn on the board: 1, 2 or 3 places wide. */
  size?: number | null;
  /** Where it was put on the canvas while it is in no area; null until someone has put it somewhere. */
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
export type Placement = {
  id: string; linkId: string; zoneId: string; x: number | null; y: number | null;
  /** Where it was put inside its area, in dots across and down from the area's first spot (founder, 30 Dec 2026: "on the grid, but like anywhere we want"). None: it takes the first free spot. */
  c?: number | null; r?: number | null;
};
export type Cell = { c: number; r: number };
export type Point = { x: number; y: number };
export type Camera = { x: number; y: number; z: number };

/**
 * Everything on the board sits on its dots (founder, 30 Dec 2026: resizing "should move in increments, like the grids on
 * the dots"): the smallest product is 7 dots wide and 9 tall, one dot lies between two products, and an area's products
 * start one dot in from its left edge and four dots down, under its name.
 */
export const TILE_W = 154;
export const TILE_IMG_H = 158;
export const TILE_H = 198;
export const GAP = 22;
export const PAD = 22;
/** Room for the area's name, set large (founder, 23 Dec 2026: "maybe even twice the size"). */
export const HEADER_H = 88;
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

/**
 * The size of a product on the board (founder, 30 Dec 2026): how many dots wide and how many dots tall, each on its
 * own, so a sofa can be wide and a rug tall, and the corner moves one dot at a time (his words: "in increments, like the
 * grids on the dots"). The photo grows; the name under it keeps its size, so names line up.
 * One number holds both: 1 is the smallest, 7 dots by 9, and any other is a hundred times the width plus the height in
 * dots (1519 is 15 wide, 19 tall). The numbers saved while sizes were whole places (2, 3, and 11 to 33) still read.
 */
export type TileSize = number;
export const W_MIN = TILE_W / GRID, H_MIN = TILE_H / GRID, W_MAX = 63, H_MAX = 79;
/** A wide photo makes a card that is lower than the smallest one: its photo and the name under it still fit. */
export const H_LOW = 4;
/** The room under the photo for the name. */
const NAME_H = TILE_H - TILE_IMG_H;
export type SizeOf = (linkId: string) => TileSize;
const place = (n: number) => n === 1 || n === 2 || n === 3;
const inDots = (n: number) => { const w = Math.floor(n / 100), h = n % 100; return w >= W_MIN && w <= W_MAX && h >= H_LOW && h <= H_MAX; };
/** Whether this number is a size at all, in any way it was ever written. */
export const isSize = (n: number) => Number.isInteger(n) && (place(n) || (n < 100 && place(Math.floor(n / 10)) && place(n % 10)) || inDots(n));
export const sizeCode = (w: number, h: number): TileSize => (w === W_MIN && h === H_MIN ? 1 : w * 100 + h);
/** Dots across and dots down of a size. A size of whole places reads as that many places and the dots between them. */
export const wOf = (n: number) => (n >= 100 ? Math.floor(n / 100) : (n < 10 ? n : Math.floor(n / 10)) * (W_MIN + 1) - 1);
export const hOf = (n: number) => (n >= 100 ? n % 100 : (n < 10 ? n : n % 10) * (H_MIN + 1) - 1);
export const asSize = (n: number | null | undefined): TileSize => (n != null && isSize(n) ? sizeCode(wOf(n), hOf(n)) : 1);
/** The widest of these sizes, in dots. */
const widest = (sizes: number[]) => Math.max(W_MIN, ...sizes.map(wOf));
const single: SizeOf = () => 1;
export const sizesOf = (items: { linkId: string; size?: number | null }[]): SizeOf => {
  const m = new Map(items.filter((it) => (it.size ?? 1) !== 1).map((it) => [it.linkId, asSize(it.size)]));
  return m.size ? (id) => m.get(id) ?? 1 : single;
};
/** A product this many dots wide or tall, in the board's own measure. */
export const tileW = (dots: number) => dots * GRID;
export const tileH = (dots: number) => dots * GRID;
/** The photo's height: all of the tile but the room for its name. */
export const photoH = (dots: number) => tileH(dots) - (TILE_H - TILE_IMG_H);
/** The shape of the smallest card's photo: a product without a picture grows in it. */
export const PLAIN_SHAPE = TILE_W / TILE_IMG_H;

/**
 * The sizes a photo of this shape (its width over its height) may take, smallest first: the smallest, which every
 * product shares, and then one for every dot the card can grow, always in the photo's own shape, so the full picture
 * shows (founder, 30 Dec 2026: the corner "should not allow any shape that does not show the full picture", "only
 * ... expand in a direction that will allow the full photo to be shown"). A wide photo grows a dot wider at a time and
 * takes the height that goes with it; a tall one grows a dot taller and takes its width.
 */
export function sizesFor(shape: number): { w: number; h: number }[] {
  const out = [{ w: W_MIN, h: H_MIN }];
  if (shape >= PLAIN_SHAPE) {
    for (let w = W_MIN + 1; w <= W_MAX; w++) {
      const h = Math.max(H_LOW, Math.ceil((tileW(w) / shape + NAME_H) / GRID - 1e-9));
      if (h <= H_MAX) out.push({ w, h });
    }
  } else {
    for (let h = H_MIN + 1; h <= H_MAX; h++) out.push({ w: clamp(Math.ceil((photoH(h) * shape) / GRID - 1e-9), W_MIN, W_MAX), h });
  }
  return out;
}

/**
 * The size a corner pulled this far asks for. Each dot the pointer travels, sideways or downwards, whichever is
 * further, is one step along the sizes its photo allows.
 */
export function pulledSize(from: number, dx: number, dy: number, shape = PLAIN_SHAPE): TileSize {
  const sizes = sizesFor(shape), w = wOf(from), h = hOf(from);
  let at = 0;
  // A size saved before the photo's shape counted starts from the allowed one nearest to it.
  sizes.forEach((s, i) => { if (Math.hypot(s.w - w, s.h - h) < Math.hypot(sizes[at].w - w, sizes[at].h - h)) at = i; });
  const to = sizes[clamp(at + Math.round((Math.abs(dx) > Math.abs(dy) ? dx : dy) / GRID), 0, sizes.length - 1)];
  return sizeCode(to.w, to.h);
}

/**
 * The photo itself inside a card of this size: the largest box of the photo's own shape that fits, so nothing of it
 * is cut and no band stands beside it. The smallest card, and one whose photo's shape isn't known yet, is all photo.
 */
export function photoBox(size: number, shape: number | null): { w: number; h: number } {
  const w = tileW(wOf(size)), h = photoH(hOf(size));
  if (size === 1 || !shape) return { w, h };
  return w / h > shape ? { w: Math.round(h * shape), h } : { w, h: Math.round(w / shape) };
}

/** How many dots across a frame of this width gives its products (the dot after the last one counted), never fewer than its widest needs. */
export const columnsFor = (frameWidth: number, widestDots = W_MIN) => Math.max(widestDots + 1, Math.floor((frameWidth - 2 * PAD + GAP) / GRID));
/** The narrowest frame that still holds products of these sizes. */
export const widthFor = (sizes: number[]) => Math.max(MIN_W, 2 * PAD + tileW(widest(sizes)));

/**
 * Lays products of these sizes out on the dots. One that was put somewhere (`fixed`) stays there, or beside it when
 * something already stands on that spot; the others, in line order, each take the first free spot from the top and
 * then from the left. A dot of room stays around every one. Gives each one's dot across and dot down, and how many
 * dots down the lot reaches.
 */
export function pack(sizes: number[], cells: number, fixed?: (Cell | null | undefined)[]): { at: Cell[]; rows: number } {
  const taken: Uint8Array[] = [];
  const free = (c: number, r: number, w: number, h: number) => {
    if (c < 0 || r < 0 || c + w > cells) return false;
    for (let y = r; y < r + h; y++) { const t = taken[y]; if (t) for (let x = c; x < c + w; x++) if (t[x]) return false; }
    return true;
  };
  let rows = 0;
  const take = (c: number, r: number, w: number, h: number) => {
    for (let y = r; y < r + h; y++) (taken[y] ??= new Uint8Array(cells)).fill(1, c, c + w);
    rows = Math.max(rows, r + h);
    return { c, r };
  };
  const at = new Array<Cell>(sizes.length);
  // Those with a spot of their own first, so nothing that only flows can take it from them.
  sizes.forEach((n, i) => {
    const want = fixed?.[i];
    if (!want) return;
    const w = wOf(n) + 1, h = hOf(n) + 1;
    const c0 = clamp(Math.round(want.c), 0, Math.max(0, cells - w)), r0 = Math.max(0, Math.round(want.r));
    // The nearest free spot, ring by ring; far enough down there always is one.
    for (let d = 0; ; d++) {
      let found: Cell | null = null;
      for (let dr = -d; dr <= d && !found; dr++) {
        const dc = d - Math.abs(dr);
        if (free(c0 + dc, r0 + dr, w, h)) found = { c: c0 + dc, r: r0 + dr };
        else if (dc && free(c0 - dc, r0 + dr, w, h)) found = { c: c0 - dc, r: r0 + dr };
      }
      if (found) { at[i] = take(found.c, found.r, w, h); break; }
    }
  });
  /** Whether nothing more fits in this line of dots: no free stretch is as wide as the smallest product and its dot. */
  const full = (r: number) => {
    const t = taken[r];
    if (!t) return false;
    for (let x = 0, run = 0; x < cells; x++) { if (t[x]) run = 0; else if (++run > W_MIN) return false; }
    return true;
  };
  let top = 0;
  sizes.forEach((n, i) => {
    if (fixed?.[i]) return;
    const w = wOf(n) + 1, h = hOf(n) + 1;
    for (let r = top; ; r++) {
      let c = 0;
      while (c + w <= cells) {
        // The rightmost thing in the way says how far to step.
        let hit = -1;
        for (let y = r; y < r + h; y++) {
          const t = taken[y];
          if (t) for (let x = c + w - 1; x > hit && x >= c; x--) if (t[x]) { hit = x; break; }
        }
        if (hit < 0) break;
        c = hit + 1;
      }
      if (c + w > cells) continue;
      at[i] = take(c, r, w, h);
      while (full(top)) top++;
      return;
    }
  });
  return { at, rows };
}

const spotOf = (p: Placement): Cell | null => (p.c != null && p.r != null ? { c: p.c, r: p.r } : null);
/** How many dots across an area of this width gives these products: its own width, or as far as one was put. */
function cellsFor(frameWidth: number, line: Placement[], sizes: number[]): number {
  return Math.max(columnsFor(frameWidth, widest(sizes)), ...line.map((p, i) => (p.c != null && p.r != null ? Math.round(p.c) + wOf(sizes[i]) + 1 : 0)));
}

/**
 * The order of an area's products. The stored x and y of a product are only its place in line (founder, 23 Dec 2026:
 * products always sit in a grid): rows first, then left to right, and a product that has no place yet goes last, in
 * the order it arrived. `orderArea` writes x = 0, 1, 2… with y = 0; older hand-placed spots still read sensibly.
 */
export function gridOrder(placements: Placement[]): Placement[] {
  const row = (p: Placement) => (p.y == null || p.x == null ? Infinity : Math.floor((p.y - HEADER_H + TILE_H / 2) / (TILE_H + GAP)));
  // One that was put on a spot of its own reads by that spot, top to bottom and left to right, before those that flow.
  const put = (p: Placement) => p.c != null && p.r != null;
  return placements.map((p, i) => ({ p, i, r: row(p) }))
    .sort((a, b) => (Number(put(b.p)) - Number(put(a.p))) || (put(a.p) && put(b.p) ? (a.p.r! - b.p.r!) || (a.p.c! - b.p.c!) : 0)
      || (a.r - b.r) || ((a.p.x ?? 0) - (b.p.x ?? 0)) || (a.i - b.i)).map((e) => e.p);
}

/** Where each product sits in a frame and how large it is drawn: always a tidy grid, as many places across as the frame's width allows. */
export function resolvePositions(frameWidth: number, placements: Placement[], sizeOf: SizeOf = single): Map<string, Rect> {
  const line = gridOrder(placements);
  const sizes = line.map((p) => sizeOf(p.linkId));
  const { at } = pack(sizes, cellsFor(frameWidth, line, sizes), line.map(spotOf));
  return new Map(line.map((p, i) => [p.id, {
    x: PAD + at[i].c * GRID, y: HEADER_H + at[i].r * GRID, w: tileW(wOf(sizes[i])), h: tileH(hOf(sizes[i])),
  }]));
}

/**
 * The place in line a product of `size` dropped at `spot` (its corner, inside the frame) takes among the others, given
 * by their sizes in line order: before the first of them that stands after the spot as one reads, row by row and then
 * left to right. Past the last one it goes last.
 */
export function dropIndex(frameWidth: number, spot: Point, others: number[], size = 1): number {
  const { at } = pack(others, columnsFor(frameWidth, widest([size, ...others])));
  const sx = spot.x - PAD, sy = spot.y - HEADER_H;
  for (let i = 0; i < others.length; i++) {
    const x = at[i].c * GRID, y = at[i].r * GRID, w = tileW(wOf(others[i])) + GAP, h = tileH(hOf(others[i])) + GAP;
    const above = y + h / 2 <= sy, below = y > sy + h / 2;
    if (below || (!above && x + w / 2 > sx)) return i;
  }
  return others.length;
}

/**
 * The spots of an area's products once `moved` is put down at `want` (the corner of its card, inside the frame):
 * every other product keeps the spot it shows at, and the moved one takes the free spot nearest to where it was let
 * go. Products stay where they are put, on the dots (founder, 30 Dec 2026: "anywhere we want, not snap").
 */
export function spotsAfter(frameWidth: number, there: Placement[], moved: { id: string; linkId: string }, want: Point, sizeOf: SizeOf = single): Map<string, Cell> {
  // First where everything stands now, the moved one included, so that taking it out leaves the others as they are.
  const now = gridOrder(there), nowSizes = now.map((p) => sizeOf(p.linkId));
  const shown = pack(nowSizes, cellsFor(frameWidth, now, nowSizes), now.map(spotOf)).at;
  const keep = now.map((p, i) => ({ p, at: shown[i], size: nowSizes[i] })).filter((e) => e.p.id !== moved.id);
  const size = sizeOf(moved.linkId);
  const cells = Math.max(columnsFor(frameWidth, wOf(size)), ...keep.map((e) => e.at.c + wOf(e.size) + 1));
  const cell = { c: Math.round((want.x - PAD) / GRID), r: Math.round((want.y - HEADER_H) / GRID) };
  const { at } = pack([...keep.map((e) => e.size), size], cells, [...keep.map((e) => e.at), cell]);
  return new Map([...keep.map((e, i) => [e.p.id, at[i]] as const), [moved.id, at[keep.length]] as const]);
}

/** The smallest frame that still shows every product inside it. */
export function contentSize(positions: Iterable<Rect>): { w: number; h: number } {
  let w = MIN_W, h = MIN_H;
  for (const p of positions) {
    w = Math.max(w, p.x + p.w + PAD);
    h = Math.max(h, p.y + p.h + PAD);
  }
  return { w, h };
}

/** A frame grows to fit what's in it, so a product is never cut off by a frame drawn too small. */
export function displaySize(frame: Frame, positions: Iterable<Rect>): { w: number; h: number } {
  const c = contentSize(positions);
  return { w: snapUp(Math.max(frame.w, c.w)), h: snapUp(Math.max(frame.h, c.h)) };
}

/** Keeps a dropped product inside its frame's working area, below the title. */
export function clampInside(p: Point): Point {
  return { x: Math.round(Math.max(8, p.x)), y: Math.round(Math.max(HEADER_H - 8, p.y)) };
}

/** Where a frame is drawn: its stored corner, grown to fit the products placed in it. */
export function drawnRect(frame: Frame, placements: Placement[], sizeOf: SizeOf = single): Rect {
  const pos = resolvePositions(frame.w, placements.filter((p) => p.zoneId === frame.id), sizeOf);
  return { x: frame.x, y: frame.y, ...displaySize(frame, pos.values()) };
}

/** The tidy layout new projects start with: three areas across, one row under the next. */
export const gridSlot = (i: number): Point => ({ x: (i % 3) * 528, y: Math.floor(i / 3) * 396 });

/** The smallest gap between two areas: one dot of the grid (founder, 23 Dec 2026: two was too far apart). */
export const FRAME_GAP = GRID;

/** How tall a frame of this width is drawn when it holds products of these sizes, in line order. */
export function heightFor(width: number, sizes: number[]): number {
  const { rows } = pack(sizes, columnsFor(width, widest(sizes)));
  return Math.max(MIN_H, HEADER_H + rows * GRID - GAP + PAD);
}

/** A frame for an area that arrives with `n` products at once: wide enough that it reads as a block, not a ribbon. */
export function sizeFor(n: number): { w: number; h: number } {
  const cols = clamp(Math.ceil(Math.sqrt(n * 1.2)), 2, 8);
  const w = Math.max(NEW_W, 2 * PAD + cols * TILE_W + (cols - 1) * GAP);
  return { w, h: Math.max(NEW_H, heightFor(w, new Array<number>(n).fill(1))) };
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

/** Zen mode: one area as large as the screen takes it, in the middle. */
export function zenCamera(r: Rect, vw: number, vh: number, margin: number): Camera {
  const z = clamp(Math.min((vw - 2 * margin) / r.w, (vh - 2 * margin) / r.h), ZOOM_MIN, ZOOM_MAX);
  return { x: Math.round((vw - r.w * z) / 2 - r.x * z), y: Math.round((vh - r.h * z) / 2 - r.y * z), z };
}

/** A product in no area sits alone on the canvas (founder, 23 Dec 2026). These are its steps from one to the next. */
export const LOOSE_DX = 8 * GRID;
export const LOOSE_DY = 10 * GRID;
const LOOSE_ROWS = 6;

/** Whether `r` keeps the usual gap to everything in `taken`. */
const clear = (r: Rect, taken: Rect[]) => !taken.some((o) => r.x < o.x + o.w + FRAME_GAP && o.x < r.x + r.w + FRAME_GAP && r.y < o.y + o.h + FRAME_GAP && o.y < r.y + r.h + FRAME_GAP);

/**
 * The spot on the dotted grid nearest to `want` that touches nothing in `taken`. The candidates are the lines beside,
 * above and below each thing in the way: the nearest free spot always lies on one of them.
 */
export function nearestFree(want: Rect, taken: Rect[]): Point {
  const x = snap(want.x), y = snap(want.y);
  if (clear({ ...want, x, y }, taken)) return { x, y };
  const down = (v: number) => Math.floor(v / GRID) * GRID;
  const xs = new Set([x]), ys = new Set([y]);
  for (const o of taken) {
    xs.add(snapUp(o.x + o.w + FRAME_GAP)); xs.add(down(o.x - want.w - FRAME_GAP));
    ys.add(snapUp(o.y + o.h + FRAME_GAP)); ys.add(down(o.y - want.h - FRAME_GAP));
  }
  const spots = [...xs].flatMap((sx) => [...ys].map((sy) => ({ x: sx, y: sy, d: Math.hypot(sx - want.x, sy - want.y) }))).sort((a, b) => a.d - b.d);
  // Right of everything is always free, so there is always an answer.
  const s = spots.find((p) => clear({ ...want, x: p.x, y: p.y }, taken)) ?? { x, y };
  return { x: s.x, y: s.y };
}

/**
 * Where each product that is in no area sits on the canvas, and how large (founder, 30 Dec 2026: outside the areas
 * "to be able to do the same", move and resize on the grid). One that was put somewhere stays there; the larger ones
 * keep their place and the smaller ones make room. The rest gather at the top left (founder, 24 Dec 2026): left of the
 * leftmost area, three dots away, from the top of the highest area downwards, a full column starting another one
 * further left. Nothing lies on an area or on another product.
 */
export function looseSpots(loose: { linkId: string; looseX?: number | null; looseY?: number | null; size?: number | null }[], frames: Rect[], sizeOf: SizeOf = sizesOf(loose)): Map<string, Rect> {
  const out = new Map<string, Rect>();
  const taken = [...frames];
  const put = (id: string, r: Rect) => { taken.push(r); out.set(id, r); };
  const dims = (id: string) => ({ w: tileW(wOf(sizeOf(id))), h: tileH(hOf(sizeOf(id))) });
  const room = (id: string) => wOf(sizeOf(id)) * hOf(sizeOf(id));
  const placed = loose.filter((it) => it.looseX != null && it.looseY != null).sort((a, b) => room(b.linkId) - room(a.linkId));
  for (const it of placed) {
    const r = { x: it.looseX!, y: it.looseY!, ...dims(it.linkId) };
    put(it.linkId, { ...r, ...nearestFree(r, taken) });
  }
  const left = frames.length ? Math.min(...frames.map((f) => f.x)) - 3 * GRID - TILE_W : 0;
  const top = frames.length ? Math.min(...frames.map((f) => f.y)) : 0;
  let slot = 0;
  for (const it of loose) {
    if (out.has(it.linkId)) continue;
    const n = sizeOf(it.linkId);
    const at = (i: number) => ({ x: left - (Math.floor(i / LOOSE_ROWS) + Math.ceil((wOf(n) + 1) / (W_MIN + 1)) - 1) * LOOSE_DX, y: top + (i % LOOSE_ROWS) * LOOSE_DY, ...dims(it.linkId) });
    let i = slot;
    while (!clear(at(i), taken)) i++;
    // The places before a small one are all taken; a large one may leave some free for those after it.
    if (n === 1) slot = i + 1;
    put(it.linkId, at(i));
  }
  return out;
}
