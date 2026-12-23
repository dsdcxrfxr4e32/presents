import localFont from "next/font/local";

/**
 * Display serif for headings, project, area and product names and client pages (Latin): Fraunces, the font of the
 * logo's lettering (founder, 24 Dec 2026). Variable in weight and optical size. SIL Open Font License.
 */
export const displaySerif = localFont({
  src: [
    { path: "./fonts/fraunces-latin-opsz-normal.woff2", weight: "100 900", style: "normal" },
    { path: "./fonts/fraunces-latin-opsz-italic.woff2", weight: "100 900", style: "italic" },
  ],
  variable: "--font-display",
  display: "swap",
});

/** Greek glyphs for the same headings (Fraunces has none): the browser falls back to this for Greek text. SIL OFL. */
export const displayGreek = localFont({
  src: [{ path: "./fonts/gfs-didot-greek-400-normal.woff2", weight: "400", style: "normal" }],
  variable: "--font-display-greek",
  display: "swap",
});
