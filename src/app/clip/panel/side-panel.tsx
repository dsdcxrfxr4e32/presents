"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { addedToday, readClip, saveClip, type AddedToday, type ClipRead } from "../actions";
import { Logo, LOGO_NAVY } from "@/components/logo";
import { BUTTON_ORIGINS } from "@/lib/browser-button";
import { downscale } from "@/lib/images-client";
import type { CaptureDraft } from "@/lib/capture/types";

/**
 * The tall window beside a shop's page (his pick of three, 24 Dec 2026): the product filled in, the project and the
 * area, Add, and what was added today. It stays open from shop to shop. The browser button hands it the page and
 * the photos; it reads a page only when she presses the button or "Read this page".
 */
type Photo = { url: string; state: "waiting" | "here" | "missing"; file?: File; preview?: string };
type Ready = Extract<ClipRead, { ok: true }>;
type Stage =
  | { kind: "idle" }
  | { kind: "reading"; host: string }
  | { kind: "stopped"; error: string; signedOut?: boolean; elsewhere?: boolean }
  | { kind: "review"; read: Ready; error?: string; saving?: boolean }
  | { kind: "done"; title: string; imageUrl: string | null; projectId: string | null; where: string; note: string | null };

const LAST_PROJECT = "presents:clip-project";
const NEW_AREA = "new", NO_AREA = "none";
const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
const dayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); };
const money = (v: string, currency: string) => new Intl.NumberFormat("en-IE", { style: "currency", currency, minimumFractionDigits: Number(v) % 1 ? 2 : 0 }).format(Number(v));
const recall = (k: string) => { try { return window.localStorage.getItem(k) ?? ""; } catch { return ""; } };
const keep = (k: string, v: string) => { try { window.localStorage.setItem(k, v); } catch { /* the browser keeps nothing */ } };

