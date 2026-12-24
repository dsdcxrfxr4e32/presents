"use client";
import { boxOf, px } from "@/lib/ui-scale";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { EmptyHints, useMac } from "./projects/[id]/board/empty-hints";
import { AddSpot } from "./projects/[id]/board/add-spot";
import { carriesSomething, holdArea, holdDrop, readDrop, readPaste, type Dropped } from "./projects/[id]/board/drops";
import { startProject } from "./projects/new/actions";
import { SHEET_ACCEPT } from "@/lib/sheet-read";

/**
 * The first screen of a studio with no project yet (founder, 22 Dec 2026): no example and no form, only the two
 * things she can do. Whatever she drops or pastes starts her first project and is waiting on its board.
 */
export function FirstDrop() {
  const router = useRouter();
  const mac = useMac();
  const stage = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const sheetPicker = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [starting, setStarting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [spot, setSpot] = useState<{ x: number; y: number } | null>(null);
  const busy = useRef(false);
  const spotRef = useRef(spot);
  spotRef.current = spot;
  const openAtPress = useRef(false);

  const take = useCallback(async (d: Dropped) => {
    if (busy.current) return;
    if (!d.files.length && !d.urls.length && !d.sheet) { setNote("That wasn't a picture, a web link or a sheet. Try a photo, a screenshot, a product's page address or your Excel file."); return; }
    busy.current = true;
    setStarting(true);
    setNote(null);
    const r = await startProject().catch(() => ({ error: "Couldn't start the project. Please try again." }));
    if ("error" in r) { busy.current = false; setStarting(false); setNote(r.error); return; }
    holdDrop({ ...d, cardId: null });
    router.push(`/app/projects/${r.id}/board`);
  }, [router]);

  /** An area named on the first screen starts the project too, with that area on its canvas. */
  const startWithArea = useCallback(async (name: string) => {
    if (busy.current) return;
    busy.current = true;
    setStarting(true);
    setNote(null);
    const r = await startProject().catch(() => ({ error: "Couldn't start the project. Please try again." }));
    if ("error" in r) { busy.current = false; setStarting(false); setNote(r.error); return; }
    holdArea(name);
    router.push(`/app/projects/${r.id}/board`);
  }, [router]);
  const closeSpot = useCallback(() => setSpot(null), []);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (!e.clipboardData) return;
      e.preventDefault();
      setSpot(null);
      void take(readPaste(e.clipboardData));
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [take]);

  return (
    <div ref={stage} data-first-drop data-dragging-over={over || undefined}
      className="-m-4 md:-m-8 min-h-[calc(100dvh/var(--ui,1)-var(--bar))] relative bg-canvas grid place-items-center p-6"
      style={{ backgroundImage: "radial-gradient(circle, var(--canvas-dot) 1px, transparent 1.4px)", backgroundSize: "22px 22px" }}
      onPointerDownCapture={() => { openAtPress.current = spotRef.current != null; }}
      onClick={(e) => {
        // The click that puts the question away doesn't ask it again somewhere else.
        if (openAtPress.current) { openAtPress.current = false; return; }
        if (starting || (e.target as HTMLElement).closest("button, a, input, form, [data-hint]")) return;
        const r = boxOf(e.currentTarget);
        setSpot({ x: Math.max(12, Math.min(px(e.clientX) - r.left - 20, r.width - 352)), y: Math.max(12, Math.min(px(e.clientY) - r.top - 22, r.height - 128)) });
      }}
      onDragOver={(e) => { if (carriesSomething(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(e) => {
        if (!carriesSomething(e.dataTransfer)) return;
        e.preventDefault();
        setOver(false);
        void readDrop(e.dataTransfer).then(take);
      }}>
      <div className="flex flex-col items-center gap-6">
        <EmptyHints onPickPictures={() => picker.current?.click()} onPickSheet={() => sheetPicker.current?.click()} onTake={(d) => void take(d)} busy={starting ? "Starting your project…" : null} />
        <p className="text-[13px] text-ink-secondary text-center" aria-live="polite" data-first-note>
          {note ?? <>This starts your first project. You can name it afterwards, or <Link href="/app/projects/new" className="underline underline-offset-4 hover:text-ink">set one up by hand</Link>.</>}
        </p>
      </div>
      <input ref={picker} type="file" accept="image/*" multiple hidden data-picture-input
        onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; if (files.length) void take({ files, urls: [], cardId: null }); }} />
      <input ref={sheetPicker} type="file" accept={SHEET_ACCEPT} hidden data-sheet-input
        onChange={(e) => { const sheet = e.target.files?.[0] ?? null; e.target.value = ""; if (sheet) void take({ files: [], urls: [], cardId: null, sheet }); }} />
      {spot && !starting && <AddSpot at={spot} mac={mac} product area onTake={(d) => void take(d)} onArea={(n) => void startWithArea(n)} onClose={closeSpot} onPickPictures={() => picker.current?.click()} />}
      {over && (
        <div className="pointer-events-none absolute inset-3 z-20 rounded-[20px] border-2 border-dashed border-[var(--ink-secondary)] bg-surface/40 grid place-items-end justify-center pb-8" data-drop-hint>
          <span className="rounded-full bg-ink text-surface text-[13px] px-4 h-9 inline-flex items-center shadow-lift">Drop them here to start your first project</span>
        </div>
      )}
    </div>
  );
}
