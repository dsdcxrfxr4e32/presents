import Link from "next/link";
import { AuthCard } from "@/components/auth-card";
import { ROOT_DOMAIN } from "@/lib/hosts";
import { NEW_STUDIOS, NEW_STUDIOS_CLOSED } from "@/lib/features";
import { StartStudioForm } from "./form";

export const metadata = { title: "Start your studio · presents.design" };

/** The same three questions as on the front door, for anyone who arrives by a link to this page. */
export default function OnboardingPage() {
  if (!NEW_STUDIOS) return (
    <AuthCard title="New studios" subtitle={NEW_STUDIOS_CLOSED}>
      <Link href="/login" className="btn-primary w-full" data-studios-closed>Sign in to your studio</Link>
    </AuthCard>
  );
  return (
    <AuthCard title="Start your studio" subtitle="Three answers and you are in.">
      <StartStudioForm root={ROOT_DOMAIN} />
      <p className="mt-6 text-sm text-ink-secondary text-center">
        Already have a studio? <Link href="/login" className="text-ink underline underline-offset-4">Sign in</Link>
      </p>
    </AuthCard>
  );
}
