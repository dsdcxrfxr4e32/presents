"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { UNNAMED_PROJECT } from "@/lib/projects";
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

  const id = await insertProject(firm, user, { name: d.name, clientName: d.clientName, description: d.description, currency: d.currency, rooms });
  if (!id) return { error: "Couldn't create the project. Please try again.", values };
  // A project starts on its board (founder, 22 Dec 2026), where the first pictures and links are dropped.
  redirect(`/app/projects/${id}/board`);
}

type Who = Awaited<ReturnType<typeof requireSession>>;

async function insertProject(firm: Who["firm"], user: Who["user"], d: { name: string; clientName: string | null; description: string | null; currency: string; rooms: string[] }) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await withTenantContext(firm.id, async (tx) => {
        const [p] = await tx.insert(schema.projects).values({
          firmId: firm.id, projectCode: await nextCode(tx), name: d.name, clientName: d.clientName,
          description: d.description, defaultCurrency: d.currency, createdBy: user.id,
        }).returning({ id: schema.projects.id });
        if (d.rooms.length) await tx.insert(schema.zones).values(d.rooms.map((name, i) => ({
          firmId: firm.id, projectId: p.id, name, sortOrder: i, canvasX: gridSlot(i).x, canvasY: gridSlot(i).y,
        })));
        await tx.insert(schema.projectTeamMembers).values({
          firmId: firm.id, projectId: p.id, userId: user.id, projectRole: "design_lead", assignedBy: user.id,
        });
        return p.id;
      });
    } catch (e) {
      // Two people creating a project at the same moment can collide on the code; try the next one.
      if (attempt === 2) console.error("insertProject failed", e);
    }
  }
  return null;
}

/**
 * A project with no form: started by dropping pictures or pasting a link on the Projects page. It gets its
 * name later, from the board's header.
 */
export async function startProject(): Promise<{ id: string } | { error: string }> {
  const { user, firm } = await requireSession();
  const id = await insertProject(firm, user, { name: UNNAMED_PROJECT, clientName: null, description: null, currency: firm.defaultCurrency, rooms: [] });
  if (!id) return { error: "Couldn't start the project. Please try again." };
  revalidatePath("/app");
  return { id };
}
