/** A project is active or completed (founder, 28 Dec 2026: "Either the project is inside Design and is active, or not."). "upcoming" stays in the database's type only; no project carries it. */
export const STATUS_LABEL = { upcoming: "Active", active: "Active", completed: "Completed" } as const;
export const STATUS_PILL = { upcoming: "pill pill-green", active: "pill pill-green", completed: "pill" } as const;
export const ROLE_LABEL = {
  design_lead: "Design lead", procurement_controller: "Procurement controller", presenter: "Presenter",
} as const;
export type ProjectStatus = keyof typeof STATUS_LABEL;

/** Allowed transitions (spec 3.2). Moving forward past completed is a new related project, not a status. */
export const NEXT_STATUS: Record<ProjectStatus, ProjectStatus[]> = {
  upcoming: ["completed"], active: ["completed"], completed: ["active"],
};
export const TRANSITION_LABEL: Record<string, string> = {
  "active>completed": "Mark completed",
  "completed>active": "Reopen for a new phase of work",
};

/** The name a project carries when it was started by dropping pictures, until someone names it. */
export const UNNAMED_PROJECT = "Untitled project";
