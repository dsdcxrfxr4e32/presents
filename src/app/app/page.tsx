import { requireSession } from "@/lib/session";

export default async function ProjectsHome() {
  const { firm } = await requireSession();
  return (
    <div className="max-w-[960px]">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight">Projects</h1>
          <p className="text-sm text-ink-secondary mt-1">Upcoming, active and completed work for {firm.name}.</p>
        </div>
      </div>
      <div className="mt-8 rounded-[18px] border border-dashed border-strong bg-surface p-12 text-center">
        <p className="text-sm font-medium">No projects yet</p>
        <p className="text-sm text-ink-secondary mt-1">Projects are where every product, quote and presentation lives. Creating projects comes in the next build step.</p>
      </div>
    </div>
  );
}
