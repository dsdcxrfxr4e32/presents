/** The three roles a person can have in a studio (founder, 28 Dec 2026). */
export type TeamRole = "admin" | "designer" | "view";
export const ROLE_LABEL: Record<TeamRole, string> = { admin: "Admin", designer: "Designer", view: "View only" };
export const ROLE_SAYS: Record<TeamRole, string> = {
  admin: "Everything a designer does, plus the team, the studio's settings and deleting products for good.",
  designer: "Works on every project: products, quotations, client links and orders.",
  view: "Sees every project and changes nothing.",
};

