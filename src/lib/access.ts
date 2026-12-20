import "server-only";
import { cache } from "react";
import { eq } from "drizzle-orm";
import { withTenantContext, schema } from "@/db";
import { requireSession } from "./session";
import { ACTIONS, MODULES, type Action, type Module } from "./permissions";

type Session = Awaited<ReturnType<typeof requireSession>>;
export type Permissions = Record<Module, Record<Action, boolean>>;

/** Spec 5.2: admins implicitly hold every permission; everyone else per user_module_permissions. */
export const getPermissions = cache(async (s: Session): Promise<Permissions> => {
  const all = (v: boolean) => Object.fromEntries(ACTIONS.map((a) => [a, v])) as Record<Action, boolean>;
  if (s.user.role === "admin") return Object.fromEntries(MODULES.map((m) => [m, all(true)])) as Permissions;
  const rows = await withTenantContext(s.firm.id, (tx) =>
    tx.select().from(schema.userModulePermissions).where(eq(schema.userModulePermissions.userId, s.user.id)));
  return Object.fromEntries(MODULES.map((m) => {
    const r = rows.find((x) => x.module === m);
    return [m, r ? Object.fromEntries(ACTIONS.map((a) => [a, r[a]])) : all(false)];
  })) as Permissions;
});

export async function can(s: Session, module: Module, action: Action): Promise<boolean> {
  return (await getPermissions(s))[module][action];
}
