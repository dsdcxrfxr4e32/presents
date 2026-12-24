/** Browser-side image shrinking, so photos and screenshots stay well under upload limits. */
export async function downscale(file: Blob, maxWidth: number, maxHeight: number, quality: number): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxWidth / bitmap.width, maxHeight / bitmap.height);
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't prepare images.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("This browser can't prepare images."))), "image/jpeg", quality));
}

/** One part of a picture as its own JPEG, in the picture's own pixels, never larger than 1800 on a side. */
export async function cropped(bitmap: ImageBitmap, part: { x: number; y: number; w: number; h: number }): Promise<Blob> {
  const x = Math.max(0, Math.round(part.x)), y = Math.max(0, Math.round(part.y));
  const w = Math.max(1, Math.min(bitmap.width - x, Math.round(part.w))), h = Math.max(1, Math.min(bitmap.height - y, Math.round(part.h)));
  const k = Math.min(1, 1800 / w, 1800 / h);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(h * k));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't prepare images.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, x, y, w, h, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("This browser can't prepare images."))), "image/jpeg", 0.88));
}
