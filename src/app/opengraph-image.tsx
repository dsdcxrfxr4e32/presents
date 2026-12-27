import { PREVIEW_SIZE, sitePreview } from "@/lib/preview-image";

export const alt = "presents.design: Interior designed for Interior Designers";
export const size = PREVIEW_SIZE;
export const contentType = "image/png";

export default function Image() {
  return sitePreview();
}
