import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Logo, LOGO_NAVY } from "@/components/logo";
import { SessionWatch } from "@/components/session-watch";
import { Submit } from "@/components/submit";
import { browserName, nextPath } from "@/lib/elsewhere";
import { getSession, getWaiting } from "@/lib/session";
import { openHere, signOut } from "../actions";

export const metadata: Metadata = { title: "Open on another computer", robots: { index: false, follow: false } };

/**
 * One login, one computer at a time (founder, 25 Dec 2026): the same page meets the second computer after its code and
 * the first one once it was logged off. It is a small stop on purpose ("I want to add them this friction point"), so it
 * shows every time and offers no "remember this computer". The second card is the reason for it: a login per person.
 */
export default async function ElsewherePage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = nextPath((await searchParams).next);
  if (await getSession()) redirect(next);
  const waiting = await getWaiting();
  if (!waiting) redirect("/login");
  const { user, other } = waiting;
  const place = other.geo && other.geo !== "Unknown location" ? other.geo : null;
  const where = [browserName(other.userAgent), place].filter(Boolean).join(", ");
  const admin = user.role === "admin";
  const card = "rounded-[24px] bg-surface border border-hairline shadow-card p-8 flex flex-col";

  return (
    <main className="min-h-screen px-6 py-12 grid place-items-center" data-elsewhere>
      <SessionWatch back={next} />
      <div className="w-full max-w-[880px]">
        <div className="flex justify-center" style={{ color: LOGO_NAVY }}><Logo height={40} /></div>
        <h1 className="page-title mt-6 text-center">This login is open on another computer</h1>
        <p className="mt-3 text-[15px] text-ink-secondary text-center" data-elsewhere-who>
          <span className="text-ink">{user.email}</span>{where && <> is open in {where}</>}
        </p>

        <div className="mt-10 grid gap-5 md:grid-cols-2">
          <section className={card}>
            <h2 className="section-title">It&apos;s you</h2>
            <p className="mt-1.5 mb-6 text-sm text-ink-secondary">Log off the other computer and carry on with this one. You don&apos;t need a new code.</p>
            <form action={openHere} className="mt-auto">
              <input type="hidden" name="next" value={next} />
              <Submit className="btn-primary w-full h-[42px] text-[15px]" busy="Continuing here…">Log off there, continue here</Submit>
            </form>
          </section>

          <section className={card}>
            <h2 className="section-title">It&apos;s a colleague</h2>
            <p className="mt-1.5 mb-6 text-sm text-ink-secondary">
              With a login each, you both work at the same time.{" "}
              {admin ? "Adding one logs off the other computer." : "Your studio's admin adds one in Settings, under Team."}
            </p>
            {admin && (
              <form action={openHere} className="mt-auto">
                <input type="hidden" name="next" value="/app/settings/team" />
                <Submit className="btn-quiet w-full h-[42px] text-[15px]!" busy="Opening your team…">Add a colleague</Submit>
              </form>
            )}
          </section>
        </div>

        <form action={signOut} className="mt-8 text-center">
          <button className="text-sm text-ink-secondary underline underline-offset-4 hover:text-ink">Sign in with a different email</button>
        </form>
      </div>
    </main>
  );
}
