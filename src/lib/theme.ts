import "server-only";
import { cookies } from "next/headers";

/**
 * Spec 6.2: light is the primary look, with a dark mode. Each person picks Light, Dark or Auto (match the computer)
 * on their own device; the choice lives in a cookie on the app's own address, so client and supplier pages on the
 * studio's address never receive it and always stay light.
 */
export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_COOKIE = "presents_theme";

export async function readTheme(): Promise<Theme> {
  const v = (await cookies()).get(THEME_COOKIE)?.value ?? "";
  return (THEMES as readonly string[]).includes(v) ? (v as Theme) : "light";
}
