"use server";
import { redirect } from "next/navigation";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { approve, setAsideMany } from "../board/select-actions";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { can } from "@/lib/access";
import { freezePresentation } from "@/lib/presentation-create";

const UUID = z.string().uuid();

const CreateInput = z.object({
  description: z.string().trim().min(1).max(120),
  linkIds: z.array(UUID).min(1).max(300),
  days: z.coerce.number().int().min(0).max(90),
  hours: z.coerce.number().int().min(0).max(23),
  localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

/** The full form: name, products, and how long the link stays open. The freezing itself is `freezePresentation`. */
export async function createPresentation(form: FormData) {
  const s = await requireSession();
  const projectId = String(form.get("projectId") ?? "");
  if (!UUID.safeParse(projectId).success) redirect("/app");
  const base = `/app/projects/${projectId}/presentations`;
  if (!(await can(s, "presentations", "canCreate"))) redirect(`${base}/new?error=permission`);

  const d = CreateInput.safeParse({
    description: form.get("description"), linkIds: [...new Set(form.getAll("linkIds").map(String))],
    days: form.get("days"), hours: form.get("hours"), localDate: form.get("localDate") || undefined,
  });
  if (!d.success) {
    const field = d.error.issues[0]?.path[0];
    redirect(`${base}/new?error=${field === "description" ? "description" : field === "linkIds" ? "products" : "expiry"}`);
  }
  const { description, linkIds, days, hours } = d.data;
  if (days * 24 + hours < 1) redirect(`${base}/new?error=expiry`);

  const result = await withTenantContext(s.firm.id, (tx) => freezePresentation(tx, s, { projectId, description, linkIds, hours: days * 24 + hours, localDate: d.data.localDate }));
  if ("error" in result) redirect(`${base}/new?error=${result.error}`);
  redirect(`${base}/${result.id}?ok=created`);
}

/** Spec 4.7 step 4: the admin kill-switch. The link answers "no longer active" from then on; it can't be reopened. */
export async function revokeLink(form: FormData) {
  const s = await requireSession();
  const projectId = String(form.get("projectId") ?? "");
  const presentationId = String(form.get("presentationId") ?? "");
  if (!UUID.safeParse(projectId).success || !UUID.safeParse(presentationId).success) redirect("/app");
  const at = `/app/projects/${projectId}/presentations/${presentationId}`;
  if (s.user.role !== "admin") redirect(`${at}?error=admin`);
  await withTenantContext(s.firm.id, async (tx) => {
    await tx.update(schema.presentations).set({ isLinkActive: false, killedBy: s.user.id, killedAt: new Date() })
      .where(and(eq(schema.presentations.id, presentationId), eq(schema.presentations.projectId, projectId), eq(schema.presentations.isLinkActive, true)));
  });
  redirect(`${at}?ok=revoked`);
}

/**
 * A client's answers are flags; the studio decides what follows (founder, 22 Dec 2026). From a presentation's page
 * the studio can act on every product with the same answer at once: approve the ones with a yes, or set aside the
 * ones with a no. Products that have moved on since (already approved, already set aside) are left as they are.
 */
export async function actOnAnswers(form: FormData) {
  const projectId = String(form.get("projectId") ?? "");
  const presentationId = String(form.get("presentationId") ?? "");
  const what = String(form.get("what") ?? "");
  if (!UUID.safeParse(projectId).success || !UUID.safeParse(presentationId).success || (what !== "approve" && what !== "aside")) redirect("/app");
  const at = `/app/projects/${projectId}/presentations/${presentationId}`;
  const s = await requireSession();
  const linkIds = await withTenantContext(s.firm.id, async (tx) => {
    const t = schema.presentationItems, L = schema.projectLinks;
    const rows = await tx.select({ id: t.projectLinkId }).from(t)
      .innerJoin(schema.presentations, eq(schema.presentations.id, t.presentationId))
      .innerJoin(L, eq(L.id, t.projectLinkId))
      .where(and(eq(t.presentationId, presentationId), eq(schema.presentations.projectId, projectId),
        eq(t.clientDecision, what === "approve" ? "approved" : "rejected"), inArray(L.linkStatus, ["dump", "active"])));
    return [...new Set(rows.map((r) => r.id))];
  });
  if (!linkIds.length) redirect(`${at}?ok=nothing`);
  const r = what === "approve" ? await approve({ projectId, linkIds, approved: true }) : await setAsideMany({ projectId, linkIds });
  if (!r.ok) redirect(`${at}?error=${"error" in r && /permission/.test(r.error) ? "permission" : "act"}`);
  redirect(`${at}?ok=${what === "approve" ? "approved" : "aside"}&n=${r.done}`);
}
