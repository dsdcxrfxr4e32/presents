import { requireSession } from "@/lib/session";
import { NewProjectForm } from "./form";

export const metadata = { title: "New project · presents.design" };

export default async function NewProjectPage() {
  const { firm } = await requireSession();
  return (
    <div className="max-w-[640px] mx-auto">
      <h1 className="page-title">New project</h1>
      <p className="text-sm text-ink-secondary mt-1">It starts as Upcoming. Make it Active once the client signs, which unlocks quotes, a final list and tracking.</p>
      <section className="mt-6 rounded-[24px] bg-surface border border-hairline shadow-card p-6">
        <NewProjectForm currency={firm.defaultCurrency} />
      </section>
    </div>
  );
}
