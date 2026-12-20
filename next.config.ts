import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: { serverActions: { bodySizeLimit: "4.5mb" } },
  // ExcelJS (BOQ export) loads its own zip libraries at run time; bundling it breaks their imports.
  serverExternalPackages: ["exceljs"],
  images: { remotePatterns: [{ protocol: "https", hostname: "*.public.blob.vercel-storage.com" }] },
};

export default nextConfig;
