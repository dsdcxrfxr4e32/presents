"use client";
import { isSheetFile } from "@/lib/sheet-read";
import { SHEET_IMPORT } from "@/lib/sheet-switch";

/** What a person dropped or pasted onto a board: pictures, web links, or a product dragged from the library panel. */
export type Dropped = { files: File[]; urls: string[]; cardId: string | null; /** A studio's own Excel or CSV sheet, dropped as it is. */ sheet?: File | null };

export const CARD_MIME = "application/x-presents-card";
const IMAGE_NAME = /\.(jpe?g|png|webp|avif|gif|bmp|heic|heif|tiff?)$/i;
/** A project's first pile is often around 300 saved pictures (founder, 22 Dec 2026). */
export const MAX_PICTURES = 400;
export const MAX_LINKS = 10;

const isImage = (f: File) => f.type.startsWith("image/") || IMAGE_NAME.test(f.name);
const httpUrls = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^https?:\/\/\S+$/i.test(l));

/** True when the thing being dragged over the board is something it can take in. */
export function carriesSomething(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  const types = Array.from(dt.types ?? []);
  return types.includes("Files") || types.includes("text/uri-list") || types.includes(CARD_MIME);
}

type Entry = { isFile: boolean; isDirectory: boolean; file?: (ok: (f: File) => void, no: () => void) => void; createReader?: () => { readEntries: (ok: (e: Entry[]) => void, no: () => void) => void } };

/** Every picture inside a dropped folder, however deep, up to the limit. */
async function walk(entry: Entry, out: File[]): Promise<void> {
  if (out.length >= MAX_PICTURES) return;
  if (entry.isFile && entry.file) {
    const f = await new Promise<File | null>((done) => entry.file!((file) => done(file), () => done(null)));
    if (f && isImage(f)) out.push(f);
    return;
  }
  if (!entry.isDirectory || !entry.createReader) return;
  const reader = entry.createReader();
  for (;;) {
    const batch = await new Promise<Entry[]>((done) => reader.readEntries((e) => done(e), () => done([])));
    if (!batch.length) break;
    for (const e of batch) await walk(e, out);
  }
}

/**
 * Reads a drop. The folder entries have to be collected before the first await, because the browser empties
 * the drop's data as soon as the event handler returns.
 */
export function readDrop(dt: DataTransfer): Promise<Dropped> {
  const cardId = dt.getData(CARD_MIME) || null;
  const uriList = dt.getData("text/uri-list");
  const plain = dt.getData("text/plain");
  const entries: Entry[] = [];
  const loose: File[] = [];
  for (const item of Array.from(dt.items ?? [])) {
    if (item.kind !== "file") continue;
    const entry = (item as DataTransferItem & { webkitGetAsEntry?: () => Entry | null }).webkitGetAsEntry?.() ?? null;
    if (entry?.isDirectory) entries.push(entry);
    else {
      const f = item.getAsFile();
      if (f) loose.push(f);
    }
  }
  if (!dt.items?.length) loose.push(...Array.from(dt.files ?? []));
  return (async () => {
    const files = loose.filter(isImage);
    for (const e of entries) await walk(e, files);
    const urls = files.length || cardId ? [] : httpUrls(uriList ? uriList.split(/\r?\n/).filter((l) => !l.startsWith("#")).join("\n") : plain);
    return { files: files.slice(0, MAX_PICTURES), urls: [...new Set(urls)].slice(0, MAX_LINKS), cardId, sheet: !SHEET_IMPORT || files.length ? null : loose.find(isSheetFile) ?? null };
  })();
}

/** What was pasted with Ctrl or Cmd + V: copied pictures, or copied web addresses. */
export function readPaste(dt: DataTransfer): Dropped {
  const files = Array.from(dt.files ?? []).filter(isImage);
  const urls = files.length ? [] : httpUrls(dt.getData("text/plain"));
  return { files: files.slice(0, MAX_PICTURES), urls: [...new Set(urls)].slice(0, MAX_LINKS), cardId: null };
}

/** A typed or pasted line of text, read as a web link. "shop.com/chair" counts; a sentence does not. */
export function asLink(text: string): string | null {
  const t = text.trim();
  if (!t || /\s/.test(t)) return null;
  const withScheme = /^https?:\/\//i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    return /^[^.\s]+(\.[^.\s]+)+$/.test(u.hostname) ? u.toString() : null;
  } catch { return null; }
}

// What was dropped on the first screen, before its project existed. The page changes to the new project's
// board without a reload, so the pictures wait here for the board to pick them up.
let held: Dropped | null = null;
export const holdDrop = (d: Dropped) => { held = d; };
export const takeHeldDrop = (): Dropped | null => { const d = held; held = null; return d; };

// An area named on the first screen waits the same way for its project's board.
let heldArea: string | null = null;
export const holdArea = (name: string) => { heldArea = name; };
export const takeHeldArea = (): string | null => { const n = heldArea; heldArea = null; return n; };
