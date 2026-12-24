import localFont from "next/font/local";

/** Display serif for headings, product names and client pages (Latin). SIL Open Font License. */
export const displaySerif = localFont({
  src: [
    { path: "./fonts/cormorant-garamond-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/cormorant-garamond-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/cormorant-garamond-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "./fonts/cormorant-garamond-latin-500-italic.woff2", weight: "500", style: "italic" },
  ],
  variable: "--font-display",
  display: "swap",
  // No stand-in font of the system between the two: it has Greek letters of its own and would take them all.
  adjustFontFallback: false,
});

/** Greek glyphs for the same headings: the browser falls back to this for Greek text. SIL OFL. */
export const displayGreek = localFont({
  src: [{ path: "./fonts/gfs-didot-greek-400-normal.woff2", weight: "400", style: "normal" }],
  variable: "--font-display-greek",
  display: "swap",
  adjustFontFallback: false,
});

/** The logo's lettering, for the column headings of a project's list only (founder's pick, 24 Dec 2026). Latin only. SIL OFL. */
export const logoSerif = localFont({
  src: [{ path: "./fonts/fraunces-latin-600-normal.woff2", weight: "600", style: "normal" }],
  variable: "--font-logo",
  display: "swap",
  adjustFontFallback: false,
});
