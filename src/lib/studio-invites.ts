import "server-only";
import { and, desc, eq, isNull } from "drizzle-orm";
import { systemDb, schema } from "@/db";
import { randomToken } from "./crypto";
import { ROOT_DOMAIN } from "./hosts";

/**
 * Invitation links for new studios (founder, 30 Dec 2026): "I want to be able to just send a link to some beloved
 * colleagues of mine so they can set up their company for free", and "to invite also for free persons from their teams".
 * New studios stay closed to everyone else. One link starts one studio, on the free plan; nobody in it is a paid seat.
 * An invitation exists before any studio does, so it is read on the owner connection, like the rest of onboarding.
 */
export const FREE_PLAN = "free";
export const INVITE_CLOSED = "This invitation has already been used or was taken back. Ask the person who sent it for a new one.";
export const inviteUrl = (token: string) => `https://${ROOT_DOMAIN}/invite/${token}`;

type Tx = Parameters<Parameters<ReturnType<typeof systemDb>["transaction"]>[0]>[0];
export type FoundInvite = NonNullable<Awaited<ReturnType<typeof findInvite>>>;

/** The invitation with the person who started its studio, when somebody has. */
export async function findInvite(token: string) {
  if (!/^[A-Za-z0-9_-]{22}$/.test(token)) return null;
  const db = systemDb();
  const [invite] = await db.select().from(schema.studioInvites).where(eq(schema.studioInvites.token, token)).limit(1);
  if (!invite) return null;
  // The first person of the studio is the one who came through the link.
  const [starter] = invite.firmId
    ? await db.select({ id: schema.users.id, email: schema.users.email, lastLoginAt: schema.users.lastLoginAt }).from(schema.users)
      .where(eq(schema.users.firmId, invite.firmId)).orderBy(schema.users.createdAt).limit(1)
    : [];
  return { ...invite, starter: starter ?? null };
}

/** open: nobody has used it. started: the studio exists but its person never got in. used: they did. */
export function stateOf(i: FoundInvite | null): "open" | "started" | "used" | "gone" {
  if (!i || i.cancelledAt) return "gone";
  if (!i.usedAt) return "open";
  return i.starter && !i.starter.lastLoginAt ? "started" : "used";
}

/** Gives the link to this studio, once. False when somebody else was first or it was taken back. */
export async function claimInvite(tx: Tx, token: string, firmId: string) {
  const done = await tx.update(schema.studioInvites).set({ firmId, usedAt: new Date() }).where(and(
    eq(schema.studioInvites.token, token), isNull(schema.studioInvites.usedAt), isNull(schema.studioInvites.cancelledAt),
  )).returning({ id: schema.studioInvites.id });
  return done.length === 1;
}

/* All below are the founder's: the Platform page and its actions check isFounder before calling them. */

export const listInvites = () => systemDb().select().from(schema.studioInvites)
  .where(isNull(schema.studioInvites.cancelledAt)).orderBy(desc(schema.studioInvites.createdAt));

/** Invites this address, or returns the invitation it already has. "taken" when it belongs to a studio. */
export async function makeInvite(email: string) {
  const db = systemDb();
  if ((await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email)).limit(1)).length) return "taken" as const;
  const [waiting] = await db.select().from(schema.studioInvites).where(and(
    eq(schema.studioInvites.email, email), isNull(schema.studioInvites.usedAt), isNull(schema.studioInvites.cancelledAt),
  )).limit(1);
  if (waiting) return waiting;
  const [made] = await db.insert(schema.studioInvites).values({ label: email, email, token: randomToken(16) }).returning();
  return made;
}

/** An invitation nobody has used yet, to send again. */
export async function waitingInvite(id: string) {
  const [i] = await systemDb().select().from(schema.studioInvites).where(and(
    eq(schema.studioInvites.id, id), isNull(schema.studioInvites.usedAt), isNull(schema.studioInvites.cancelledAt),
  )).limit(1);
  return i ?? null;
}

export const noteEmailed = (id: string) => systemDb().update(schema.studioInvites).set({ emailedAt: new Date() }).where(eq(schema.studioInvites.id, id));

/** Only a link nobody has used can be taken back. */
export async function takeBackInvite(id: string) {
  await systemDb().update(schema.studioInvites).set({ cancelledAt: new Date() })
    .where(and(eq(schema.studioInvites.id, id), isNull(schema.studioInvites.usedAt)));
}
