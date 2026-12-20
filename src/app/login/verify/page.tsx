import Link from "next/link";
import { AuthCard, Notice } from "@/components/auth-card";
import { checkCode } from "../actions";

const ERRORS: Record<string, string> = {
  code: "That code didn't work. Check it, or ask for a new one.",
  send: "We couldn't send the code email just now. Please try again in a few minutes with “resend” below.",
  device: "Sign-in couldn't be completed on this device. Please contact your studio administrator.",
};

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ email?: string; error?: string }> }) {
  const { email = "", error } = await searchParams;
  return (
    <AuthCard title="Check your email" subtitle={<>If <span className="text-ink">{email}</span> has an account, a code is on its way. It expires in 10 minutes.</>}>
      <Notice error={error ? ERRORS[error] : undefined} />
      <form action={checkCode} className="space-y-4">
        <input type="hidden" name="email" value={email} />
        <label className="block">
          <span className="field-label">6-digit code</span>
          <input className="input num text-center text-xl tracking-[0.5em] h-12" name="code" inputMode="numeric"
            pattern="[0-9 ]{6,7}" maxLength={7} required autoFocus autoComplete="one-time-code" />
        </label>
        <button className="btn-primary w-full">Sign in</button>
      </form>
      <p className="mt-6 text-sm text-ink-secondary text-center">
        <Link href="/login" className="underline underline-offset-4">Use a different email or resend</Link>
      </p>
    </AuthCard>
  );
}
