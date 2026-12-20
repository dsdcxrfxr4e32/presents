"use server";
import { redirect } from "next/navigation";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { requireSession } from "@/lib/session";
import { readSupplierForm } from "@/lib/suppliers";

const UUID = z.string().uuid();
type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

async function editor() {
  const s = await requireSession();
  const p = await getPermissions(s);
  return { s, canEdit: p.capture.canEdit || p.rfq.canEdit || p.rfq.canCreate, canDelete: p.capture.canDelete || p.rfq.canDelete };
}

const sameName = (tx: Tx, name: string, except?: string) => tx.select({ id: schema.suppliers.id }).from(schema.suppliers)
  .where(and(sql`lower(${schema.suppliers.name}) = lower(${name})`, isNull(schema.suppliers.deletedAt), except ? ne(schema.suppliers.id, except) : undefined)).limit(1);

export async function createSupplier(form: FormData) {
  const { s, canEdit } = await editor();
  if (!canEdit) redirect("/app/suppliers?error=permission");
  const r = readSupplierForm(form);
  if ("error" in r) redirect(`/app/suppliers?error=${r.error}`);
  const id = await withTenantContext(s.firm.id, async (tx) => {
    const [dupe] = await sameName(tx, r.data!.name);
    if (dupe) return null;
    const [row] = await tx.insert(schema.suppliers).values({ firmId: s.firm.id, ...r.data!, createdBy: s.user.id }).returning({ id: schema.suppliers.id });
    return row.id;
  });
  if (!id) redirect("/app/suppliers?error=duplicate");
  redirect(`/app/suppliers/${id}?ok=created`);
}

export async function updateSupplier(form: FormData) {
  const { s, canEdit } = await editor();
  const id = String(form.get("id") ?? "");
  if (!UUID.safeParse(id).success) redirect("/app/suppliers");
  if (!canEdit) redirect(`/app/suppliers/${id}?error=permission`);
  const r = readSupplierForm(form);
  if ("error" in r) redirect(`/app/suppliers/${id}?error=${r.error}`);
  const out = await withTenantContext(s.firm.id, async (tx) => {
    const [dupe] = await sameName(tx, r.data!.name, id);
    if (dupe) return "duplicate";
    const done = await tx.update(schema.suppliers).set({ ...r.data!, updatedAt: new Date() }).where(eq(schema.suppliers.id, id)).returning({ id: schema.suppliers.id });
    return done.length ? "saved" : "missing";
  });
  redirect(`/app/suppliers/${id}?${out === "saved" ? "ok=saved" : `error=${out}`}`);
}

/** Spec 3.5.6 / OD-16: archiving hides a supplier from pickers and keeps every request and quote. */
export async function setSupplierArchived(form: FormData) {
  const { s, canDelete } = await editor();
  const id = String(form.get("id") ?? "");
  if (!UUID.safeParse(id).success) redirect("/app/suppliers");
  if (!canDelete) redirect(`/app/suppliers/${id}?error=permission`);
  const archive = form.get("archive") === "1";
  await withTenantContext(s.firm.id, (tx) => tx.update(schema.suppliers)
    .set({ deletedAt: archive ? new Date() : null, updatedAt: new Date() }).where(eq(schema.suppliers.id, id)));
  redirect(`/app/suppliers/${id}?ok=${archive ? "archived" : "restored"}`);
}
