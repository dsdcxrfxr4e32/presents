"use client";
import { px } from "@/lib/ui-scale";
import { useCallback, useEffect, useRef, useState } from "react";
import { cropped } from "@/lib/images-client";
import { photoForCrop } from "./actions";

type Frame = { x: number; y: number; w: number; h: number };
/** The picture's place on the stage: `s` stage pixels per picture pixel, its top left corner at `x`, `y`. */
type View = { s: number; x: number; y: number; f: Frame };
type Size = { w: number; h: number };

const PAD = 28, MIN = 48, MAX_ZOOM = 8;
const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const whole = (stage: Size, pic: Size): View => {
  const s = Math.min((stage.w - 2 * PAD) / pic.w, (stage.h - 2 * PAD) / pic.h);
  const w = pic.w * s, h = pic.h * s, x = (stage.w - w) / 2, y = (stage.h - h) / 2;
  return { s, x, y, f: { x, y, w, h } };
};
/** The picture always covers the frame, so a crop never has an empty edge. */
const cover = (v: View, pic: Size): View => ({ ...v, x: clamp(v.x, v.f.x + v.f.w - pic.w * v.s, v.f.x), y: clamp(v.y, v.f.y + v.f.h - pic.h * v.s, v.f.y) });

/** The picture's bytes: straight from where it is kept when that place allows it, through our server when it doesn't. */
async function load(src: string): Promise<Blob> {
  try {
    const res = await fetch(src, { referrerPolicy: "no-referrer" });
    if (res.ok) return await res.blob();
  } catch { /* the shop doesn't let a page read its photos */ }
  const got = await photoForCrop(src);
  if (!got) throw new Error("unreadable");
  return new Blob([got.bytes as BlobPart], { type: got.type });
}

