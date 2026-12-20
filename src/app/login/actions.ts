"use server";
import { redirect } from "next/navigation";
import { issueOtp, verifyOtp } from "@/lib/otp";
import { startSession, endSession } from "@/lib/session";

const clean = (v: FormDataEntryValue | null) => String(v ?? "").trim().toLowerCase();

export async function requestCode(form: FormData) {
  const email = clean(form.get("email"));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) redirect("/login?error=email");
  await issueOtp(email);
  redirect(`/login/verify?email=${encodeURIComponent(email)}`);
}

export async function checkCode(form: FormData) {
  const email = clean(form.get("email"));
  const code = String(form.get("code") ?? "").replace(/\D/g, "");
  const back = `/login/verify?email=${encodeURIComponent(email)}`;
  const user = await verifyOtp(email, code);
  if (!user) redirect(`${back}&error=code`);
  const res = await startSession(user);
  if (!res.ok) redirect(`${back}&error=device`);
  redirect("/app");
}

export async function signOut() {
  await endSession();
  redirect("/login");
}
