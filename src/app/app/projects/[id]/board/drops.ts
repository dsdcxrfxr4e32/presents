"use client";

/** What a person dropped or pasted onto a board: pictures, web links, or a product dragged from the library panel. */
export type Dropped = { files: File[]; urls: string[]; cardId: string | null };

export const CARD_MIME = "application/x-presents-card";
const IMAGE_NAME = /\.(jpe?g|png|webp|avif|gif|bmp|heic|heif|tiff?)$/i;
export const MAX_PICTURES = 200;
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
    return { files: files.slice(0, MAX_PICTURES), urls: [...new Set(urls)].slice(0, MAX_LINKS), cardId };
  })();
}

/** What was pasted with Ctrl or Cmd + V: copied pictures, or copied web addresses. */
export function readPaste(dt: DataTransfer): Dropped {
  const files = Array.from(dt.files ?? []).filter(isImage);
  const urls = files.length ? [] : httpUrls(dt.getData("text/plain"));
  return { files: files.slice(0, MAX_PICTURES), urls: [...new Set(urls)].slice(0, MAX_LINKS), cardId: null };
}
