/**
 * Rules for project document files that the browser and the server share (spec 2.6.7 and 7.3).
 * Nothing here touches storage or the database, so the upload panel can use it too.
 */

/** The largest file a studio can attach to a project. Files go straight from the browser to storage. */
export const DOC_MAX_BYTES = 100 * 1024 * 1024;
/** From this size a file goes up in parts, so a dropped connection only repeats one part. */
export const MULTIPART_FROM = 16 * 1024 * 1024;

export const TITLE_MAX = 200;
export const NOTE_MAX = 500;

/** Files a browser can show in place. Every other file is stored and served as a plain download. */
export const INLINE_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export const isInlineType = (type: string | null | undefined) => !!type && (INLINE_TYPES as readonly string[]).includes(type);
/** What the file is stored as: its own type when a browser may show it, otherwise a plain download. */
export const storedType = (type: string) => (isInlineType(type) ? type : "application/octet-stream");

/** "floor plan" reads "Floor plan" and "presentation PDF" reads "Presentation PDF". */
export const tagLabel = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

/** A file name as storage keeps it: plain letters, digits, dots, dashes and underscores. The original name is kept separately. */
export function storageName(name: string): string {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10) : "";
  const base = (dot > 0 ? name.slice(0, dot) : name)
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9_-]+/g, "-").replace(/-{2,}/g, "-").replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 60).replace(/[-_]+$/, "") || "file";
  return ext ? `${base}.${ext}` : base;
}

/** Where a document's file is stored (spec 7.3): firms/{firm}/projects/{project}/docs/{document}/v{n}-{name}. */
export const docPath = (firmId: string, projectId: string, documentId: string, version: number, name: string) =>
  `firms/${firmId}/projects/${projectId}/docs/${documentId}/v${version}-${storageName(name)}`;

/** A title to start from: the file name without its extension, tidied. */
export function titleFromFilename(name: string): string {
  const dot = name.lastIndexOf(".");
  const base = (dot > 0 ? name.slice(0, dot) : name).replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  return (base || name).slice(0, TITLE_MAX);
}

/** 820 KB, 2.4 MB. */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  const mb = n / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** A short label for the kind of file: PDF, DWG, JPG. */
export function fileKind(filename: string, mime?: string | null): string {
  const dot = filename.lastIndexOf(".");
  const ext = dot > 0 ? filename.slice(dot + 1).replace(/[^A-Za-z0-9]/g, "").toUpperCase() : "";
  if (ext && ext.length <= 5) return ext === "JPEG" ? "JPG" : ext;
  if (mime === "application/pdf") return "PDF";
  if (mime?.startsWith("image/")) return "IMAGE";
  return "FILE";
}

/** What the person reads when a document change is refused, by the reason's code. */
export const DOCUMENT_ERRORS: Record<string, string> = {
  permission: "You don't have permission to do that. Ask your admin.",
  archived: "This project is archived, so its documents can't change.",
  missing: "That project no longer exists.",
  doc_missing: "That document no longer exists.",
  removed: "That document was removed. Put it back first.",
  path: "That upload didn't match this project. Reload the page and try again.",
  file: "The file didn't arrive. Try again.",
  empty: "That file is empty.",
  too_big: "Files can be up to 100 MB.",
  tag: "Choose a tag.",
  title: "Give the document a title.",
  title_long: "Keep the title under 200 characters.",
  note_long: "Keep the note under 500 characters.",
  tag_name: "Give the tag a name.",
  tag_long: "Keep the tag name under 40 characters.",
  tag_exists: "That tag exists already.",
  tag_missing: "That tag no longer exists.",
  tag_standard: "The standard tags stay as they are.",
  tag_in_use: "Documents still carry this tag, so it stays. Give them another tag first.",
};
export const documentError = (code: string) => DOCUMENT_ERRORS[code] ?? "That didn't work. Try again.";
