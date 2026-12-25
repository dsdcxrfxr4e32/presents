import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { and, desc, eq, gt, isNull, ne, type SQL } from "drizzle-orm";
import { systemDb, schema } from "@/db";
import { randomToken, sha256 } from "./crypto";
import { ELSEWHERE, PATH_HEADER } from "./elsewhere";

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

type Tx = Parameters<Parameters<ReturnType<typeof systemDb>["transaction"]>[0]>[0];
const S = schema.sessions;

/** The sessions of one login that are open now, leaving out one session or one browser. */
const openNow = (userId: string, except: SQL) => and(
  eq(S.userId, userId), isNull(S.revokedAt), isNull(S.pausedAt), gt(S.expiresAt, new Date()), eq(S.isFounderApproved, false), except,
);

/** Two computers pressing at the same moment take turns, so one login never ends up open on both. */
const lockLogin = (tx: Tx, userId: string) =>
  tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, userId)).for("update");

/**
 * Starts a session after a verified code. One login is open on one computer at a time (founder, 25 Dec 2026, over the
 * silent block of OD-17): while it is open elsewhere the new session waits, and /login/elsewhere asks whether to log
 * the other computer off. Nothing is ever refused, and going back and forth needs no new code. The browser is what
 * counts, so its tabs, its windows and the presents button in it are all one session.
 */
export async function startSession(user: { id: string; firmId: string }): Promise<{ elsewhere: boolean }> {
  const device = await deviceId();
  const meta = await requestMeta();
  const now = new Date();
  const token = randomToken(32);

  const elsewhere = await systemDb().transaction(async (tx) => {
    await lockLogin(tx, user.id);
    // The same browser signing in again: replace its old session.
    await tx.update(S).set({ revokedAt: now }).where(and(eq(S.userId, user.id), eq(S.deviceFingerprint, device), isNull(S.revokedAt)));
    const [other] = await tx.select({ id: S.id }).from(S).where(openNow(user.id, ne(S.deviceFingerprint, device))).limit(1);
    await tx.insert(S).values({
      userId: user.id, firmId: user.firmId, tokenHash: sha256(token), deviceFingerprint: device,
      ipAddress: meta.ip, geoLocation: meta.geo, userAgent: meta.userAgent,
      expiresAt: new Date(now.getTime() + SESSION_DAYS * DAY), pausedAt: other ? now : null,
    });
    await tx.update(schema.users).set({ lastLoginAt: now, status: "active" })
      .where(and(eq(schema.users.id, user.id), ne(schema.users.status, "revoked")));
    return !!other;
  });

  (await cookies()).set(SESSION_COOKIE, token, { ...cookieBase, maxAge: SESSION_DAYS * 86_400 });
  return { elsewhere };
}

type Row = { session: { id: string }; user: { id: string } };

/** The computer this login is open on, when it isn't this one. */
const otherOpen = cache(async (row: Row) => {
  const [other] = await systemDb().select({ userAgent: S.userAgent, geo: S.geoLocation }).from(S)
    .where(openNow(row.user.id, ne(S.id, row.session.id))).orderBy(desc(S.createdAt)).limit(1);
  return other ?? null;
});

/** Opens this session and sets every other one of the login waiting. False when this one was signed out or revoked meanwhile. */
async function openThis(row: Row): Promise<boolean> {
  return systemDb().transaction(async (tx) => {
    await lockLogin(tx, row.user.id);
    const now = new Date();
    const mine = await tx.update(S).set({ pausedAt: null }).where(and(eq(S.id, row.session.id), isNull(S.revokedAt), gt(S.expiresAt, now))).returning({ id: S.id });
    if (!mine.length) return false;
    await tx.update(S).set({ pausedAt: now }).where(openNow(row.user.id, ne(S.id, row.session.id)));
    return true;
  });
}

/** This browser's session, whether it is open or waits for another computer. */
const readSession = cache(async () => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const db = systemDb();
  const now = new Date();
  const [row] = await db
    .select({ session: S, user: schema.users, firm: schema.firms })
    .from(S)
    .innerJoin(schema.users, eq(schema.users.id, S.userId))
    .innerJoin(schema.firms, eq(schema.firms.id, S.firmId))
    .where(and(eq(S.tokenHash, sha256(token)), isNull(S.revokedAt), gt(S.expiresAt, now)))
    .limit(1);
  if (!row || row.user.status === "revoked") return null;
  if (row.session.pausedAt) {
    // The other computer signed out or its session ran out: nothing is open elsewhere any more, so this one just opens.
    if (await otherOpen(row)) return row;
    return (await openThis(row)) ? { ...row, session: { ...row.session, pausedAt: null } } : null;
  }

  // Sliding 30-day expiry, refreshed at most once a day.
  if (row.session.expiresAt.getTime() - now.getTime() < (SESSION_DAYS - 1) * DAY) {
    await db.update(S).set({ expiresAt: new Date(now.getTime() + SESSION_DAYS * DAY) }).where(eq(S.id, row.session.id));
  }
  return row;
});

/** The signed-in session, or null when there is none or when this login is open on another computer. */
export const getSession = cache(async () => {
  const row = await readSession();
  return row && !row.session.pausedAt ? row : null;
});

/** When this browser's session waits because the login is open elsewhere: who it is, and what is known of the other computer. */
export const getWaiting = cache(async () => {
  const row = await readSession();
  if (!row?.session.pausedAt) return null;
  const other = await otherOpen(row);
  return other && { user: row.user, other };
});

/** Logs the other computer off and opens this one, with no new code. False when this browser has no session to open. */
export async function continueHere(): Promise<boolean> {
  const row = await readSession();
  if (!row) return false;
  return row.session.pausedAt ? openThis(row) : true;
}

/** Where a person without an open session goes: to the question when the login is open elsewhere, otherwise to sign in. */
export async function signInPath(): Promise<string> {
  if (!(await getWaiting())) return "/login";
  const from = (await headers()).get(PATH_HEADER);
  return from && from !== "/app" && from.startsWith("/app") ? `${ELSEWHERE}?next=${encodeURIComponent(from)}` : ELSEWHERE;
}

export async function requireSession() {
  const s = await getSession();
  if (!s) redirect(await signInPath());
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
