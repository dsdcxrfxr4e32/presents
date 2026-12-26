/**
 * The studio's pages are drawn at 82.5% of their written size on a computer: the founder first chose 75% (24 Dec 2026), then
 * found the letters tiny and showed the page 10% larger (26 Dec 2026). `.app-scale` in globals.css does it with CSS `zoom`.
 * The browser reports pointers and boxes in screen pixels, while `left`, `top` and `width` are written before the zoom,
 * so every sum that mixes the two goes through these helpers.
 */
export function uiScale(): number {
  if (typeof document === "undefined") return 1;
  const el = document.querySelector(".app-scale");
  const z = el ? parseFloat(getComputedStyle(el).getPropertyValue("--ui")) : 1;
  return z > 0 ? z : 1;
}

/** A length on the screen, such as `clientX` or `innerWidth`, as the page writes it. */
export const px = (screen: number): number => screen / uiScale();

/** An element's box as the page writes it. */
export function boxOf(el: Element): DOMRect {
  const r = el.getBoundingClientRect(), z = uiScale();
  return new DOMRect(r.x / z, r.y / z, r.width / z, r.height / z);
}
