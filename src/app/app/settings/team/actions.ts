"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { systemDb, withTenantContext, schema } from "@/db";
import { requireAdmin } from "@/lib/session";
import { sendEmail } from "@/lib/email";
import { MODULES, ACTIONS, MODULE_ACTIONS } from "@/lib/permissions";

const back = (q = "") => redirect(`/app/settings/team${q}`);
const ALL = { canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canSendExternal: true, canExport: true };
const VIEW = { canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSendExternal: false, canExport: false };

/**
 * Founder, 28 Dec 2026 ("Three roles, designer by default"): a person is an Admin, a Designer or View only. A designer
 * may do everything in every project; view only sees and changes nothing; an admin also runs the team and the studio.
 * The studio always keeps one admin.
 */
export async function setRole(form: FormData) {
  const { user: admin, firm } = await requireAdmin();
  const userId = String(form.get("userId"));
  const role = z.enum(["admin", "designer", "view"]).safeParse(form.get("role"));
  if (!role.success || !z.string().uuid().safeParse(userId).success) back();
  const to = role.data!;
  let refused = false;
  await withTenantContext(firm.id, async (tx) => {
    const [target] = await tx.select().from(schema.users).where(eq(schema.users.id, userId));
    if (!target || target.status === "revoked") return;
    if (target.role === "admin" && to !== "admin") {
      const others = await tx.select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.role, "admin"), eq(schema.users.status, "active"), ne(schema.users.id, userId)));
      if (!others.length) { refused = true; return; }
    }
    await tx.update(schema.users).set({ role: to === "admin" ? "admin" : "user" }).where(eq(schema.users.id, userId));
    const set = to === "view" ? VIEW : ALL;
    for (const mod of MODULES) {
      const done = await tx.update(schema.userModulePermissions).set({ ...set, updatedBy: admin.id, updatedAt: new Date() })
        .where(and(eq(schema.userModulePermissions.userId, userId), eq(schema.userModulePermissions.module, mod))).returning({ id: schema.userModulePermissions.id });
      if (!done.length) await tx.insert(schema.userModulePermissions).values({ firmId: firm.id, userId, module: mod, updatedBy: admin.id, ...set });
    }
    await tx.insert(schema.permissionAuditLogs).values({
      firmId: firm.id, actorUserId: admin.id, targetUserId: userId, action: `role_${to}`, beforeState: { role: target.role }, afterState: { role: to },
    });
  });
  revalidatePath("/app");
  back(refused ? "?error=lastadmin" : "?ok=role");
}

export async function inviteUser(form: FormData) {
  const { user: admin, firm } = await requireAdmin();
  const parsed = z.object({
    fullName: z.string().trim().min(2).max(120),
    email: z.string().trim().toLowerCase().email(),
  }).safeParse({ fullName: form.get("fullName"), email: form.get("email") });
  if (!parsed.success) back("?error=invite");
  const { fullName, email } = parsed.data!;

  // One login = one firm: the email must not exist in any firm (checked across tenants).
  const taken = await systemDb().select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email)).limit(1);
  if (taken.length) back("?error=taken");

  await withTenantContext(firm.id, async (tx) => {
    const [u] = await tx.insert(schema.users).values({ firmId: firm.id, email, fullName, invitedBy: admin.id })
      .returning({ id: schema.users.id });
    // A new person is a Designer (founder, 28 Dec 2026): they work on every project from the first day.
    await tx.insert(schema.userModulePermissions).values(MODULES.map((module) => ({
      firmId: firm.id, userId: u.id, module, updatedBy: admin.id, ...ALL,
    })));
    await tx.insert(schema.permissionAuditLogs).values({
      firmId: firm.id, actorUserId: admin.id, targetUserId: u.id, action: "user_invited", afterState: { email, fullName },
    });
  });

  await sendEmail({
    to: email,
    subject: `${admin.fullName} invited you to ${firm.name} on presents.design`,
    text: `${admin.fullName} added you to ${firm.name}.\n\nSign in with this email address at https://presents.design/login. We'll send you a 6-digit code each time.`,
  }).catch((e) => console.error("invite email failed", e));
  revalidatePath("/app/settings/team");
  back("?ok=invited");
}

