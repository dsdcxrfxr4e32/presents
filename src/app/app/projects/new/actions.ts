"use server";
import { redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { gridSlot } from "@/lib/board-geometry";

export type NewProjectState = { error?: string; values?: Record<string, string> };

const Input = z.object({
  name: z.string().trim().min(2, "Enter a project name").max(160),
  clientName: z.string().trim().max(160).optional().transform((v) => v || null),
  description: z.string().trim().max(2000).optional().transform((v) => v || null),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Currency must be a 3-letter code like EUR"),
  rooms: z.string().max(2000).optional(),
});

/** Next firm-unique code: PRJ-001, PRJ-002, ... (spec 2.3.1). */
async function nextCode(tx: Parameters<Parameters<typeof withTenantContext>[1]>[0]) {
  const [{ max }] = await tx.select({
    max: sql<number>`coalesce(max(nullif(regexp_replace(${schema.projects.projectCode}, '\\D', '', 'g'), '')::int), 0)`,
  }).from(schema.projects);
  return `PRJ-${String(Number(max) + 1).padStart(3, "0")}`;
}

export async function createProject(_prev: NewProjectState, form: FormData): Promise<NewProjectState> {
  const { user, firm } = await requireSession();
  const values = Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string")) as Record<string, string>;
  const parsed = Input.safeParse(values);
  if (!parsed.success) return { error: parsed.error.issues[0].message, values };
  const d = parsed.data;
  const seen = new Set<string>();
  const rooms = (d.rooms ?? "").split(/[\n,]/).map((r) => r.trim().slice(0, 120)).filter((r) => {
    const k = r.toLowerCase();
    if (!r || seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, 50);

  let id = "";
  for (let attempt = 0; attempt < 3 && !id; attempt++) {
    try {
      id = await withTenantContext(firm.id, async (tx) => {
        const [p] = await tx.insert(schema.projects).values({
          firmId: firm.id, projectCode: await nextCode(tx), name: d.name, clientName: d.clientName,
          description: d.description, defaultCurrency: d.currency, createdBy: user.id,
        }).returning({ id: schema.projects.id });
        if (rooms.length) await tx.insert(schema.zones).values(rooms.map((name, i) => ({
          firmId: firm.id, projectId: p.id, name, sortOrder: i, canvasX: gridSlot(i).x, canvasY: gridSlot(i).y,
        })));
        await tx.insert(schema.projectTeamMembers).values({
          firmId: firm.id, projectId: p.id, userId: user.id, projectRole: "design_lead", assignedBy: user.id,
        });
        return p.id;
      });
    } catch (e) {
      // Two people creating a project at the same moment can collide on the code; try the next one.
      if (attempt === 2) { console.error("createProject failed", e); return { error: "Couldn't create the project. Please try again.", values }; }
    }
  }
  redirect(`/app/projects/${id}`);
}
