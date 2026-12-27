import Link from "next/link";
import { AuthCard, Notice } from "@/components/auth-card";
import { redirect } from "next/navigation";
import { ELSEWHERE } from "@/lib/elsewhere";
import { getWaiting } from "@/lib/session";
import { NEW_STUDIOS } from "@/lib/features";
import { requestCode } from "./actions";

export const metadata = { title: "Sign in · presents.design" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  if (await getWaiting()) redirect(ELSEWHERE);
  return (
    <AuthCard title="Sign in" subtitle="No password: we email you a 6-digit code.">
      <Notice error={error === "email" ? "Please enter a valid email address." : undefined} />
      <form action={requestCode} className="space-y-4">
        <label className="block">
          <span className="field-label">Work email</span>
          <input className="input" type="email" name="email" required autoFocus autoComplete="email" />
        </label>
        <button className="btn-primary w-full">Email me a code</button>
      </form>
      {NEW_STUDIOS && (
        <p className="mt-6 text-sm text-ink-secondary text-center">
          New here? <Link href="/onboarding" className="text-ink underline underline-offset-4">Start your studio</Link>
        </p>
      )}
    </AuthCard>
  );
}
