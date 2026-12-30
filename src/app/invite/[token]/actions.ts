"use server";
import { redirect } from "next/navigation";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { systemDb, schema } from "@/db";
import { issueOtp } from "@/lib/otp";
import { findInvite, stateOf } from "@/lib/studio-invites";

/**
 * A mistyped email would leave the new studio with nobody able to open it. Until its first person has signed in,
 * whoever holds the invitation can correct the address and get a code there.
 */
export async function correctEmail(form: FormData) {
  const token = String(form.get("invite") ?? "");
  const here = `/invite/${encodeURIComponent(token)}`;
  const invite = await findInvite(token);
  if (stateOf(invite) !== "started") redirect(here);
  const starter = invite!.starter!;
  const parsed = z.string().trim().toLowerCase().email().safeParse(form.get("email"));
  if (!parsed.success) redirect(`${here}?error=email`);
  const email = parsed.data!;
  if (email !== starter.email.toLowerCase()) {
    const db = systemDb();
    if ((await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email)).limit(1)).length) redirect(`${here}?error=taken`);
    await db.update(schema.users).set({ email }).where(and(eq(schema.users.id, starter.id), isNull(schema.users.lastLoginAt)));
  }
  const sent = await issueOtp(email).then(() => true, (e) => { console.error("sign-in email failed", e); return false; });
  redirect(`/login/verify?email=${encodeURIComponent(email)}&new=1&invite=${encodeURIComponent(token)}${sent ? "" : "&error=send"}`);
}
