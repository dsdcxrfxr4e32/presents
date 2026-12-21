"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { ArchiveRefused, moveToOfficeArchive, putBackOnBoard } from "@/lib/project-archive";
import { requireSession } from "@/lib/session";

/** Changes from a project's archive tab (spec 6.7). Permissions follow the product module (spec 5.2 capture). */

const UUID = z.string().uuid();
const page = (projectId: string, q: string, linkId?: string) => `/app/projects/${projectId}/archive?${q}${linkId ? `#item-${linkId}` : ""}`;

async function run(projectId: string, linkId: string, action: "canCreate" | "canDelete",
  fn: (s: Awaited<ReturnType<typeof requireSession>>) => Promise<string>) {
  if (!UUID.safeParse(projectId).success || !UUID.safeParse(linkId).success) redirect("/app");
  const s = await requireSession();
  const perms = await getPermissions(s);
  let to: string;
  if (!perms.capture.canView || !perms.capture[action]) to = page(projectId, "error=permission", linkId);
  else {
    try {
      to = await fn(s);
    } catch (e) {
      if (!(e instanceof ArchiveRefused)) throw e;
      to = page(projectId, `error=${e.code}`, e.code === "missing" ? undefined : linkId);
    }
  }
  revalidatePath(`/app/projects/${projectId}`, "layout");
  redirect(to);
}

/** Puts a declined or replaced product back on the project's board. */
export async function putBack(projectId: string, linkId: string) {
  await run(projectId, linkId, "canCreate", async (s) => {
    await withTenantContext(s.firm.id, (tx) => putBackOnBoard(tx, s, projectId, linkId));
    return page(projectId, "ok=putback");
  });
}

/** Files the product in the studio's office archive (spec 3.3.8). */
export async function archiveProduct(projectId: string, linkId: string) {
  await run(projectId, linkId, "canDelete", async (s) => {
    await withTenantContext(s.firm.id, (tx) => moveToOfficeArchive(tx, s, projectId, linkId));
    revalidatePath("/app/library");
    return page(projectId, "ok=archived", linkId);
  });
}
