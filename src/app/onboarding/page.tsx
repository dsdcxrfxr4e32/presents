import Link from "next/link";
import { OnboardingForm } from "./form";

export const metadata = { title: "Create your studio · presents.design" };

export default function OnboardingPage() {
  return (
    <main className="min-h-screen py-14 px-6">
      <div className="mx-auto max-w-[560px]">
        <p className="font-mono text-[11px] tracking-[0.14em] text-ink-muted">PRESENTS.DESIGN</p>
        <h1 className="mt-3 text-[28px] font-semibold tracking-tight">Create your studio</h1>
        <p className="mt-1.5 text-sm text-ink-secondary">
          Your workspace starts empty. We only add the standard product groups and document tags.
        </p>
        <div className="mt-8 rounded-[24px] bg-surface border border-hairline shadow-card p-8">
          <OnboardingForm />
        </div>
        <p className="mt-6 text-sm text-ink-secondary text-center">
          Already have a studio? <Link href="/login" className="text-ink underline underline-offset-4">Sign in</Link>
        </p>
      </div>
    </main>
  );
}
