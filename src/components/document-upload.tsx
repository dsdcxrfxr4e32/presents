"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { upload } from "@vercel/blob/client";
import { uuidv7 } from "uuidv7";
import {
  DOC_MAX_BYTES, MULTIPART_FROM, NOTE_MAX, TITLE_MAX, docPath, formatBytes, storedType, titleFromFilename,
} from "@/lib/document-files";

type UploadResult = { ok: true; version: number } | { ok: false; error: string };
type Tag = { id: string; label: string };
type Status = "waiting" | "uploading" | "saving" | "done" | "failed";
type Item = { key: string; file: File; title: string; tagId: string; status: Status; progress: number; error?: string };

const MAX_FILES = 30;
const UPLOAD_ROUTE = "/api/documents/upload";

/** Adds query parameters to a link of this app, keeping those it has. */
function withParams(href: string, params: Record<string, string>, hash?: string) {
  const [path, query = ""] = href.split("#")[0].split("?");
  const q = new URLSearchParams(query);
  for (const [k, v] of Object.entries(params)) q.set(k, v);
  return `${path}?${q}${hash ? `#${hash}` : ""}`;
}

/** Why a file didn't go up, in words the person can act on. */
function failure(e: unknown) {
  const m = e instanceof Error ? e.message : "";
  if (/client token/i.test(m)) return "The upload couldn't start. Reload the page and try again.";
  if (/content type|not allowed/i.test(m)) return "This kind of file can't be stored. Save it as a PDF and try again.";
  if (/too large|maximum/i.test(m)) return "Files can be up to 100 MB.";
  return "The upload stopped. Check your connection and try again.";
}

function check(file: File): string | undefined {
  if (file.size === 0) return "That file is empty.";
  if (file.size > DOC_MAX_BYTES) return "Files can be up to 100 MB.";
}

/** Asks before leaving the page while files are still going up. */
function useLeaveWarning(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);
}

function Progress({ value, label }: { value: number; label: string }) {
  return (
    <div className="mt-2 h-1.5 rounded-full bg-hover overflow-hidden" role="progressbar" aria-label={label}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)}>
      <div className="h-full bg-ink transition-[width] duration-200" style={{ width: `${Math.max(2, value)}%` }} />
    </div>
  );
}

/**
 * Adds files to a project as new documents (spec 2.6.7). Each file goes straight from the browser to
 * storage, then the server reads it back and puts it on the list with its title and tag.
 */
