import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";

export default async function Home() {
  if (await getSession()) redirect("/app");
  return (
    <main className="min-h-screen grid place-items-center p-8">
      <div className="max-w-md w-full rounded-[18px] bg-surface border border-hairline shadow-card p-8">
        <p className="font-mono text-xs text-ink-muted tracking-wide">PRESENTS.DESIGN</p>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">FF&amp;E procurement for interior designers</h1>
        <p className="mt-2 text-sm text-ink-secondary">
          Products, quotes, client presentations and BOQs in one place. Your clients get links at
          <span className="font-mono"> yourstudio.presents.design</span>.
        </p>
        <div className="mt-6 flex items-center gap-3">
          <Link className="btn-primary text-sm" href="/onboarding">Create your studio</Link>
          <Link className="btn-quiet" href="/login">Sign in</Link>
        </div>
      </div>
    </main>
  );
}
