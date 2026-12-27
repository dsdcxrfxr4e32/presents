/**
 * Bringing in a studio's own Excel or CSV is switched off (founder, 27 Dec 2026: "Almost none of the studios have in an
 * Excel everything inside. They have countless Excel files with scattered data."; his pick: "Switch it off"). While this
 * is off no screen offers it, a dropped sheet is not read and the import's actions refuse. Everything it needs stays in
 * the code (`sheet-read.ts`, `sheet-map.ts`, `board/import-dialog.tsx`, `board/import-actions.ts`). To bring it back,
 * make this `true` and publish. This file is read in the browser too, so it holds nothing secret.
 */
export const SHEET_IMPORT: boolean = false;
