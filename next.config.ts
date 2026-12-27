import type { NextConfig } from "next";
import { BUTTON_ORIGINS } from "./src/lib/browser-button";

const nextConfig: NextConfig = {
  experimental: { serverActions: { bodySizeLimit: "4.5mb" } },
  // ExcelJS (BOQ export) loads its own zip libraries at run time; bundling it breaks their imports.
  serverExternalPackages: ["exceljs"],
  // The link preview picture of a client link reads its two font files at run time (src/lib/preview-image.tsx).
  outputFileTracingIncludes: { "/sites/[firm]/p/[token]/preview": ["./src/app/fonts/og/*.ttf"] },
  images: { remotePatterns: [{ protocol: "https", hostname: "*.public.blob.vercel-storage.com" }] },
  // The browser button's window: no website may show this page inside its own.
  headers: async () => [{ source: "/clip/panel", headers: [{ key: "Content-Security-Policy", value: `frame-ancestors ${BUTTON_ORIGINS.join(" ")}` }] }],
};

export default nextConfig;