export function DocumentUpload({ projectId, firmId, tags, defaultTagId, listHref, add }: {
  projectId: string; firmId: string; tags: Tag[]; defaultTagId?: string; listHref: string;
  add: (input: { documentId: string; url: string; filename: string; type: string; title: string; tagId: string }) => Promise<UploadResult>;
}) {
  const router = useRouter();
  const picker = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [allTag, setAllTag] = useState(defaultTagId ?? "");
  useLeaveWarning(busy);

  const update = (key: string, change: Partial<Item>) => setItems((cur) => cur.map((i) => (i.key === key ? { ...i, ...change } : i)));

  function take(files: FileList | File[] | null) {
    if (!files || busy) return;
    const seen = new Set(items.map((i) => `${i.file.name}:${i.file.size}:${i.file.lastModified}`));
    const fresh = Array.from(files).filter((f) => !seen.has(`${f.name}:${f.size}:${f.lastModified}`)).map((file): Item => ({
      key: uuidv7(), file, title: titleFromFilename(file.name), tagId: allTag, status: "waiting", progress: 0, error: check(file),
    }));
    const next = [...items, ...fresh];
    setNotice(next.length > MAX_FILES ? `Add up to ${MAX_FILES} files at a time. The first ${MAX_FILES} are listed.` : undefined);
    setItems(next.slice(0, MAX_FILES));
  }

  function tagAll(tagId: string) {
    setAllTag(tagId);
    setItems((cur) => cur.map((i) => (i.status === "done" ? i : { ...i, tagId, error: i.error === "Choose a tag." ? undefined : i.error })));
  }

  async function start() {
    const ready = items.map((i): Item => {
      if (i.status === "done") return i;
      const error = !i.tagId ? "Choose a tag." : !i.title.trim() ? "Give the document a title." : i.title.trim().length > TITLE_MAX ? "Keep the title under 200 characters." : check(i.file);
      return { ...i, error, status: error ? "failed" : "waiting", progress: 0 };
    });
    setItems(ready);
    if (ready.some((i) => i.status === "failed")) {
      setNotice("Some files need a change before they can go up.");
      return;
    }
    setBusy(true);
    setNotice(undefined);
    let added = 0, failed = 0;
    for (const item of ready) {
      if (item.status === "done") continue;
      update(item.key, { status: "uploading", progress: 0, error: undefined });
      try {
        const documentId = uuidv7();
        const blob = await upload(docPath(firmId, projectId, documentId, 1, item.file.name), item.file, {
          access: "public",
          handleUploadUrl: UPLOAD_ROUTE,
          contentType: storedType(item.file.type),
          multipart: item.file.size > MULTIPART_FROM,
          onUploadProgress: ({ percentage }) => update(item.key, { progress: percentage }),
        });
        update(item.key, { status: "saving", progress: 100 });
        const r = await add({ documentId, url: blob.url, filename: item.file.name, type: item.file.type, title: item.title.trim(), tagId: item.tagId });
        if (r.ok) {
          added++;
          update(item.key, { status: "done" });
        } else {
          failed++;
          update(item.key, { status: "failed", error: r.error });
        }
      } catch (e) {
        failed++;
        update(item.key, { status: "failed", error: failure(e) });
      }
    }
    setBusy(false);
    if (failed === 0) {
      setItems([]);
      router.replace(withParams(listHref, { ok: "added", n: String(added) }), { scroll: false });
    } else {
      setItems((cur) => cur.filter((i) => i.status !== "done"));
      setNotice(added ? `${added} added. The files still listed didn't go up.` : "The files didn't go up. Check each one and try again.");
      if (added) router.refresh();
    }
  }

  const waiting = items.filter((i) => i.status !== "done").length;

  return (
    <section data-upload
      className={`rounded-[24px] bg-surface border shadow-card p-5 transition-colors ${dragging ? "border-ink" : "border-hairline"}`}
      onDragOver={(e) => { if (busy || !e.dataTransfer.types.includes("Files")) return; e.preventDefault(); setDragging(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={(e) => { if (busy) return; e.preventDefault(); setDragging(false); take(e.dataTransfer.files); }}>
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex-1 min-w-[260px]">
          <h2 className="text-[15px] font-medium">Add documents</h2>
          <p className="text-xs text-ink-muted mt-1">
            Drop files here or choose them, up to 100 MB each. Contracts, drawings, permits, invoices and site photos all belong here.
          </p>
        </div>
        <button type="button" className="btn-quiet" onClick={() => picker.current?.click()} disabled={busy} data-upload-choose>Choose files</button>
        <input ref={picker} type="file" multiple className="sr-only" tabIndex={-1} aria-hidden="true" data-upload-input
          onChange={(e) => { take(e.currentTarget.files); e.currentTarget.value = ""; }} />
      </div>

      {items.length > 0 && (
        <div className="mt-5 pt-5 border-t border-hairline space-y-4">
          <label className="flex flex-wrap items-center gap-3">
            <span className="text-sm text-ink-secondary">Tag for every file</span>
            <span className="w-[220px]">
              <select className="input" value={allTag} onChange={(e) => tagAll(e.target.value)} disabled={busy} data-upload-tag-all>
                <option value="">Choose a tag</option>
                {tags.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </span>
          </label>

          <ul className="space-y-3" data-upload-list>
            {items.map((i) => (
              <li key={i.key} className="grid grid-cols-[minmax(0,1fr)_200px_auto] gap-3 items-start" data-upload-item={i.file.name} data-status={i.status}>
                <div className="min-w-0">
                  <input className="input" value={i.title} maxLength={TITLE_MAX} disabled={busy || i.status === "done"}
                    aria-label={`Title for ${i.file.name}`} onChange={(e) => update(i.key, { title: e.target.value })} />
                  <p className="text-xs text-ink-muted mt-1 truncate">
                    {i.file.name} · <span className="num">{formatBytes(i.file.size)}</span>
                    {i.status === "uploading" && <> · Uploading</>}
                    {i.status === "saving" && <> · Saving</>}
                    {i.status === "done" && <> · Added</>}
                  </p>
                  {(i.status === "uploading" || i.status === "saving") && <Progress value={i.progress} label={`Uploading ${i.file.name}`} />}
                  {i.error && <p className="text-xs text-[var(--pill-red-ink)] mt-1" role="alert" data-upload-error>{i.error}</p>}
                </div>
                <select className="input" value={i.tagId} disabled={busy || i.status === "done"} aria-label={`Tag for ${i.file.name}`}
                  onChange={(e) => update(i.key, { tagId: e.target.value, error: i.error === "Choose a tag." ? undefined : i.error })}>
                  <option value="">Choose a tag</option>
                  {tags.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>
                <button type="button" className="btn-quiet" disabled={busy} aria-label={`Leave out ${i.file.name}`}
                  onClick={() => setItems((cur) => cur.filter((x) => x.key !== i.key))}>Leave out</button>
              </li>
            ))}
          </ul>

          {notice && <p className="notice" role="alert" data-upload-notice>{notice}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn-quiet" disabled={busy} onClick={() => { setItems([]); setNotice(undefined); }}>Cancel</button>
            <button type="button" className="btn-primary" disabled={busy || waiting === 0} onClick={start} data-upload-start aria-busy={busy || undefined}>
              {busy ? "Uploading…" : `Upload ${waiting} ${waiting === 1 ? "document" : "documents"}`}
            </button>
          </div>
        </div>
      )}
      {items.length === 0 && notice && <p className="notice mt-4" role="alert">{notice}</p>}
    </section>
  );
}

/** Uploads the next version of one document, with a note on what changed. Earlier versions stay. */
export function NewVersionUpload({ projectId, firmId, documentId, nextVersion, listHref, add }: {
  projectId: string; firmId: string; documentId: string; nextVersion: number; listHref: string;
  add: (input: { url: string; filename: string; type: string; note: string }) => Promise<UploadResult>;
}) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string>();
  useLeaveWarning(busy);

  async function start() {
    if (!file) return setError("Choose the new file.");
    const bad = check(file) ?? (note.trim().length > NOTE_MAX ? "Keep the note under 500 characters." : undefined);
    if (bad) return setError(bad);
    setBusy(true);
    setError(undefined);
    setProgress(0);
    try {
      const blob = await upload(docPath(firmId, projectId, documentId, nextVersion, file.name), file, {
        access: "public",
        handleUploadUrl: UPLOAD_ROUTE,
        contentType: storedType(file.type),
        multipart: file.size > MULTIPART_FROM,
        onUploadProgress: ({ percentage }) => setProgress(percentage),
      });
      const r = await add({ url: blob.url, filename: file.name, type: file.type, note: note.trim() });
      if (!r.ok) {
        setError(r.error);
        setBusy(false);
        return;
      }
      router.replace(withParams(listHref, { ok: "version", v: String(r.version) }, `doc-${documentId}`), { scroll: false });
    } catch (e) {
      setError(failure(e));
      setBusy(false);
    }
  }

  return (
    <div className="rounded-[16px] border border-hairline bg-subtle p-4 space-y-3" data-version-form>
      <p className="text-sm font-medium">Upload version <span className="num">{nextVersion}</span></p>
      <label className="block">
        <span className="field-label">New file</span>
        <input type="file" disabled={busy} data-version-file onChange={(e) => { setFile(e.currentTarget.files?.[0] ?? null); setError(undefined); }}
          className="block w-full text-sm text-ink-secondary file:mr-3 file:rounded-full file:border file:border-[var(--border-strong)] file:bg-transparent file:px-4 file:py-2 file:text-[13px] file:text-ink" />
      </label>
      <label className="block">
        <span className="field-label">What changed (optional)</span>
        <textarea className="input min-h-[72px]" maxLength={NOTE_MAX} value={note} disabled={busy} data-version-note
          placeholder="For example: revised after the site visit" onChange={(e) => setNote(e.target.value)} />
      </label>
      {busy && <Progress value={progress} label="Uploading the new version" />}
      {error && <p className="notice" role="alert" data-version-error>{error}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn-primary" disabled={busy} onClick={start} data-version-start aria-busy={busy || undefined}>
          {busy ? "Uploading…" : `Upload version ${nextVersion}`}
        </button>
        {!busy && <Link href={listHref} scroll={false} className="btn-quiet">Cancel</Link>}
      </div>
    </div>
  );
}
