"use client";

import { useEffect, useRef, useState } from "react";
import { readClip, saveClip, type ClipProject, type ClipRead } from "./actions";
import { downscale } from "@/lib/images-client";
import type { CaptureDraft } from "@/lib/capture/types";

type Photo = { url: string; state: "waiting" | "here" | "missing"; file?: File; preview?: string };
type Ready = Extract<ClipRead, { ok: true }>;
type Stage =
  | { kind: "waiting" }
  | { kind: "idle" }
  | { kind: "reading"; host: string }
  | { kind: "stopped"; error: string; signedOut?: boolean; elsewhere?: boolean }
  | { kind: "review"; read: Ready; error?: string; saving?: boolean }
  | { kind: "done"; title: string; project: ClipProject | null; note: string | null };

const LAST_PROJECT = "presents:clip-project";
const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };

export function ClipWindow() {
  const [stage, setStage] = useState<Stage>({ kind: "waiting" });
  const [draft, setDraft] = useState<CaptureDraft | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [projectId, setProjectId] = useState("");
  const shop = useRef<{ origin: string; got: boolean }>({ origin: "", got: false });

  useEffect(() => {
    const opener = window.opener as Window | null;
    if (!opener) { setStage({ kind: "idle" }); return; }
    let alive = true;

    async function take(url: string, html: string) {
      setStage({ kind: "reading", host: hostOf(url) });
      let read: ClipRead;
      try { read = await readClip({ url, html }); } catch { read = { ok: false, error: "presents couldn't be reached. Check your connection and press the button again." }; }
      if (!alive) return;
      if (!read.ok) { setStage({ kind: "stopped", error: read.error, signedOut: read.signedOut, elsewhere: read.elsewhere }); return; }
      const last = window.localStorage.getItem(LAST_PROJECT) ?? "";
      setProjectId(read.projects.some((p) => p.id === last) ? last : read.projects[0]?.id ?? "");
      setDraft(read.draft);
      const wanted = read.known ? [] : read.draft.selectedImages.slice(0, 4);
      setPhotos(wanted.map((u) => ({ url: u, state: "waiting" })));
      setStage({ kind: "review", read });
      // Her browser fetches the photos: it is already a visitor of the shop, so nothing is refused.
      if (wanted.length) {
        opener!.postMessage({ t: "images", urls: wanted }, shop.current.origin);
        window.setTimeout(() => setPhotos((ps) => ps.map((p) => (p.state === "waiting" ? { ...p, state: "missing" } : p))), 12_000);
      }
    }

    const onMessage = (e: MessageEvent) => {
      if (e.source !== opener) return;
      const m = (e.data ?? {}) as { t?: string; url?: unknown; html?: unknown; blob?: unknown };
      if (m.t === "page" && !shop.current.got && typeof m.url === "string" && typeof m.html === "string") {
        // The page may only speak for itself: the address it gives must be its own.
        let own = false;
        try { own = /^https?:$/.test(new URL(m.url).protocol) && new URL(m.url).origin === e.origin; } catch { /* not an address */ }
        if (!own) return;
        shop.current = { origin: e.origin, got: true };
        void take(m.url, m.html);
      }
      if (m.t === "image" && shop.current.got && e.origin === shop.current.origin && typeof m.url === "string") {
        const url = m.url;
        const blob = m.blob instanceof Blob && /^image\//.test(m.blob.type) && m.blob.size < 40_000_000 ? m.blob : null;
        const miss = () => setPhotos((ps) => ps.map((p) => (p.url === url && p.state === "waiting" ? { ...p, state: "missing" } : p)));
        if (!blob) return miss();
        // Redrawn at a sensible size: what is stored is a plain JPEG we made, whatever the shop sent.
        downscale(blob, 1600, 1600, 0.86).then((small) => {
          const file = new File([small], "photo.jpg", { type: "image/jpeg" });
          setPhotos((ps) => ps.map((p) => (p.url === url ? { ...p, state: "here", file, preview: URL.createObjectURL(small) } : p)));
        }).catch(miss);
      }
    };
    window.addEventListener("message", onMessage);
    // The shop's page is told we are ready until it answers. The word carries nothing, so any page may hear it.
    const knock = () => { if (!shop.current.got) try { opener.postMessage({ t: "ready" }, "*"); } catch { /* the page has gone */ } };
    knock();
    const again = window.setInterval(knock, 400);
    const giveUp = window.setTimeout(() => { if (!shop.current.got) setStage({ kind: "idle" }); }, 6000);
    return () => { alive = false; window.removeEventListener("message", onMessage); window.clearInterval(again); window.clearTimeout(giveUp); };
  }, []);

  async function save(read: Ready) {
    if (!draft) return;
    setStage({ kind: "review", read, saving: true });
    const fd = new FormData();
    fd.set("projectId", projectId);
    if (read.known) fd.set("cardId", read.known.cardId);
    else {
      fd.set("draft", JSON.stringify(draft));
      const order: string[] = [];
      let n = 0;
      for (const p of photos) {
        if (p.state === "here" && p.file) { fd.append("photo", p.file); order.push(`upload:${n++}`); }
        else order.push(`url:${p.url}`);
      }
      fd.set("imageOrder", JSON.stringify(order));
    }
    let res;
    try { res = await saveClip(fd); } catch { res = { ok: false as const, error: "presents couldn't be reached. Check your connection and try again." }; }
    if (!res.ok) { setStage({ kind: "review", read, error: res.error }); return; }
    if (projectId) window.localStorage.setItem(LAST_PROJECT, projectId);
    setStage({ kind: "done", title: read.known?.title ?? draft.title, project: res.project, note: res.note });
  }

  const set = (k: "title" | "brand" | "publicPrice") => (e: React.ChangeEvent<HTMLInputElement>) => setDraft((d) => (d ? { ...d, [k]: e.target.value } : d));

  return (
    <main className="min-h-screen bg-canvas text-ink px-6 py-6" data-clip={stage.kind}>
      <p className="eyebrow">Save to presents</p>

      {stage.kind === "waiting" && <p className="mt-4 text-sm text-ink-secondary">Opening…</p>}

      {stage.kind === "idle" && (
        <div className="mt-3" data-clip-idle>
          <h1 className="page-title">Press the button on a product page</h1>
          <p className="mt-2 text-sm text-ink-secondary">This window fills in when you press Save to presents in your bookmarks bar while a shop&apos;s product page is open. You can close it.</p>
        </div>
      )}

      {stage.kind === "reading" && (
        <div className="mt-3" aria-live="polite">
          <h1 className="page-title">Reading the page</h1>
          <div className="mt-5 h-[3px] rounded-full bg-subtle overflow-hidden">
            <div className="h-full w-1/3 rounded-full bg-ink/70 animate-[capture-slide_1.4s_ease-in-out_infinite]" />
          </div>
          <p className="mt-3 text-sm text-ink-secondary">Reading {stage.host || "the page"} as you see it. This usually takes 5 to 20 seconds.</p>
        </div>
      )}

      {stage.kind === "stopped" && (
        <div className="mt-3" data-clip-stopped>
          <h1 className="page-title">{stage.elsewhere ? "Open on another computer" : stage.signedOut ? "Sign in first" : "This page wasn't saved"}</h1>
          <p className="notice mt-4" role="alert">{stage.error}</p>
          {stage.signedOut && <a className="btn-primary mt-4 inline-flex" href="/login" target="_blank" rel="noreferrer">Sign in to presents</a>}
          {stage.elsewhere && <a className="btn-primary mt-4 inline-flex" href="/login" target="_blank" rel="noreferrer">Open presents</a>}
        </div>
      )}

      {stage.kind === "review" && draft && (
        <form className="mt-3" onSubmit={(e) => { e.preventDefault(); void save(stage.read); }} data-clip-review>
          <h1 className="page-title">{stage.read.known ? "Already in your library" : "Check and add"}</h1>
          {stage.read.note && <p className="mt-2 text-sm text-ink-secondary" data-clip-note>{stage.read.note}</p>}

          {stage.read.known ? (
            <div className="mt-4 flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {stage.read.known.imageUrl && <img src={stage.read.known.imageUrl} alt="" className="h-16 w-16 rounded-[12px] object-cover bg-subtle" />}
              <p className="font-display text-[18px]" data-clip-known>{stage.read.known.title}</p>
            </div>
          ) : (
            <>
              {photos.length > 0 && (
                <div className="mt-4 flex gap-2" data-clip-photos>
                  {photos.map((p, i) => (
                    <div key={p.url} data-clip-photo={p.state} className={`${i === 0 ? "h-28 w-28" : "h-28 w-20"} rounded-[12px] bg-subtle overflow-hidden grid place-items-center text-[11px] text-ink-secondary`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {p.preview ? <img src={p.preview} alt="" className="h-full w-full object-cover" /> : p.state === "waiting" ? "…" : "Photo"}
                    </div>
                  ))}
                </div>
              )}
              <label className="field-label mt-4" htmlFor="clip-title">Name</label>
              <input id="clip-title" className="input w-full font-display text-[17px]" value={draft.title} onChange={set("title")} maxLength={200} required />
              <div className="mt-3 grid grid-cols-2 gap-3">
                <div>
                  <label className="field-label" htmlFor="clip-brand">Maker</label>
                  <input id="clip-brand" className="input w-full" value={draft.brand} onChange={set("brand")} maxLength={120} />
                </div>
                <div>
                  <label className="field-label" htmlFor="clip-price">Retail price{draft.currency ? `, ${draft.currency}` : ""}</label>
                  <input id="clip-price" className="input w-full num" value={draft.publicPrice} onChange={set("publicPrice")} inputMode="decimal" maxLength={20} />
                </div>
              </div>
              {(draft.dimensionsText || draft.materialsText) && (
                <p className="mt-3 text-[13px] text-ink-secondary" data-clip-details>
                  {[draft.dimensionsText, draft.materialsText].filter(Boolean).join(" · ")}
                </p>
              )}
            </>
          )}

          <label className="field-label mt-4" htmlFor="clip-project">Add to</label>
          <select id="clip-project" className="input w-full" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            {stage.read.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="">The library only</option>
          </select>

          {stage.error && <p className="notice mt-4" role="alert">{stage.error}</p>}
          <div className="mt-5 flex items-center gap-3">
            <button type="submit" className="btn-primary" disabled={stage.saving} data-clip-save>
              {stage.saving ? "Adding…" : projectId ? "Add to the project" : "Save to the library"}
            </button>
            <span className="text-[12px] text-ink-secondary truncate">From {hostOf(draft.sourceUrl ?? "")}</span>
          </div>
        </form>
      )}

      {stage.kind === "done" && (
        <div className="mt-3" data-clip-done>
          <h1 className="page-title">{stage.project ? "Added" : "Saved"}</h1>
          <p className="mt-2 text-sm">
            {stage.title} is {stage.project ? <>on <span className="font-medium">{stage.project.name}</span>{stage.note ? "." : <>, waiting in &ldquo;Not in an area yet&rdquo;.</>}</> : "in your library."}
          </p>
          {stage.note && <p className="mt-2 text-sm text-ink-secondary" data-clip-done-note>{stage.note}</p>}
          <div className="mt-5 flex items-center gap-3">
            <a className="btn-quiet" href={stage.project ? `/app/projects/${stage.project.id}/board` : "/app/library"} target="_blank" rel="noreferrer">
              {stage.project ? "Open the board" : "Open the library"}
            </a>
            <button type="button" className="btn-quiet" onClick={() => window.close()}>Close</button>
          </div>
          <p className="mt-4 text-[12px] text-ink-secondary">Keep browsing: the next product you save shows here.</p>
        </div>
      )}
    </main>
  );
}