export async function updatePermissions(form: FormData) {
  const { user: admin, firm } = await requireAdmin();
  const userId = String(form.get("userId"));
  await withTenantContext(firm.id, async (tx) => {
    const before = await tx.select().from(schema.userModulePermissions).where(eq(schema.userModulePermissions.userId, userId));
    if (!before.length) return;
    const after: Record<string, Record<string, boolean>> = {};
    for (const mod of MODULES) {
      const row = Object.fromEntries(ACTIONS.map((a) => [a, MODULE_ACTIONS[mod].includes(a) && form.get(`${mod}.${a}`) === "on"]));
      after[mod] = row;
      await tx.update(schema.userModulePermissions).set({ ...row, updatedBy: admin.id, updatedAt: new Date() })
        .where(and(eq(schema.userModulePermissions.userId, userId), eq(schema.userModulePermissions.module, mod)));
    }
    await tx.insert(schema.permissionAuditLogs).values({
      firmId: firm.id, actorUserId: admin.id, targetUserId: userId, action: "permissions_updated",
      beforeState: Object.fromEntries(before.map((r) => [r.module, Object.fromEntries(ACTIONS.map((a) => [a, r[a]]))])),
      afterState: after,
    });
  });
  revalidatePath("/app/settings/team");
  back("?ok=saved");
}

export async function revokeUser(form: FormData) {
  const { user: admin, firm } = await requireAdmin();
  const userId = String(form.get("userId"));
  if (userId === admin.id) back("?error=self");
  await withTenantContext(firm.id, async (tx) => {
    const [target] = await tx.select().from(schema.users).where(eq(schema.users.id, userId));
    if (!target || target.status === "revoked") return;
    if (target.role === "admin") {
      const admins = await tx.select({ id: schema.users.id }).from(schema.users)
        .where(and(eq(schema.users.role, "admin"), eq(schema.users.status, "active"), ne(schema.users.id, userId)));
      if (!admins.length) return;
    }
    const now = new Date();
    await tx.update(schema.users).set({ status: "revoked", revokedBy: admin.id, revokedAt: now }).where(eq(schema.users.id, userId));
    await tx.update(schema.sessions).set({ revokedAt: now }).where(eq(schema.sessions.userId, userId));
    await tx.insert(schema.permissionAuditLogs).values({
      firmId: firm.id, actorUserId: admin.id, targetUserId: userId, action: "user_revoked",
      beforeState: { status: target.status }, afterState: { status: "revoked" },
    });
  });
  revalidatePath("/app/settings/team");
  back("?ok=revoked");
}

export async function transferAdmin(form: FormData) {
  const { user: admin, firm } = await requireAdmin();
  const userId = String(form.get("userId"));
  if (userId === admin.id) back();
  await withTenantContext(firm.id, async (tx) => {
    const [target] = await tx.select().from(schema.users).where(eq(schema.users.id, userId));
    if (!target || target.status !== "active") return;
    await tx.update(schema.users).set({ role: "admin" }).where(eq(schema.users.id, userId));
    await tx.update(schema.users).set({ role: "user" }).where(eq(schema.users.id, admin.id));
    for (const mod of MODULES) {
      await tx.update(schema.userModulePermissions).set({
        canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canSendExternal: true, canExport: true,
        updatedBy: admin.id, updatedAt: new Date(),
      }).where(and(eq(schema.userModulePermissions.userId, userId), eq(schema.userModulePermissions.module, mod)));
    }
    await tx.insert(schema.permissionAuditLogs).values({
      firmId: firm.id, actorUserId: admin.id, targetUserId: userId, action: "admin_transferred",
      beforeState: { admin: admin.id }, afterState: { admin: userId },
    });
  });
  revalidatePath("/app");
  redirect("/app");
}
