import "server-only";

/**
 * Spec 6.2: light is the primary look, with a dark mode. Each person picks Light, Dark or Auto (match the computer)
 * on their own device; the choice lives in a cookie on the app's own address, so client and supplier pages on the
 * studio's address never receive it and always stay light.
 */
export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_COOKIE = "presents_theme";

/**
 * Always light (founder, 27 Dec 2026: "remove the options i want it always light"). The Light, Dark and Auto switch
 * is gone from the panel and an older choice in the cookie is ignored. The dark colours stay in `globals.css`.
 */
export async function readTheme(): Promise<Theme> {
  return "light";
}
