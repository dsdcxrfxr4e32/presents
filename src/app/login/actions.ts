"use server";
import { redirect } from "next/navigation";
import { ELSEWHERE, nextPath } from "@/lib/elsewhere";
import { issueOtp, verifyOtp } from "@/lib/otp";
import { continueHere, startSession, endSession } from "@/lib/session";

/** What the code page must keep between tries: that a studio was just started, and by which invitation. */
const kept = (form: FormData) => {
  const invite = String(form.get("invite") ?? "");
  return `${form.get("fresh") === "1" ? "&new=1" : ""}${invite ? `&invite=${encodeURIComponent(invite)}` : ""}`;
};

const clean = (v: FormDataEntryValue | null) => String(v ?? "").trim().toLowerCase();

export async function requestCode(form: FormData) {
  const email = clean(form.get("email"));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) redirect("/login?error=email");
  const sent = await issueOtp(email).then(() => true, (e) => { console.error("sign-in email failed", e); return false; });
  redirect(`/login/verify?email=${encodeURIComponent(email)}${kept(form)}${sent ? "" : "&error=send"}`);
}

export async function checkCode(form: FormData) {
  const email = clean(form.get("email"));
  const code = String(form.get("code") ?? "").replace(/\D/g, "");
  const back = `/login/verify?email=${encodeURIComponent(email)}${kept(form)}`;
  const user = await verifyOtp(email, code);
  if (!user) redirect(`${back}&error=code`);
  const { elsewhere } = await startSession(user);
  redirect(elsewhere ? ELSEWHERE : "/app");
}

/** "Log off there, continue here": one click, no new code (founder, 25 Dec 2026). */
export async function openHere(form: FormData) {
  redirect((await continueHere()) ? nextPath(form.get("next")) : "/login");
}

export async function signOut() {
  await endSession();
  redirect("/login");
}
