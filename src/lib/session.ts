import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { and, eq, gt, isNull, ne } from "drizzle-orm";
import { systemDb, schema } from "@/db";
import { randomToken, sha256 } from "./crypto";
import { sendEmail } from "./email";

const SESSION_COOKIE = "pd_session";
const DEVICE_COOKIE = "pd_device";
const SESSION_DAYS = 30;
const DAY = 86_400_000;

const cookieBase = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/" };

async function deviceId(): Promise<string> {
  const jar = await cookies();
  let id = jar.get(DEVICE_COOKIE)?.value;
  if (!id || id.length < 20) {
    id = randomToken(24);
    jar.set(DEVICE_COOKIE, id, { ...cookieBase, maxAge: 60 * 60 * 24 * 730 });
  }
  return id;
}

async function requestMeta() {
  const h = await headers();
  const city = h.get("x-vercel-ip-city");
  const country = h.get("x-vercel-ip-country");
  const geo = [city ? decodeURIComponent(city) : null, country].filter(Boolean).join(", ") || "Unknown location";
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || null;
  return { geo, ip, userAgent: h.get("user-agent") };
}

/**
 * Starts a session after a verified code, enforcing one machine per account (spec OD-17):
 * a sign-in from a second device while another device holds an active session is blocked,
 * and the founder is emailed the firm, the user and both locations.
 */
export async function startSession(user: { id: string; firmId: string; email: string; fullName: string }) {
  const db = systemDb();
  const device = await deviceId();
  const meta = await requestMeta();
  const now = new Date();

  const others = await db.select().from(schema.sessions).where(and(
    eq(schema.sessions.userId, user.id), isNull(schema.sessions.revokedAt),
    gt(schema.sessions.expiresAt, now), ne(schema.sessions.deviceFingerprint, device),
  ));
  const blockingSession = others.find((s) => !s.isFounderApproved);

  if (blockingSession) {
    const [firm] = await db.select({ name: schema.firms.name }).from(schema.firms).where(eq(schema.firms.id, user.firmId));
    const founder = process.env.FOUNDER_EMAIL;
    if (founder) {
      await sendEmail({
        to: founder,
        subject: `Second device blocked: ${user.email}`,
        text: [
          `A sign-in from a second device was blocked.`, ``,
          `Firm: ${firm?.name ?? user.firmId}`,
          `User: ${user.fullName} <${user.email}>`,
          `Active device location: ${blockingSession.geoLocation ?? "Unknown location"}`,
          `Blocked attempt location: ${meta.geo}`,
        ].join("\n"),
      }).catch((e) => console.error("founder alert failed", e));
    }
    return { ok: false as const };
  }

  // Same device signing in again: replace its old session.
  await db.update(schema.sessions).set({ revokedAt: now }).where(and(
    eq(schema.sessions.userId, user.id), eq(schema.sessions.deviceFingerprint, device), isNull(schema.sessions.revokedAt),
  ));

  const token = randomToken(32);
  await db.insert(schema.sessions).values({
    userId: user.id, firmId: user.firmId, tokenHash: sha256(token), deviceFingerprint: device,
    ipAddress: meta.ip, geoLocation: meta.geo, userAgent: meta.userAgent,
    expiresAt: new Date(now.getTime() + SESSION_DAYS * DAY),
  });
  await db.update(schema.users).set({ lastLoginAt: now, status: "active" })
    .where(and(eq(schema.users.id, user.id), ne(schema.users.status, "revoked")));

  (await cookies()).set(SESSION_COOKIE, token, { ...cookieBase, maxAge: SESSION_DAYS * 86_400 });
  return { ok: true as const };
}

export const getSession = cache(async () => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const db = systemDb();
  const now = new Date();
  const rows = await db
    .select({ session: schema.sessions, user: schema.users, firm: schema.firms })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .innerJoin(schema.firms, eq(schema.firms.id, schema.sessions.firmId))
    .where(and(eq(schema.sessions.tokenHash, sha256(token)), isNull(schema.sessions.revokedAt), gt(schema.sessions.expiresAt, now)))
    .limit(1);
  const row = rows[0];
  if (!row || row.user.status === "revoked") return null;

  // Sliding 30-day expiry, refreshed at most once a day.
  if (row.session.expiresAt.getTime() - now.getTime() < (SESSION_DAYS - 1) * DAY) {
    await db.update(schema.sessions).set({ expiresAt: new Date(now.getTime() + SESSION_DAYS * DAY) })
      .where(eq(schema.sessions.id, row.session.id));
  }
  return row;
});

export async function requireSession() {
  const s = await getSession();
  if (!s) redirect("/login");
  return s;
}

export async function requireAdmin() {
  const s = await requireSession();
  if (s.user.role !== "admin") redirect("/app");
  return s;
}

export async function endSession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    await systemDb().update(schema.sessions).set({ revokedAt: new Date() }).where(eq(schema.sessions.tokenHash, sha256(token)));
  }
  jar.delete(SESSION_COOKIE);
}
