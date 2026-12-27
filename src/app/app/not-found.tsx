import Link from "next/link";

export const metadata = { title: "Not found · presents.design" };

/** Inside the studio: the menu and the logo stay, and one button leads back to the projects (founder, 27 Dec 2026). */
export default function AppNotFound() {
  return (
    <div className="max-w-[560px] mx-auto text-center py-24" data-not-found="app">
      <h1 className="font-display font-medium text-[38px] leading-[1.1] text-ink">This page does not exist</h1>
      <p className="mt-4 text-ink-secondary">It may have been removed, or the address was typed wrong.</p>
      <Link href="/app" className="btn-primary mt-8">Back to projects</Link>
    </div>
  );
}
