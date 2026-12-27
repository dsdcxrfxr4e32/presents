"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { createCard, readProductPage, readScreenshot } from "../actions";
import { CardForm, type CardFormValues, type Option, type ProjectOption } from "../card-form";
import type { CaptureDraft, CaptureResult } from "@/lib/capture/types";
import { downscale } from "@/lib/images-client";
import { ClipButton } from "./clip-button";

type Stage =
  | { kind: "start"; error?: string; offerScreenshot?: boolean }
  | { kind: "review"; values: CardFormValues; source: "page" | "screenshot" | null; unread?: string; error?: string };

const isPicture = (f: File) => /^image\/(png|jpe?g|webp)$/i.test(f.type);
const isLink = (v: string) => /^https?:\/\/\S+$/i.test(v.trim());

const toValues = (d: CaptureDraft): CardFormValues => ({
  ...d, tradePrice: "", formula: "trade_plus_pct", formulaValue: "", customClientPrice: "", designerComments: "",
});

/**
 * Capture (spec 4.2): paste a link and the card filler reads the page. A link always goes in: when the shop
 * turns our reader away, the card opens with the name and the link, and a screenshot of the page, pasted,
 * dragged in or uploaded, fills the rest. Or start blank. Nothing is saved until the designer has checked
 * the card and pressed Save.
 */
