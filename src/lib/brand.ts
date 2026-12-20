/**
 * A studio's brand colour on its client pages (spec 6.3: primary buttons take their gradient from it).
 * The column default (#18181B) is a value no studio chose, so it means "standard look". A colour is only used
 * when white button text on it stays readable (WCAG AA contrast of 4.5:1).
 */
export const UNSET_BRAND_COLOR = "#18181B";

const HEX = /^#[0-9a-fA-F]{6}$/;

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export const contrastWithWhite = (hex: string) => 1.05 / (luminance(hex) + 0.05);
export const isHexColor = (v: unknown): v is string => typeof v === "string" && HEX.test(v);
export const readableOnWhiteText = (hex: string) => contrastWithWhite(hex) >= 4.5;

/** The colour to use on client pages, or null for the standard look. */
export function brandColor(v: string | null | undefined): string | null {
  if (!isHexColor(v) || v.toUpperCase() === UNSET_BRAND_COLOR) return null;
  return readableOnWhiteText(v) ? v : null;
}
