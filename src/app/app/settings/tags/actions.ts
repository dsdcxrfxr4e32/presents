"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { withTenantContext } from "@/db";
import { DocumentRefused, addTag, removeTag, renameTag } from "@/lib/documents";
import { requireAdmin } from "@/lib/session";

/** The studio's own document tags (spec 5.3.6, admins only; OD-19: they never leave the studio). */

const PAGE = "/app/settings/tags";
const UUID = z.string().uuid();

async function run(change: (firmId: string) => Promise<string>) {
  const { firm } = await requireAdmin();
  let to: string;
  try {
    to = `${PAGE}?ok=${await change(firm.id)}`;
  } catch (e) {
    if (!(e instanceof DocumentRefused)) throw e;
    to = `${PAGE}?error=${e.code}`;
  }
  redirect(to);
}

export async function createTag(form: FormData) {
  await run((firmId) => withTenantContext(firmId, async (tx) => { await addTag(tx, firmId, form.get("name")); return "added"; }));
}

export async function saveTag(tagId: string, form: FormData) {
  if (!UUID.safeParse(tagId).success) redirect(PAGE);
  await run((firmId) => withTenantContext(firmId, async (tx) => ((await renameTag(tx, tagId, form.get("name"))) ? "renamed" : "unchanged")));
}

export async function deleteTag(tagId: string) {
  if (!UUID.safeParse(tagId).success) redirect(PAGE);
  await run((firmId) => withTenantContext(firmId, async (tx) => { await removeTag(tx, tagId); return "removed"; }));
}
