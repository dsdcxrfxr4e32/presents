"use client";

import { useRef, useState, useTransition } from "react";
import { createCard, readProductPage, readScreenshot } from "../actions";
import { CardForm, type CardFormValues, type Option, type ProjectOption } from "../card-form";
import type { CaptureDraft, CaptureResult } from "@/lib/capture/types";
import { downscale } from "@/lib/images-client";

type Stage =
  | { kind: "start"; error?: string; offerScreenshot?: boolean }
  | { kind: "review"; values: CardFormValues; source: "page" | "screenshot" | null };

const toValues = (d: CaptureDraft): CardFormValues => ({
  ...d, tradePrice: "", formula: "trade_plus_pct", formulaValue: "", customClientPrice: "", designerComments: "",
});

/**
 * Capture (spec 4.2): paste a link and the card filler reads the page; if the shop blocks us,
 * a screenshot of the page does the same job; or start blank. Nothing is saved until the
 * designer has checked the card and pressed Save.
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

  function take(result: CaptureResult, source: "page" | "screenshot") {
    if (result.ok) {
      setStage({ kind: "review", values: toValues(result.draft), source });
      window.scrollTo({ top: 0 });
    } else setStage({ kind: "start", error: result.error, offerScreenshot: result.offerScreenshot });
  }

  function readLink(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setBusyWith("page");
    startBusy(async () => take(await readProductPage(url), "page"));
  }

  function readShot(files: FileList | null) {
    const file = files?.[0];
    if (shotInput.current) shotInput.current.value = "";
    if (!file) return;
    setBusyWith("screenshot");
    startBusy(async () => {
      let blob: Blob;
      try {
        // Wide enough to keep small print readable, short enough to stay well under the upload limit.
        blob = await downscale(file, 1600, 4000, 0.85);
      } catch {
        setStage({ kind: "start", error: "That file couldn't be read as an image. Use a PNG or JPEG screenshot.", offerScreenshot: true });
        return;
      }
      const fd = new FormData();
      fd.set("screenshot", new File([blob], "screenshot.jpg", { type: "image/jpeg" }));
      if (/^https?:\/\//i.test(url.trim())) fd.set("sourceUrl", url.trim());
      take(await readScreenshot(fd), "screenshot");
    });
  }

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
    return (
      <div>
        <div className="max-w-[760px]">
          <p className="eyebrow">Add a product</p>
          <h1 className="page-title mt-2">{stage.source ? "Check the card" : "New product card"}</h1>
          <p className="mt-1 text-sm text-ink-secondary">
            {stage.source
              ? "The card filler has read the details for you. Look them over, choose the photos, and save."
              : "Type the details you have. You can add the rest later."}
          </p>
        </div>
        <div className="mt-7">
          <CardForm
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
    <div className="max-w-[760px]">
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
          <p className="mt-1.5 text-[13px] text-ink-secondary">Some shops block automatic reading. Take a screenshot of the product page and upload it. We read the details from the picture; add the photos yourself on the next step.</p>
          <button type="button" className={`mt-4 ${highlightShot ? "btn-primary" : "btn-quiet"}`} disabled={busy} onClick={() => shotInput.current?.click()}>
            {busy && busyWith === "screenshot" ? "Reading…" : "Upload a screenshot"}
          </button>
          <input ref={shotInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => readShot(e.target.files)} />
        </section>
        <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-6">
          <h2 className="section-title text-[19px]">No link?</h2>
          <p className="mt-1.5 text-[13px] text-ink-secondary">Start with a blank card and type what you know, for a piece from a showroom visit or a maker&apos;s catalogue.</p>
          <button type="button" className="btn-quiet mt-4" disabled={busy} onClick={startBlank}>Start blank</button>
        </section>
      </div>
    </div>
  );
}