export function CaptureFlow(props: {
  groups: Option[];
  suppliers: Option[];
  projects: ProjectOption[];
  defaultProjectId: string | null;
  canPickAreas: boolean;
  currency: string;
}) {
  const [stage, setStage] = useState<Stage>({ kind: "start" });
  const [url, setUrl] = useState("");
  const [busy, startBusy] = useTransition();
  const [busyWith, setBusyWith] = useState<"page" | "screenshot">("page");
  const shotInput = useRef<HTMLInputElement>(null);

  const [round, setRound] = useState(0);
  const [over, setOver] = useState(false);
  const [pasteKey, setPasteKey] = useState<"⌘V" | "Ctrl+V">("Ctrl+V");
  useEffect(() => {
    if (/mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent)) setPasteKey("⌘V");
  }, []);

  function take(result: CaptureResult, source: "page" | "screenshot") {
    if (result.ok) {
      setStage({ kind: "review", values: toValues(result.draft), source: result.unread ? null : source, unread: result.unread });
      setRound((n) => n + 1);
      window.scrollTo({ top: 0 });
    } else if (source === "screenshot") {
      // A screenshot that couldn't be read leaves whatever is on the page as it is.
      setStage((st) => (st.kind === "review" ? { ...st, error: result.error } : { kind: "start", error: result.error, offerScreenshot: result.offerScreenshot }));
    } else setStage({ kind: "start", error: result.error, offerScreenshot: result.offerScreenshot });
  }

  function readLink(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setBusyWith("page");
    startBusy(async () => take(await readProductPage(url), "page"));
  }

  function readShot(file: File | null | undefined) {
    if (shotInput.current) shotInput.current.value = "";
    if (!file || busy) return;
    const fail = (error: string) => setStage((st) => (st.kind === "review" ? { ...st, error } : { kind: "start", error, offerScreenshot: true }));
    if (!isPicture(file)) return fail("That file isn't a picture. Use a PNG or JPEG screenshot.");
    const link = stage.kind === "review" ? stage.values.sourceUrl ?? "" : url.trim();
    setBusyWith("screenshot");
    startBusy(async () => {
      let blob: Blob;
      try {
        // Wide enough to keep small print readable, short enough to stay well under the upload limit.
        blob = await downscale(file, 1600, 4000, 0.85);
      } catch {
        fail("That file couldn't be read as an image. Use a PNG or JPEG screenshot.");
        return;
      }
      const fd = new FormData();
      fd.set("screenshot", new File([blob], "screenshot.jpg", { type: "image/jpeg" }));
      if (isLink(link)) fd.set("sourceUrl", link.trim());
      take(await readScreenshot(fd), "screenshot");
    });
  }

  // A screenshot can be pasted or dragged in wherever one is asked for: on the first page, and on a card whose shop refused us.
  const takesShot = stage.kind === "start" || !!stage.unread;
  const shot = useRef(readShot);
  shot.current = readShot;
  useEffect(() => {
    if (!takesShot) return;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
    const onPaste = (e: ClipboardEvent) => {
      const file = [...(e.clipboardData?.files ?? [])].find(isPicture);
      if (file) { e.preventDefault(); shot.current(file); return; }
      const field = (e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable=true]");
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!field && isLink(text)) { e.preventDefault(); setUrl(text.trim()); document.getElementById("capture-url")?.focus(); }
    };
    const onDragOver = (e: DragEvent) => { if (hasFiles(e)) { e.preventDefault(); setOver(true); } };
    const onDragLeave = (e: DragEvent) => { if (!e.relatedTarget) setOver(false); };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setOver(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      shot.current(files.find(isPicture) ?? files[0]);
    };
    window.addEventListener("paste", onPaste);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      setOver(false);
    };
  }, [takesShot]);

  const shotPicker = <input ref={shotInput} type="file" accept="image/png,image/jpeg,image/webp" hidden data-shot-input onChange={(e) => readShot(e.target.files?.[0])} />;
  const dropVeil = over && (
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/10 pointer-events-none" data-shot-drop>
      <p className="rounded-full bg-surface border border-ink px-5 py-2.5 text-sm shadow-card">Drop the screenshot to read it</p>
    </div>
  );

  function startBlank() {
    setStage({
      kind: "review", source: null,
      values: toValues({
        sourceUrl: /^https?:\/\//i.test(url.trim()) ? url.trim() : null,
        title: "", brand: "", skuCode: "", description: "", dimensionsText: "", materialsText: "", finishSpecText: "",
        publicPrice: "", currency: props.currency, selectionGroupId: "", styleTags: "",
        needsCheck: {}, imageCandidates: [], selectedImages: [], supplier: null, aiExtracted: false, aiModel: "",
      }),
    });
  }

  if (stage.kind === "review") {
    const reading = busy && busyWith === "screenshot";
    return (
      <div className="max-w-[560px] mx-auto">
        {dropVeil}
        {shotPicker}
        <div>
          <p className="eyebrow">Add a product</p>
          <h1 className="page-title mt-2">{stage.source ? "Check the card" : "New product card"}</h1>
          {stage.unread ? (
            <div className="mt-3 rounded-[16px] border border-ink bg-surface px-4 py-3.5 text-sm" data-unread>
              <p>
                {stage.unread} turns automatic readers away, so the card has the {stage.values.title ? "name and the link" : "link"} and nothing else yet.
                Take a screenshot of the product page and press {pasteKey} here, or drag it in, and the rest is read from the picture. Your link stays on the card.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button type="button" className="btn-quiet" disabled={busy} onClick={() => shotInput.current?.click()} data-unread-upload>
                  {reading ? "Reading…" : "Upload a screenshot"}
                </button>
                <span className="text-ink-secondary">Or type what you know below and save.</span>
              </div>
              {reading && (
                <div className="mt-4" aria-live="polite">
                  <div className="h-[3px] rounded-full bg-subtle overflow-hidden">
                    <div className="h-full w-1/3 rounded-full bg-ink/70 animate-[capture-slide_1.4s_ease-in-out_infinite]" />
                  </div>
                  <p className="mt-3 text-ink-secondary">Reading your screenshot. This usually takes 5 to 20 seconds.</p>
                </div>
              )}
              {!busy && stage.error && <p className="notice mt-3" role="alert">{stage.error}</p>}
              <div className="mt-4 border-t border-hairline pt-3.5">
                <p className="text-ink-secondary mb-2.5">For shops like this one there is a quicker way: keep this button in your browser and press it on the product page. presents then reads the page as you see it, photos included.</p>
                <ClipButton compact />
              </div>
            </div>
          ) : (
            <p className="mt-1 text-sm text-ink-secondary">
              {stage.source
                ? "presents has read the details for you. Look them over, choose the photos, and save."
                : "Type the details you have. You can add the rest later."}
            </p>
          )}
        </div>
        <div className="mt-7">
          <CardForm
            key={round}
            mode="create"
            action={createCard}
            initial={stage.values}
            groups={props.groups}
            suppliers={props.suppliers}
            projects={props.projects}
            defaultProjectId={props.defaultProjectId}
            canPickAreas={props.canPickAreas}
            aiSource={stage.source}
            cancelHref="/app/library"
            onStartOver={() => setStage({ kind: "start" })}
          />
        </div>
      </div>
    );
  }

  const highlightShot = !!stage.offerScreenshot;
  return (
    <div className="max-w-[760px] mx-auto">
      {dropVeil}
      <p className="eyebrow">Add a product</p>
      <h1 className="page-title mt-2">Paste a product link</h1>
      <p className="mt-1 text-sm text-ink-secondary">We read the shop&apos;s page and fill in the card: name, maker, code, size, materials, price and photos. You check it before anything is saved.</p>

      <section className="mt-6 rounded-[24px] bg-surface border border-hairline shadow-card p-6">
        <form onSubmit={readLink}>
          <label htmlFor="capture-url" className="field-label">Link to the product page</label>
          <div className="flex flex-col sm:flex-row gap-3">
            <input id="capture-url" type="url" inputMode="url" required autoFocus value={url} onChange={(e) => setUrl(e.target.value)}
              placeholder="https://shop.example/products/lounge-chair" className="input flex-1" disabled={busy} />
            <button type="submit" className="btn-primary" disabled={busy || !url.trim()}>
              {busy && busyWith === "page" ? "Reading…" : "Read the page"}
            </button>
          </div>
        </form>
        {busy && (
          <div className="mt-5" aria-live="polite">
            <div className="h-[3px] rounded-full bg-subtle overflow-hidden">
              <div className="h-full w-1/3 rounded-full bg-ink/70 animate-[capture-slide_1.4s_ease-in-out_infinite]" />
            </div>
            <p className="mt-3 text-sm text-ink-secondary">
              {busyWith === "page" ? "Reading the page and choosing the photos. This usually takes 5 to 20 seconds." : "Reading your screenshot. This usually takes 5 to 20 seconds."}
            </p>
          </div>
        )}
        {!busy && stage.error && <p className="notice mt-4" role="alert">{stage.error}</p>}
      </section>

      <div className="mt-4 grid sm:grid-cols-2 gap-4">
        <section className={`rounded-[24px] bg-surface border shadow-card p-6 ${highlightShot ? "border-ink" : "border-hairline"}`}>
          <h2 className="section-title text-[19px]">Shop won&apos;t let us in?</h2>
          <p className="mt-1.5 text-[13px] text-ink-secondary">Some shops block automatic reading. Take a screenshot of the product page, then press {pasteKey} here, drag it in, or upload it. We read the details from the picture and keep your link; add the photos yourself on the next step.</p>
          <button type="button" className={`mt-4 ${highlightShot ? "btn-primary" : "btn-quiet"}`} disabled={busy} onClick={() => shotInput.current?.click()}>
            {busy && busyWith === "screenshot" ? "Reading…" : "Upload a screenshot"}
          </button>
          {shotPicker}
        </section>
        <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-6">
          <h2 className="section-title text-[19px]">No link?</h2>
          <p className="mt-1.5 text-[13px] text-ink-secondary">Start with a blank card and type what you know, for a piece from a showroom visit or a maker&apos;s catalogue.</p>
          <button type="button" className="btn-quiet mt-4" disabled={busy} onClick={startBlank}>Start blank</button>
        </section>
      </div>

      <section className="mt-4 rounded-[24px] bg-surface border border-hairline shadow-card p-6" id="save-button">
        <h2 className="section-title text-[19px]">One click from any shop</h2>
        <p className="mt-1.5 mb-4 text-[13px] text-ink-secondary">Keep this button in your browser. On any product page, press it and presents reads the page as you see it, with its photos, sizes and price. It works on shops that turn our reader away, and on trade sites you are signed in to.</p>
        <ClipButton />
      </section>
    </div>
  );
}
