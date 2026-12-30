import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthCard, Notice } from "@/components/auth-card";
import { checkCode, requestCode } from "../actions";

export const metadata = { title: "Check your email · presents.design" };

const ERRORS: Record<string, string> = {
  code: "That code didn't work. Check it, or ask for a new one below.",
  send: "We couldn't send the code email just now. Wait a minute, then press “Send a new code” below.",
};

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ email?: string; error?: string; new?: string; invite?: string }> }) {
  const { email = "", error, new: fresh, invite } = await searchParams;
  // Without an address there is nobody to send a code to: back to the start.
  if (!email.trim()) redirect("/login");
  // Straight after starting a studio the email is certain to be ours, so the page can say so plainly.
  const started = fresh === "1";
  return (
    <AuthCard
      title={started ? "Your studio is ready" : "Check your email"}
      subtitle={started
        ? <>We sent a 6-digit code to <span className="text-ink">{email}</span>. Type it here to open your studio. It works for 10 minutes.</>
        : <>If a studio uses <span className="text-ink">{email}</span>, a 6-digit code is on its way. It works for 10 minutes.</>}
    >
      <Notice error={error ? ERRORS[error] : undefined} />
      <form action={checkCode} className="space-y-4">
        <input type="hidden" name="email" value={email} />
        {started && <input type="hidden" name="fresh" value="1" />}
        {invite && <input type="hidden" name="invite" value={invite} />}
        <label className="block">
          <span className="field-label">6-digit code</span>
          <input className="input num text-center text-xl tracking-[0.5em] h-12" name="code" inputMode="numeric"
            pattern="[0-9 ]{6,7}" maxLength={7} required autoFocus autoComplete="one-time-code" />
        </label>
        <button className="btn-primary w-full">{started ? "Open my studio" : "Sign in"}</button>
      </form>
      <div className="mt-6 flex items-center justify-center gap-4 text-sm text-ink-secondary">
        <form action={requestCode}>
          <input type="hidden" name="email" value={email} />
          {started && <input type="hidden" name="fresh" value="1" />}
          {invite && <input type="hidden" name="invite" value={invite} />}
          <button className="underline underline-offset-4" data-resend>Send a new code</button>
        </form>
        {/* A mistyped address would lock a new studio out: its invitation page lets the person correct it. */}
        <Link href={invite ? `/invite/${encodeURIComponent(invite)}` : "/login"} className="underline underline-offset-4">{invite ? "Correct my email" : "Use a different email"}</Link>
      </div>
    </AuthCard>
  );
}
