import { PREVIEW_SIZE, sitePreview } from "@/lib/preview-image";

export const alt = "presents.design: interior designed for interior designers";
export const size = PREVIEW_SIZE;
export const contentType = "image/png";

export default function Image() {
  return sitePreview();
}
