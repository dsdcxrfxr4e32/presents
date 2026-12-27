import { redirect } from "next/navigation";
import { getSession, getWaiting } from "@/lib/session";
import { ELSEWHERE } from "@/lib/elsewhere";
import { NEW_STUDIOS } from "@/lib/features";
import { ROOT_DOMAIN } from "@/lib/hosts";
import { requestCode } from "./login/actions";
import { Logo, LOGO_INK } from "@/components/logo";
import { StartStudioForm } from "./onboarding/form";

/** Where "Ask for a demonstration" writes to. The button shows only once DEMO_EMAIL is set (founder, 27 Dec 2026: no button until there is an address). */
const DEMO_EMAIL = process.env.DEMO_EMAIL;

export const metadata = { title: "presents.design" };

/**
 * The front door (founder, 23 Dec 2026): whoever types presents.design sees one screen with two choices,
 * sign in or start a studio, and both happen right here. While NEW_STUDIOS is off, only signing in is offered,
 * with a way for a newcomer to ask for a demonstration and a glimpse of what a client opens (founder, 26 Dec 2026).
 */
export default async function Home() {
  if (await getSession()) redirect("/app");
  if (await getWaiting()) redirect(ELSEWHERE);
  if (!NEW_STUDIOS) return <TwoHalves />;
  return (
    <main className={NEW_STUDIOS ? "min-h-screen px-6 py-12 grid place-items-center" : "min-h-screen px-6 pt-10 sm:pt-[72px] pb-16 touch-lg"} data-front>
      <div className="w-full max-w-[920px] mx-auto">
        <div className="flex justify-center" style={{ color: LOGO_INK }}><Logo height={40} /></div>
        <h1 className="page-title mt-6 text-center">Interior designed for Interior Designers</h1>
        <p className="mt-3 font-display text-[21px] leading-snug text-ink-secondary text-center max-w-[560px] mx-auto">
          From inspiration to presentation, from suppliers to clients, and everything that gets lost in between.
        </p>

        <div className={NEW_STUDIOS ? "mt-10 grid gap-5 md:grid-cols-2 items-start" : "mt-10 mx-auto max-w-[440px]"}>
          <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-8" data-front-signin>
            <h2 className="section-title">Sign in</h2>
            <p className="mt-1.5 text-sm text-ink-secondary">{NEW_STUDIOS ? "Your studio is already here." : "For studios that already have an account."}</p>
            <form action={requestCode} className="mt-6 space-y-4">
              <label className="block">
                <span className="field-label">Your work email</span>
                <input className="input" type="email" name="email" required autoComplete="email" />
              </label>
              <button className="btn-primary w-full">Email me a code</button>
              <p className="text-xs text-ink-secondary">No password: we email you a 6-digit code.</p>
            </form>
          </section>

          {NEW_STUDIOS && <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-8" data-front-start>
            <h2 className="section-title">Start your studio</h2>
            <p className="mt-1.5 text-sm text-ink-secondary">New here. Three answers and you are in.</p>
            <div className="mt-6"><StartStudioForm root={ROOT_DOMAIN} /></div>
          </section>}
        </div>
      </div>
    </main>
  );
}

/**
 * The front page while new studios are closed (founder, 27 Dec 2026, his pick of three: "Two halves"):
 * the motto large on the left, sign-in on the right. On a phone the halves stack, motto first.
 */
function TwoHalves() {
  return (
    <main className="min-h-screen grid lg:grid-cols-[1.15fr_1fr] touch-lg" data-front>
      <div className="flex flex-col justify-between gap-12 px-6 py-10 sm:px-12 lg:px-[72px] lg:py-14 bg-[light-dark(#EFE9DF,#231D18)]">
        <div style={{ color: LOGO_INK }}><Logo height={34} /></div>
        <div>
          <h1 className="font-display text-ink text-[44px] sm:text-[60px] xl:text-[76px] leading-[1.02] max-w-[620px]">Interior designed for Interior Designers</h1>
          <p className="mt-5 lg:mt-[26px] font-display text-[21px] sm:text-[27px] leading-[1.3] text-ink-secondary max-w-[540px]">
            From inspiration to presentation, from suppliers to clients, and everything that gets lost in between.
          </p>
        </div>
        <div className="hidden lg:block"><Invitation /></div>
      </div>
      <div className="grid place-items-center px-6 py-12 sm:px-12 lg:p-14">
        <section className="w-full max-w-[400px]" data-front-signin>
          <h2 className="font-display text-ink text-[34px] leading-tight">Sign in</h2>
          <p className="mt-1.5 text-[15px] text-ink-secondary">No password: we email you a 6-digit code.</p>
          <form action={requestCode} className="mt-[30px]">
            <label className="block">
              <span className="field-label">Your work email</span>
              <input className="input h-[52px] text-base" type="email" name="email" required autoComplete="email" />
            </label>
            <button className="btn-primary w-full min-h-[52px] mt-3.5 text-base">Email me a code</button>
          </form>
          <div className="mt-10 lg:hidden"><Invitation /></div>
        </section>
      </div>
    </main>
  );
}

function Invitation() {
  return (
    <div data-front-demo>
      <p className="text-sm leading-normal text-ink-secondary">We are currently working on an invitation-only basis. Thank you for your patience.</p>
      {DEMO_EMAIL && (
        <a
          href={`mailto:${DEMO_EMAIL}?subject=${encodeURIComponent("A demonstration of presents.design")}`}
          className="mt-3 inline-flex items-center justify-center min-h-[44px] px-5 rounded-[10px] border text-[15px] font-medium hover:bg-subtle focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ borderColor: LOGO_INK, color: LOGO_INK, outlineColor: LOGO_INK }}
        >
          Ask for a demonstration
        </a>
      )}
    </div>
  );
}
