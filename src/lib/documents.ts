import "server-only";
import { del, head } from "@vercel/blob";
import { and, eq, sql } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import { DEFAULT_DOCUMENT_TAGS, slugify } from "@/db/defaults";
import { DOC_MAX_BYTES, NOTE_MAX, TITLE_MAX, isInlineType, titleFromFilename } from "./document-files";

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

/** A refused change to a project's documents. The code picks the message the person sees. */
export class DocumentRefused extends Error {
  constructor(readonly code: string) { super(code); }
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** firms/{firm}/projects/{project}/docs/{document}/v{n}-{name}, exactly as docPath builds it. */
const PATH_RE = new RegExp(`^firms/(${UUID})/projects/(${UUID})/docs/(${UUID})/v([1-9][0-9]{0,4})-([A-Za-z0-9][A-Za-z0-9._-]{0,99})$`);

export function parseDocPath(pathname: string) {
  const m = PATH_RE.exec(pathname);
  if (!m || m[5].includes("..")) return null;
  return { firmId: m[1], projectId: m[2], documentId: m[3], version: Number(m[4]) };
}

/**
 * True for an address of a file in this app's Blob store. The download route fetches only these,
 * so a stored address can never send the server anywhere else.
 */
export function isBlobUrl(url: string): boolean {
  if (/^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\//i.test(url)) return true;
  // Local tests only: a stand-in for the Blob service on this machine.
  const local = process.env.VERCEL !== "1" ? process.env.VERCEL_BLOB_API_URL : undefined;
  return !!local && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(local) && url.startsWith(`${local}/`);
}

/** The 16 standard tags in the spec's order, then the studio's own, A to Z. */
export function sortTags<T extends { name: string; isSystemDefault: boolean }>(tags: T[]): T[] {
  const order = new Map<string, number>(DEFAULT_DOCUMENT_TAGS.map((n, i) => [n, i]));
  const rank = (t: T) => (t.isSystemDefault ? order.get(t.name) ?? 100 : 1000);
  return [...tags].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** The project's status, if it exists. Completed projects are read-only (spec 5.4). */
export async function editableProject(tx: Tx, projectId: string) {
  const [p] = await tx.select({ status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
  if (!p) throw new DocumentRefused("missing");
  if (p.status === "completed") throw new DocumentRefused("archived");
}

/**
 * Before the browser may store a file (spec 7.3): the path belongs to this studio and to a project that
 * still takes documents, and names either a new document or one of that project's documents in use.
 */
export async function checkUploadTarget(tx: Tx, firmId: string, pathname: string) {
  const t = parseDocPath(pathname);
  if (!t || t.firmId !== firmId) throw new DocumentRefused("path");
  await editableProject(tx, t.projectId);
  const [d] = await tx.select({ projectId: schema.documents.projectId, removedAt: schema.documents.removedAt })
    .from(schema.documents).where(eq(schema.documents.id, t.documentId)).limit(1);
  if (d && d.projectId !== t.projectId) throw new DocumentRefused("path");
  if (d?.removedAt) throw new DocumentRefused("removed");
  return t;
}

export type Uploaded = { url: string; size: number; contentType: string };

/**
 * Reads what the Blob service actually stored at url: it must sit under this document's folder,
 * hold something, and fit the size limit. Runs outside any transaction because it is a network call.
 */
export async function readUpload(url: string, firmId: string, projectId: string, documentId: string): Promise<Uploaded> {
  if (typeof url !== "string" || !isBlobUrl(url)) throw new DocumentRefused("file");
  let h: Awaited<ReturnType<typeof head>>;
  try {
    h = await head(url);
  } catch {
    throw new DocumentRefused("file");
  }
  if (!h.pathname.startsWith(`firms/${firmId}/projects/${projectId}/docs/${documentId}/v`)) throw new DocumentRefused("file");
  if (h.size <= 0) throw new DocumentRefused("empty");
  if (h.size > DOC_MAX_BYTES) {
    await discardUpload(h.url, firmId);
    throw new DocumentRefused("too_big");
  }
  return { url: h.url, size: h.size, contentType: h.contentType };
}

/** Removes a stored file that will not be kept. Only ever inside this studio's folder; a failure leaves an unused file. */
export async function discardUpload(url: string, firmId: string) {
  try {
    const path = new URL(url).pathname.slice(1);
    if (isBlobUrl(url) && path.startsWith(`firms/${firmId}/projects/`) && path.includes("/docs/")) await del(url);
  } catch (e) {
    console.error("could not remove a refused upload", e instanceof Error ? e.message : e);
  }
}

const cleanFilename = (name: unknown) => {
  const s = typeof name === "string" ? name.replace(/[\u0000-\u001f\u007f]/g, "").replace(/[\\/]/g, "-").trim().slice(0, 200) : "";
  return s || "file";
};

/** The type to remember: what storage holds when a browser may show it, otherwise the type the browser named, as a label only. */
const typeLabel = (stored: string, declared: unknown) =>
  isInlineType(stored) ? stored
    : typeof declared === "string" && declared.length <= 100 && /^[a-z]+\/[a-z0-9.+_-]+$/i.test(declared) && !isInlineType(declared) ? declared.toLowerCase()
      : "application/octet-stream";

export const cleanTitle = (title: unknown) => (typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "");
export const cleanNote = (note: unknown) => (typeof note === "string" ? note.replace(/\r\n/g, "\n").trim() : "");

/** A tag of this studio (Row-Level Security hides every other studio's). */
async function studioTag(tx: Tx, tagId: unknown) {
  if (typeof tagId !== "string" || !new RegExp(`^${UUID}$`).test(tagId)) throw new DocumentRefused("tag");
  const [t] = await tx.select({ id: schema.documentTags.id }).from(schema.documentTags).where(eq(schema.documentTags.id, tagId)).limit(1);
  if (!t) throw new DocumentRefused("tag");
  return t.id;
}

type Actor = { firmId: string; userId: string };

/** A new document with its first version. Saving the same stored file twice keeps one. */
export async function createDocument(tx: Tx, a: Actor, projectId: string, documentId: string, file: Uploaded, input: {
  filename: unknown; type: unknown; title: unknown; tagId: unknown;
}) {
  await editableProject(tx, projectId);
  const [again] = await tx.select({ id: schema.documentVersions.id }).from(schema.documentVersions)
    .where(eq(schema.documentVersions.blobUrl, file.url)).limit(1);
  if (again) return;
  const filename = cleanFilename(input.filename);
  const title = cleanTitle(input.title) || titleFromFilename(filename);
  if (title.length > TITLE_MAX) throw new DocumentRefused("title_long");
  const tagId = await studioTag(tx, input.tagId);
  const [exists] = await tx.select({ id: schema.documents.id }).from(schema.documents).where(eq(schema.documents.id, documentId)).limit(1);
  if (exists) throw new DocumentRefused("path");
  await tx.insert(schema.documents).values({
    id: documentId, firmId: a.firmId, projectId, title, tagId, currentVersionNumber: 1, createdBy: a.userId,
  });
  await tx.insert(schema.documentVersions).values({
    firmId: a.firmId, documentId, versionNumber: 1, blobUrl: file.url, filename,
    mimeType: typeLabel(file.contentType, input.type), byteSize: file.size, uploadedBy: a.userId,
  });
}

/** The next version of a document in use. Earlier versions stay (OD-16). Returns its number. */
export async function addVersion(tx: Tx, a: Actor, projectId: string, documentId: string, file: Uploaded, input: {
  filename: unknown; type: unknown; note: unknown;
}): Promise<number> {
  await editableProject(tx, projectId);
  const [d] = await tx.select({ projectId: schema.documents.projectId, current: schema.documents.currentVersionNumber, removedAt: schema.documents.removedAt })
    .from(schema.documents).where(eq(schema.documents.id, documentId)).limit(1).for("update");
  if (!d || d.projectId !== projectId) throw new DocumentRefused("doc_missing");
  if (d.removedAt) throw new DocumentRefused("removed");
  const [again] = await tx.select({ n: schema.documentVersions.versionNumber }).from(schema.documentVersions)
    .where(eq(schema.documentVersions.blobUrl, file.url)).limit(1);
  if (again) return again.n;
  const note = cleanNote(input.note);
  if (note.length > NOTE_MAX) throw new DocumentRefused("note_long");
  const n = d.current + 1;
  await tx.insert(schema.documentVersions).values({
    firmId: a.firmId, documentId, versionNumber: n, blobUrl: file.url, filename: cleanFilename(input.filename),
    mimeType: typeLabel(file.contentType, input.type), byteSize: file.size, changeNote: note || null, uploadedBy: a.userId,
  });
  await tx.update(schema.documents).set({ currentVersionNumber: n }).where(eq(schema.documents.id, documentId));
  return n;
}

async function projectDocument(tx: Tx, projectId: string, documentId: string) {
  const [d] = await tx.select({ id: schema.documents.id, removedAt: schema.documents.removedAt, title: schema.documents.title, tagId: schema.documents.tagId })
    .from(schema.documents).where(and(eq(schema.documents.id, documentId), eq(schema.documents.projectId, projectId))).limit(1);
  if (!d) throw new DocumentRefused("doc_missing");
  return d;
}

/** A new title or tag. Returns false when nothing changed. */
export async function editDocument(tx: Tx, projectId: string, documentId: string, input: { title: unknown; tagId: unknown }) {
  await editableProject(tx, projectId);
  const d = await projectDocument(tx, projectId, documentId);
  const title = cleanTitle(input.title);
  if (!title) throw new DocumentRefused("title");
  if (title.length > TITLE_MAX) throw new DocumentRefused("title_long");
  const tagId = await studioTag(tx, input.tagId);
  if (title === d.title && tagId === d.tagId) return false;
  await tx.update(schema.documents).set({ title, tagId }).where(eq(schema.documents.id, documentId));
  return true;
}

/** Takes a document off the list, or puts it back. Its versions are always kept (OD-16). */
export async function setRemoved(tx: Tx, projectId: string, documentId: string, removed: boolean) {
  await editableProject(tx, projectId);
  const d = await projectDocument(tx, projectId, documentId);
  if (!!d.removedAt === removed) return false;
  await tx.update(schema.documents).set({ removedAt: removed ? new Date() : null }).where(eq(schema.documents.id, documentId));
  return true;
}

/* ---------- the studio's own tags (spec 5.3: admins; OD-19: this studio only) ---------- */

export const TAG_MAX = 40;

const cleanTagName = (name: unknown) => {
  const s = typeof name === "string" ? name.replace(/\s+/g, " ").trim() : "";
  if (!s || !slugify(s)) throw new DocumentRefused("tag_name");
  if (s.length > TAG_MAX) throw new DocumentRefused("tag_long");
  return s;
};

async function slugFree(tx: Tx, slug: string, except?: string) {
  const [t] = await tx.select({ id: schema.documentTags.id }).from(schema.documentTags).where(eq(schema.documentTags.slug, slug)).limit(1);
  if (t && t.id !== except) throw new DocumentRefused("tag_exists");
}

export async function addTag(tx: Tx, firmId: string, name: unknown) {
  const n = cleanTagName(name);
  await slugFree(tx, slugify(n));
  await tx.insert(schema.documentTags).values({ firmId, name: n, slug: slugify(n), isSystemDefault: false });
}

async function customTag(tx: Tx, tagId: string) {
  const [t] = await tx.select({ id: schema.documentTags.id, name: schema.documentTags.name, system: schema.documentTags.isSystemDefault })
    .from(schema.documentTags).where(eq(schema.documentTags.id, tagId)).limit(1);
  if (!t) throw new DocumentRefused("tag_missing");
  if (t.system) throw new DocumentRefused("tag_standard");
  return t;
}

export async function renameTag(tx: Tx, tagId: string, name: unknown) {
  const t = await customTag(tx, tagId);
  const n = cleanTagName(name);
  if (n === t.name) return false;
  await slugFree(tx, slugify(n), tagId);
  await tx.update(schema.documentTags).set({ name: n, slug: slugify(n) }).where(eq(schema.documentTags.id, tagId));
  return true;
}

/** Only a tag no document uses can go, removed documents included, so no history loses its tag. */
export async function removeTag(tx: Tx, tagId: string) {
  await customTag(tx, tagId);
  const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.documents).where(eq(schema.documents.tagId, tagId));
  if (n > 0) throw new DocumentRefused("tag_in_use");
  await tx.delete(schema.documentTags).where(eq(schema.documentTags.id, tagId));
}
