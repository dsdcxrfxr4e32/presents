import Link from "next/link";
import { IconBack } from "@/components/icons";
import { STATUS_LABEL, STATUS_PILL, type ProjectStatus } from "@/lib/projects";
import { ProjectTabs } from "./project-tabs";

/** The project's name, code, client and status above its tabs. */
export function ProjectHeader({ p, current }: {
  p: { id: string; name: string; code: string; status: ProjectStatus; clientName: string | null };
  current: Parameters<typeof ProjectTabs>[0]["current"];
}) {
  return (
    <div>
      <Link href={`/app?tab=${p.status}`} className="text-xs text-ink-muted hover:text-ink"><IconBack /> Projects</Link>
      <div className="mt-2 flex items-start gap-4">
        <div className="flex-1 min-w-0">
          <p className="font-mono text-xs text-ink-muted mb-1.5">{p.code}</p>
          <h1 className="page-title">{p.name}</h1>
          {p.clientName && <p className="text-sm text-ink-secondary mt-1.5">{p.clientName}</p>}
        </div>
        <span className={STATUS_PILL[p.status]}>{STATUS_LABEL[p.status]}</span>
      </div>
      <ProjectTabs projectId={p.id} current={current} />
    </div>
  );
}
