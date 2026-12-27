import { redirect } from "next/navigation";
import { getSession, getWaiting } from "@/lib/session";
import { ELSEWHERE } from "@/lib/elsewhere";
import { NEW_STUDIOS } from "@/lib/features";
import { ROOT_DOMAIN } from "@/lib/hosts";
import { requestCode } from "./login/actions";
import { Logo, LOGO_NAVY } from "@/components/logo";
import Image from "next/image";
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
  return (
    <main className={NEW_STUDIOS ? "min-h-screen px-6 py-12 grid place-items-center" : "min-h-screen px-6 pt-10 sm:pt-[72px] pb-16 touch-lg"} data-front>
      <div className="w-full max-w-[920px] mx-auto">
        <div className="flex justify-center" style={{ color: LOGO_NAVY }}><Logo height={40} /></div>
        <h1 className="page-title mt-6 text-center">One place for every product of a project</h1>
        <p className="mt-3 text-[15px] text-ink-secondary text-center max-w-[560px] mx-auto">
          For interior design studios. Drop in photos and links, get one tidy list, and send your client a link in your studio&apos;s name.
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

        {!NEW_STUDIOS && <>
          <div className="mt-6 mx-auto max-w-[440px] text-center" data-front-demo>
            <p className="text-[15px] leading-normal text-ink-secondary">New to presents.design? We are opening to studios by invitation.</p>
            {DEMO_EMAIL && (
              <a
                href={`mailto:${DEMO_EMAIL}?subject=${encodeURIComponent("A demonstration of presents.design")}`}
                className="mt-3 inline-flex items-center justify-center min-h-[44px] px-5 rounded-[10px] border text-[15px] font-medium hover:bg-subtle focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{ borderColor: LOGO_NAVY, color: LOGO_NAVY, outlineColor: LOGO_NAVY }}
              >
                Ask for a demonstration
              </a>
            )}
          </div>
          <figure className="mt-14" data-front-glimpse>
            <Image
              src="/front/pieces-wide-2.jpg" alt="A client page: two pieces, each with its picture, its price and a Yes or No."
              width={2240} height={1560} sizes="(min-width: 968px) 920px, 100vw"
              className="hidden sm:block w-full h-auto"
            />
            <Image
              src="/front/piece-phone-2.jpg" alt="A client page: one piece with its picture, its price and a Yes or No."
              width={756} height={1296} sizes="100vw"
              className="sm:hidden w-full h-auto"
            />
            <figcaption className="mt-4 text-center text-sm text-ink-secondary">What your client opens: each piece with its price, and a yes or no.</figcaption>
          </figure>
        </>}
      </div>
    </main>
  );
}