export function SidePanel() {
  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const [draft, setDraft] = useState<CaptureDraft | null>(null);
  const [supplier, setSupplier] = useState("");
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [projectId, setProjectId] = useState("");
  const [area, setArea] = useState(NO_AREA);
  const [newArea, setNewArea] = useState("");
  const [moved, setMoved] = useState(false);
  const [added, setAdded] = useState<AddedToday[]>([]);
  const button = useRef("");
  const page = useRef<{ url: string; html: string } | null>(null);
  /** Counts the pages taken, so a slow answer about an earlier page never lands on a later one. */
  const turn = useRef(0);

  const say = useCallback((m: object) => window.parent.postMessage(m, button.current || "*"), []);
  const refresh = useCallback(() => { addedToday(dayStart()).then(setAdded).catch(() => { /* the list is a courtesy */ }); }, []);

  const pickProject = useCallback((id: string) => {
    setProjectId(id);
    setArea(NO_AREA); // always, never the last one used (founder, 24 Dec 2026)
    setNewArea("");
  }, []);

  const take = useCallback(async (url: string, html: string) => {
    const mine = ++turn.current;
    page.current = { url, html };
    setMoved(false);
    setStage({ kind: "reading", host: hostOf(url) });
    let read: ClipRead;
    try { read = await readClip({ url, html }); } catch { read = { ok: false, error: "presents couldn't be reached. Check your connection and press the button again." }; }
    if (mine !== turn.current) return;
    if (!read.ok) { setStage({ kind: "stopped", error: read.error, signedOut: read.signedOut, elsewhere: read.elsewhere }); return; }
    const last = recall(LAST_PROJECT);
    pickProject(read.projects.some((p) => p.id === last) ? last : read.projects[0]?.id ?? "");
    setDraft(read.draft);
    setSupplier(read.draft.supplier?.name ?? "");
    const wanted = read.known ? [] : read.draft.selectedImages.slice(0, 4);
    setPhotos(wanted.map((u) => ({ url: u, state: "waiting" })));
    setStage({ kind: "review", read });
    refresh();
    if (wanted.length) {
      say({ t: "images", urls: wanted });
      window.setTimeout(() => { if (mine === turn.current) setPhotos((ps) => ps.map((p) => (p.state === "waiting" ? { ...p, state: "missing" } : p))); }, 15_000);
    }
  }, [pickProject, refresh, say]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window.parent || !BUTTON_ORIGINS.includes(e.origin)) return;
      button.current = e.origin;
      const m = (e.data ?? {}) as { t?: string; url?: unknown; html?: unknown; blob?: unknown };
      if (m.t === "taking") { turn.current++; setMoved(false); setStage({ kind: "reading", host: "" }); }
      if (m.t === "moved") setMoved(true);
      if (m.t === "blocked") { turn.current++; setMoved(false); setStage({ kind: "stopped", error: "Go to a product's page and press the presents button next to the address bar." }); }
      if (m.t === "page" && typeof m.url === "string" && typeof m.html === "string") void take(m.url, m.html);
      if (m.t === "image" && typeof m.url === "string") {
        const url = m.url;
        const miss = () => setPhotos((ps) => ps.map((p) => (p.url === url && p.state === "waiting" ? { ...p, state: "missing" } : p)));
        if (!(m.blob instanceof Blob) || !/^image\//.test(m.blob.type)) return miss();
        // Redrawn at a sensible size: what is stored is a plain JPEG we made, whatever the shop sent.
        downscale(m.blob, 1600, 1600, 0.86).then((small) => {
          const file = new File([small], "photo.jpg", { type: "image/jpeg" });
          setPhotos((ps) => ps.map((p) => (p.url === url ? { ...p, state: "here", file, preview: URL.createObjectURL(small) } : p)));
        }).catch(miss);
      }
    };
    window.addEventListener("message", onMessage);
    window.parent.postMessage({ t: "ready" }, "*");
    refresh();
    return () => window.removeEventListener("message", onMessage);
  }, [take, refresh]);

  async function save(read: Ready) {
    if (!draft) return;
    const mine = turn.current;
    const project = read.projects.find((p) => p.id === projectId);
    setStage({ kind: "review", read, saving: true });
    const fd = new FormData();
    fd.set("projectId", projectId);
    if (project && area === NEW_AREA) fd.set("newArea", newArea);
    else if (project && area !== NO_AREA) fd.set("zoneId", area);
    if (read.known) fd.set("cardId", read.known.cardId);
    else {
      fd.set("draft", JSON.stringify(draft));
      fd.set("supplier", supplier);
      let n = 0;
      const order = photos.map((p) => {
        if (p.state !== "here" || !p.file) return `url:${p.url}`;
        fd.append("photo", p.file);
        return `upload:${n++}`;
      });
      fd.set("imageOrder", JSON.stringify(order));
    }
    let res;
    try { res = await saveClip(fd); } catch { res = { ok: false as const, error: "presents couldn't be reached. Check your connection and try again." }; }
    refresh();
    if (mine !== turn.current) return;
    if (!res.ok) { setStage({ kind: "review", read, error: res.error }); return; }
    if (project) {
      keep(LAST_PROJECT, project.id);
    }
    setStage({
      kind: "done", title: read.known?.title ?? draft.title, imageUrl: read.known?.imageUrl ?? photos[0]?.preview ?? null, projectId: res.project?.id ?? null,
      where: res.project ? [res.area, res.project.name].filter(Boolean).join(", ") : "your library", note: res.note,
    });
  }

  const set = (k: "title" | "publicPrice") => (e: React.ChangeEvent<HTMLInputElement>) => setDraft((d) => (d ? { ...d, [k]: e.target.value } : d));
  const again = () => { if (page.current) void take(page.current.url, page.current.html); };
  const review = stage.kind === "review" ? stage : null;
  const project = review?.read.projects.find((p) => p.id === projectId);

  return (
    <main className="min-h-screen bg-surface text-ink px-5 pt-4 pb-6 flex flex-col" data-panel={stage.kind}>
      <div style={{ color: LOGO_NAVY }}><Logo height={22} /></div>

      {moved && stage.kind !== "reading" && (
        <div className="mt-4 rounded-[12px] bg-subtle px-3.5 py-2.5 flex items-center justify-between gap-3" data-panel-moved>
          <span className="text-[13px] text-ink-secondary">You are on another page.</span>
          <button type="button" className="btn-quiet shrink-0" onClick={() => say({ t: "read" })} data-panel-read>Read this page</button>
        </div>
      )}

      {stage.kind === "idle" && (
        <div className="mt-6" data-panel-idle>
          <h1 className="font-display text-[26px] leading-[1.12] font-medium">Add a product from any shop</h1>
          <p className="mt-2 text-sm text-ink-secondary">Go to a product&apos;s page and press the presents button next to the address bar.</p>
        </div>
      )}

      {stage.kind === "reading" && (
        <div className="mt-6" aria-live="polite">
          <h1 className="font-display text-[26px] leading-[1.12] font-medium">Reading the page</h1>
          <div className="mt-5 h-[3px] rounded-full bg-subtle overflow-hidden">
            <div className="h-full w-1/3 rounded-full bg-ink/70 animate-[capture-slide_1.4s_ease-in-out_infinite]" />
          </div>
          <p className="mt-3 text-sm text-ink-secondary">This usually takes 5 to 20 seconds.</p>
        </div>
      )}

      {stage.kind === "stopped" && (
        <div className="mt-6" data-panel-stopped>
          <h1 className="font-display text-[26px] leading-[1.12] font-medium">{stage.elsewhere ? "Open on another computer" : stage.signedOut ? "Sign in first" : "Nothing was read here"}</h1>
          <p className="mt-2 text-sm text-ink-secondary" role="alert">{stage.elsewhere ? "This login is open on another computer. Open presents in a new tab, choose to continue here, then come back." : stage.signedOut ? "Sign in to presents in a new tab, then come back here." : stage.error}</p>
          {(stage.signedOut || stage.elsewhere) && (
            <div className="mt-4 flex flex-wrap gap-2.5">
              <a className="btn-primary" href="/login" target="_blank" rel="noreferrer">{stage.elsewhere ? "Open presents" : "Sign in"}</a>
              <button type="button" className="btn-quiet min-h-[40px]" onClick={again} data-panel-again>{stage.elsewhere ? "I continue here" : "I have signed in"}</button>
            </div>
          )}
        </div>
      )}

      {review && draft && (
        <form className="mt-4 flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void save(review.read); }} data-panel-review>
          {review.read.note && <p className="text-[13px] text-ink-secondary" data-panel-note>{review.read.note}</p>}

          {review.read.known ? (
            <div data-panel-known>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {review.read.known.imageUrl && <img src={review.read.known.imageUrl} alt="" className="w-full h-[210px] rounded-[12px] object-cover bg-subtle" />}
              <p className="mt-3 font-display text-[21px] leading-[1.15] font-semibold">{review.read.known.title}</p>
              <p className="mt-1 text-[13px] text-ink-secondary">Already in your library.</p>
            </div>
          ) : (
            <>
              {photos.length > 0 && (
                <div data-panel-photos>
                  <Picture photo={photos[0]} className="w-full h-[210px] rounded-[12px]" />
                  {photos.length > 1 && (
                    <div className="mt-2 flex items-center gap-2">
                      {photos.map((p, i) => (
                        <button key={p.url} type="button" aria-label={i === 0 ? "The main photo" : "Make this the main photo"} aria-pressed={i === 0} data-panel-photo={p.state}
                          className={`rounded-[9px] border-2 p-[2px] ${i === 0 ? "border-ink" : "border-transparent hover:border-strong"}`}
                          onClick={() => setPhotos((ps) => [p, ...ps.filter((x) => x.url !== p.url)])}>
                          <Picture photo={p} className="h-9 w-9 rounded-[6px]" />
                        </button>
                      ))}
                      <span className="ml-auto text-[12px] text-ink-muted"><span className="num">{photos.length}</span> photos</span>
                    </div>
                  )}
                </div>
              )}
              <div>
                <label className="field-label" htmlFor="panel-title">Name</label>
                <input id="panel-title" className="input font-display text-[18px]! font-semibold" value={draft.title} onChange={set("title")} maxLength={200} required />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="field-label" htmlFor="panel-supplier">Supplier</label>
                  <input id="panel-supplier" className="input" value={supplier} onChange={(e) => setSupplier(e.target.value)} maxLength={120} />
                </div>
                <div>
                  <label className="field-label" htmlFor="panel-price">Retail price{draft.currency ? `, ${draft.currency}` : ""}</label>
                  <input id="panel-price" className="input num" value={draft.publicPrice} onChange={set("publicPrice")} inputMode="decimal" maxLength={20} />
                </div>
              </div>
            </>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className={project ? "" : "col-span-2"}>
              <label className="field-label" htmlFor="panel-project">Project</label>
              <select id="panel-project" className="input" value={projectId} onChange={(e) => pickProject(e.target.value)}>
                {review.read.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                <option value="">The library only</option>
              </select>
            </div>
            {project && (
              <div>
                <label className="field-label" htmlFor="panel-area">Area</label>
                <select id="panel-area" className="input" value={area} onChange={(e) => setArea(e.target.value)}>
                  <option value={NO_AREA}>No area yet</option>
                  {project.areas?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  <option value={NEW_AREA}>New area…</option>
                </select>
              </div>
            )}
          </div>
          {project && area === NEW_AREA && (
            <div>
              <label className="field-label" htmlFor="panel-new-area">Name of the new area</label>
              <input id="panel-new-area" className="input" value={newArea} onChange={(e) => setNewArea(e.target.value)} placeholder="Living room" maxLength={80} required />
            </div>
          )}

          {review.error && <p className="notice" role="alert">{review.error}</p>}
          <button type="submit" className="btn-primary w-full mt-1" disabled={review.saving} data-panel-save>
            <span className="truncate">{review.saving ? "Adding…" : project ? `Add to ${project.name}` : "Save to the library"}</span>
          </button>
        </form>
      )}

      {stage.kind === "done" && (
        <div className="mt-5" data-panel-done aria-live="polite">
          <div className="flex items-center gap-3.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {stage.imageUrl && <img src={stage.imageUrl} alt="" className="h-[72px] w-[72px] rounded-[12px] object-cover bg-subtle shrink-0" />}
            <div className="min-w-0">
              <p className="font-display text-[21px] leading-[1.15] font-semibold">{stage.title}</p>
              <p className="mt-1.5 text-[13px]"><span className="pill pill-approved mr-1.5">✓ Added</span><span data-panel-where>{stage.where}</span></p>
            </div>
          </div>
          {stage.note && <p className="mt-3 text-[13px] text-ink-secondary" data-panel-done-note>{stage.note}</p>}
          <a className="btn-quiet mt-4 w-full" href={stage.projectId ? `/app/projects/${stage.projectId}/board` : "/app/library"} target="_blank" rel="noreferrer">
            {stage.projectId ? "Open the board" : "Open the library"}
          </a>
          <p className="mt-3 text-[13px] text-ink-secondary">For the next one, go to its page and press the presents button again.</p>
        </div>
      )}

      {added.length > 0 && stage.kind !== "reading" && (
        <section className="mt-5 pt-3.5 border-t border-hairline" data-panel-added>
          <h2 className="text-[12px] font-medium text-ink-secondary">Added today</h2>
          <ul>
            {added.map((a) => (
              <li key={a.linkId}>
                <a className="mt-2 flex items-center gap-2.5 rounded-[8px] hover:bg-hover" href={`/app/projects/${a.projectId}/board`} target="_blank" rel="noreferrer" data-panel-item>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {a.imageUrl ? <img src={a.imageUrl} alt="" className="h-9 w-9 rounded-[8px] object-cover bg-subtle shrink-0" /> : <span className="h-9 w-9 rounded-[8px] bg-subtle shrink-0" />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px]">{a.title}</span>
                    <span className="block truncate text-[11.5px] text-ink-muted">{[a.area, a.project].filter(Boolean).join(", ")}</span>
                  </span>
                  {a.price && <span className="num text-[13px] shrink-0">{money(a.price, a.currency)}</span>}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

/** A photo, or a quiet square while it is on its way or when only presents itself can ask the shop for it. */
function Picture({ photo, className }: { photo: Photo; className: string }) {
  return (
    <span className={`${className} bg-subtle overflow-hidden grid place-items-center text-[11px] text-ink-muted`} data-state={photo.state}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {photo.state === "waiting" ? "…" : <img src={photo.preview ?? photo.url} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />}
    </span>
  );
}
