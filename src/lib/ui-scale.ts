/**
 * The studio's pages are drawn at three quarters of their written size on a computer (founder, 24 Dec 2026: "this is how I
 * would like it to be displayed normally", of the browser at 75%). `.app-scale` in globals.css does it with CSS `zoom`.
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
