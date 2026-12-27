import { PREVIEW_SIZE, sitePreview } from "@/lib/preview-image";

export const alt = "presents.design: one place for every product of a project";
export const size = PREVIEW_SIZE;
export const contentType = "image/png";

export default function Image() {
  return sitePreview();
}
