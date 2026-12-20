import "server-only";
import { and, desc, eq, gt, isNull, sql, count } from "drizzle-orm";
import { systemDb, schema } from "@/db";
import { hashOtp, safeEqualHex, sixDigitCode } from "./crypto";
import { sendEmail } from "./email";

const TTL_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;
const MAX_PER_HOUR = 5;

async function findUser(email: string) {
  const [u] = await systemDb().select().from(schema.users)
    .where(eq(schema.users.email, email.trim().toLowerCase())).limit(1);
  return u && u.status !== "revoked" ? u : null;
}

/** Emails a 6-digit code (spec 4.1). Silent for unknown emails so accounts can't be discovered. */
export async function issueOtp(email: string): Promise<void> {
  const user = await findUser(email);
  if (!user) return;
  const db = systemDb();
  const [{ n }] = await db.select({ n: count() }).from(schema.authOtps).where(and(
    eq(schema.authOtps.userId, user.id), gt(schema.authOtps.createdAt, sql`now() - interval '1 hour'`),
  ));
  if (n >= MAX_PER_HOUR) return;

  const code = sixDigitCode();
  await db.insert(schema.authOtps).values({
    userId: user.id, firmId: user.firmId, codeHash: hashOtp(user.id, code),
    expiresAt: new Date(Date.now() + TTL_MS),
  });
  await sendEmail({
    to: user.email,
    subject: `${code} is your presents.design code`,
    text: `Your sign-in code is ${code}\n\nIt expires in 10 minutes. If you didn't ask for it, you can ignore this email.`,
    html: `<div style="font-family:system-ui,sans-serif;color:#141413"><p>Your sign-in code is</p>
<p style="font-size:28px;font-weight:600;letter-spacing:6px;font-variant-numeric:tabular-nums">${code}</p>
<p style="color:#575753">It expires in 10 minutes. If you didn't ask for it, you can ignore this email.</p></div>`,
  });
}

/** Checks a code; on success returns the user (single use, max 5 attempts, 10-minute expiry). */
export async function verifyOtp(email: string, code: string) {
  if (!/^\d{6}$/.test(code)) return null;
  const user = await findUser(email);
  if (!user) return null;
  const db = systemDb();
  const [otp] = await db.select().from(schema.authOtps).where(and(
    eq(schema.authOtps.userId, user.id), isNull(schema.authOtps.consumedAt), gt(schema.authOtps.expiresAt, new Date()),
  )).orderBy(desc(schema.authOtps.createdAt)).limit(1);
  if (!otp || otp.attempts >= MAX_ATTEMPTS) return null;

  if (!safeEqualHex(otp.codeHash, hashOtp(user.id, code))) {
    await db.update(schema.authOtps).set({ attempts: otp.attempts + 1 }).where(eq(schema.authOtps.id, otp.id));
    return null;
  }
  const consumed = await db.update(schema.authOtps).set({ consumedAt: new Date() })
    .where(and(eq(schema.authOtps.id, otp.id), isNull(schema.authOtps.consumedAt))).returning({ id: schema.authOtps.id });
  return consumed.length ? user : null;
}