/** Zoom and crop one photo (founder, 24 Dec 2026): drag the frame's edges, zoom, drag the picture under it, save. */
export function CropDialog({ src, onClose, onDone }: { src: string; onClose: () => void; onDone: (blob: Blob) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [pic, setPic] = useState<(Size & { url: string; bitmap: ImageBitmap }) | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const drag = useRef<{ part: string; px: number; py: number; from: View } | null>(null);

  useEffect(() => { const d = dialog.current; if (d && !d.open) d.showModal(); }, []);
  useEffect(() => {
    let gone = false, url = "";
    load(src).then(async (blob) => {
      const bitmap = await createImageBitmap(blob);
      if (gone) return;
      url = URL.createObjectURL(blob);
      setPic({ w: bitmap.width, h: bitmap.height, url, bitmap });
    }).catch(() => { if (!gone) setProblem("This photo can't be opened for cropping. Upload it from your computer and crop that one."); });
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [src]);

  const size = (): Size => ({ w: stage.current?.clientWidth ?? 0, h: stage.current?.clientHeight ?? 0 });
  const reset = useCallback(() => { if (pic) setView(whole(size(), pic)); }, [pic]);
  useEffect(() => {
    reset();
    window.addEventListener("resize", reset);
    return () => window.removeEventListener("resize", reset);
  }, [reset]);

  const base = pic ? whole(size(), pic).s : 1;
  const zoomTo = useCallback((to: (s: number) => number) => {
    if (!pic) return;
    setView((v) => {
      if (!v) return v;
      const least = whole(size(), pic).s;
      const s = clamp(to(v.s), Math.max(least, v.f.w / pic.w, v.f.h / pic.h), least * MAX_ZOOM);
      const cx = v.f.x + v.f.w / 2, cy = v.f.y + v.f.h / 2, k = s / v.s;
      return cover({ ...v, s, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k }, pic);
    });
  }, [pic]);

  // React listens to the wheel passively; the page behind must not scroll while she zooms.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => { e.preventDefault(); zoomTo((s) => s * Math.exp(-clamp(e.deltaY, -60, 60) * (e.ctrlKey ? 0.01 : 0.004))); };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomTo]);

  function onDown(e: React.PointerEvent) {
    if (!view || e.button !== 0) return;
    const part = (e.target as HTMLElement).dataset.cropHandle ?? "picture";
    drag.current = { part, px: px(e.clientX), py: px(e.clientY), from: view };
    stage.current?.setPointerCapture(e.pointerId);
  }
  function onMove(e: React.PointerEvent) {
    const d = drag.current;
    if (!d || !pic) return;
    const dx = px(e.clientX) - d.px, dy = px(e.clientY) - d.py, { from } = d;
    if (d.part === "picture") { setView(cover({ ...from, x: from.x + dx, y: from.y + dy }, pic)); return; }
    const st = size(), f = from.f;
    let l = f.x, t = f.y, r = f.x + f.w, b = f.y + f.h;
    if (d.part.includes("w")) l = clamp(l + dx, Math.max(from.x, 8), r - MIN);
    if (d.part.includes("e")) r = clamp(r + dx, l + MIN, Math.min(from.x + pic.w * from.s, st.w - 8));
    if (d.part.includes("n")) t = clamp(t + dy, Math.max(from.y, 8), b - MIN);
    if (d.part.includes("s")) b = clamp(b + dy, t + MIN, Math.min(from.y + pic.h * from.s, st.h - 8));
    setView({ ...from, f: { x: l, y: t, w: r - l, h: b - t } });
  }
  const onUp = () => { drag.current = null; };

  async function save() {
    if (!pic || !view) return;
    setBusy(true);
    try {
      const { s, x, y, f } = view;
      onDone(await cropped(pic.bitmap, { x: (f.x - x) / s, y: (f.y - y) / s, w: f.w / s, h: f.h / s }));
    } catch {
      setProblem("This photo couldn't be cropped. Try again, or upload it as a JPEG or PNG.");
      setBusy(false);
    }
  }

  const f = view?.f;
  const zoom = view ? view.s / base : 1;
  return (
    <dialog ref={dialog} role="dialog" aria-label="Crop photo" data-crop onClose={onClose}
      className="m-auto w-[min(860px,calc(100vw/var(--ui,1)-2rem))] rounded-[20px] bg-surface text-ink border border-hairline shadow-lift p-0 backdrop:bg-black/40">
      <div className="p-5">
        <h2 className="section-title">Crop photo</h2>
        <p className="mt-1 text-[13px] text-ink-muted">Pull the corners or sides to what you want to keep. Zoom in, then drag the picture to place it.</p>
        <div ref={stage} data-crop-stage onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
          className="relative mt-4 h-[min(540px,calc(100vh/var(--ui,1)-260px))] overflow-hidden rounded-[14px] bg-matte select-none touch-none cursor-grab active:cursor-grabbing">
          {pic && view && f ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={pic.url} alt="" draggable={false} className="absolute left-0 top-0 max-w-none origin-top-left pointer-events-none"
                style={{ width: pic.w, height: pic.h, transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})` }} />
              <div data-crop-frame className="absolute border border-white pointer-events-none"
                style={{ left: f.x, top: f.y, width: f.w, height: f.h, boxShadow: "0 0 0 1px rgba(0,0,0,.45), 0 0 0 4000px rgba(30,24,20,.5)" }} />
              {HANDLES.map((h) => {
                const cx = h.includes("w") ? f.x : h.includes("e") ? f.x + f.w : f.x + f.w / 2;
                const cy = h.includes("n") ? f.y : h.includes("s") ? f.y + f.h : f.y + f.h / 2;
                const side = h.length === 1, flat = h === "n" || h === "s";
                // A side is caught along its whole length, a corner in a square around it.
                const w = side && flat ? Math.max(f.w - 28, 12) : 28, ht = side && !flat ? Math.max(f.h - 28, 12) : 28;
                return (
                  <span key={h} data-crop-handle={h} className="absolute grid place-items-center" style={{ left: cx - w / 2, top: cy - ht / 2, width: w, height: ht, cursor: `${h}-resize` }}>
                    <span className="pointer-events-none rounded-full bg-white border border-black/40" style={side ? (flat ? { width: 26, height: 7 } : { width: 7, height: 26 }) : { width: 14, height: 14 }} />
                  </span>
                );
              })}
            </>
          ) : (
            <span className="absolute inset-0 grid place-items-center px-8 text-center text-sm text-ink-muted">{problem ?? "Opening the photo…"}</span>
          )}
        </div>
        {problem && pic && <p className="notice mt-3" role="alert">{problem}</p>}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-3 text-sm text-ink-secondary">Zoom
            <input type="range" min={0} max={1} step={0.005} value={Math.log(Math.max(1, zoom)) / Math.log(MAX_ZOOM)} disabled={!view} data-crop-zoom
              onChange={(e) => { const t = Number(e.target.value); zoomTo(() => base * MAX_ZOOM ** t); }} className="w-48 accent-[var(--ink-primary)]" />
          </label>
          <button type="button" className="btn-quiet" onClick={reset} disabled={!view}>Whole picture</button>
          <span className="flex-1" />
          <button type="button" className="btn-quiet" onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="button" className="btn-primary" onClick={save} disabled={!view || busy} data-crop-save>{busy ? "Cropping…" : "Use this crop"}</button>
        </div>
      </div>
    </dialog>
  );
}
