import Link from "next/link";
import { Notice } from "@/components/auth-card";
import { Halves } from "@/components/halves";
import { Submit } from "@/components/submit";
import { StartStudioForm } from "@/app/onboarding/form";
import { ROOT_DOMAIN } from "@/lib/hosts";
import { findInvite, stateOf } from "@/lib/studio-invites";
import { correctEmail } from "./actions";

export const metadata = {
  title: "Your invitation · presents.design",
  description: "Set up your studio on presents.design.",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

const ERRORS: Record<string, string> = {
  email: "That email address doesn't look right.",
  taken: "This email already belongs to a studio. Use another one.",
};

/** Where an invitation link leads (founder, 30 Dec 2026): the front page's two halves, with the studio's three questions at the right. */
export default async function InvitePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }> }) {
  const [{ token }, { error }] = await Promise.all([params, searchParams]);
  const invite = await findInvite(token);
  const state = stateOf(invite);
  const say = {
    open: ["Set up your studio", "You are invited to try presents.design. It is free for you and for everyone on your team."],
    started: ["Your studio is waiting", "It is set up, and nobody has opened it yet. Check your email below and we send you a new 6-digit code."],
    used: ["Your studio is open", "This invitation has done its work. Sign in with the email you set the studio up with."],
    gone: ["This invitation is no longer open", "Ask the person who sent it to you for a new one."],
  }[state];

  return (
    <Halves>
      <section className="w-full max-w-[400px]" data-invite={state}>
        <h2 className="font-display text-ink text-[34px] leading-tight">{say[0]}</h2>
        <p className="mt-1.5 mb-[30px] text-[15px] text-ink-secondary">{say[1]}</p>
        {state === "open" && <StartStudioForm root={ROOT_DOMAIN} invite={token} email={invite!.email ?? undefined} />}
        {state === "started" && (
          <>
            <Notice error={error ? ERRORS[error] : undefined} />
            <form action={correctEmail} className="space-y-4">
              <input type="hidden" name="invite" value={token} />
              <label className="block">
                <span className="field-label">Your work email</span>
                <input className="input" type="email" name="email" required defaultValue={invite!.starter!.email} autoComplete="email" />
              </label>
              <Submit className="btn-primary w-full" busy="Sending…">Email me a code</Submit>
            </form>
          </>
        )}
        {(state === "used" || state === "gone") && <Link href="/login" className="btn-primary w-full">Sign in</Link>}
      </section>
    </Halves>
  );
}
