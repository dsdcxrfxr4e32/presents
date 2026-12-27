import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { LOGO_PATHS } from "@/components/logo";
import { forCaps } from "@/lib/caps";

/**
 * The picture a chat or mail app shows under a pasted link (founder, 27 Dec 2026). Two kinds: presents.design's own,
 * and a client link's, which carries the studio's name and the project's title and never a product or a price.
 */
export const PREVIEW_SIZE = { width: 1200, height: 630 };

const font = (file: string) => readFile(join(process.cwd(), "src/app/fonts/og", file));
const fonts = async () => [
  { name: "Cormorant", data: await font("cormorant-500.ttf"), weight: 500 as const, style: "normal" as const },
  { name: "Didot", data: await font("gfs-didot-greek.ttf"), weight: 400 as const, style: "normal" as const },
];
const FAMILY = "Cormorant, Didot";

export async function sitePreview() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", background: "#161616", color: "#F1EAE1", fontFamily: FAMILY }}>
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="2.5 0 76.3 16" width={572} height={120}>
          {LOGO_PATHS.map((d, i) => <path key={i} d={d} fill="#F1EAE1" />)}
        </svg>
        <div style={{ marginTop: 44, fontSize: 44 }}>Interior designed for Interior Designers</div>
      </div>
    ),
    { ...PREVIEW_SIZE, fonts: await fonts() },
  );
}

export async function clientPreview({ studio, title }: { studio: string; title: string }) {
  const long = title.length > 28;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", background: "#F6F2EB", color: "#2D251F", borderTop: "10px solid #161616", fontFamily: FAMILY, padding: "0 80px", textAlign: "center" }}>
        <div style={{ fontSize: 30, letterSpacing: 12, display: "flex" }}>{forCaps(studio).toLocaleUpperCase("el")}</div>
        <div style={{ marginTop: 36, fontSize: long ? 68 : 92, lineHeight: 1.08, display: "flex", textAlign: "center" }}>{title}</div>
        <div style={{ marginTop: 34, fontSize: 30, color: "#6A5E54", display: "flex" }}>Prepared for you</div>
      </div>
    ),
    { ...PREVIEW_SIZE, fonts: await fonts(), headers: { "Cache-Control": "private, max-age=3600", "X-Robots-Tag": "noindex" } },
  );
}
