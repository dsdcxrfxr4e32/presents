"use server";
import { cookies } from "next/headers";
import { requireSession } from "@/lib/session";
import { THEMES, THEME_COOKIE } from "@/lib/theme";

/** Saves this device's choice of Light, Dark or Auto; the page redraws with it. */
export async function setTheme(form: FormData) {
  await requireSession();
  const v = String(form.get("theme") ?? "");
  if (!(THEMES as readonly string[]).includes(v)) return;
  (await cookies()).set(THEME_COOKIE, v, {
    path: "/", maxAge: 365 * 24 * 3600, sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production",
  });
}
