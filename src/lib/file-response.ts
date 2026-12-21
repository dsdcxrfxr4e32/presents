/** Headers for a private file the app hands to a signed-in person: never cached, never sniffed, no referrer. */
export const PRIVATE_FILE_HEADERS = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" } as const;

/** RFC 6266: a plain-ASCII name for old browsers and the exact name, Greek included, for the rest. */
export function disposition(kind: "inline" | "attachment", filename: string) {
  const ascii = filename.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_") || "file";
  const exact = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${exact}`;
}
