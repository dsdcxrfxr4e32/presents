import "server-only";
import { and, count, eq, gt, isNull, min, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { schema, withTenantContext } from "@/db";

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

/**
 * Spec 7.5: the AI features are rate limited. Every AI reading is written to ai_requests, which also feeds the
 * platform usage summary. One person can start AI_PER_PERSON_HOUR readings in any hour, across every AI feature;
 * supplier emails read automatically share AI_AUTOMATIC_PER_STUDIO_HOUR per studio, and the rest wait in the Inbox
 * Triage for a person. Counted in the database, like the sign-in code limits, so no other service is needed.
 */
export const AI_PER_PERSON_HOUR = 100;
export const AI_AUTOMATIC_PER_STUDIO_HOUR = 50;
const HOUR = 3_600_000;

export type AiFeature = "capture_link" | "capture_screenshot" | "capture_pictures" | "quote_file" | "quote_email" | "alternatives_search" | "alternatives_accept";

/**
 * Takes one AI reading for this person, or for the studio's automatic email reading when userId is null.
 * Returns null when it may go ahead (and records it), else the minutes until the oldest reading of the hour expires.
 */
export async function takeAiTurn(tx: Tx, firmId: string, userId: string | null, feature: AiFeature): Promise<number | null> {
  const R = schema.aiRequests;
  // One at a time per person (or per studio for automatic reading), so two quick clicks can't both pass at the limit.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`ai:${userId ?? firmId}`}, 0))`);
  const [{ n, first }] = await tx.select({ n: count(), first: min(R.createdAt) }).from(R)
    .where(and(userId ? eq(R.userId, userId) : isNull(R.userId), gt(R.createdAt, new Date(Date.now() - HOUR))));
  if (n >= (userId ? AI_PER_PERSON_HOUR : AI_AUTOMATIC_PER_STUDIO_HOUR)) {
    return Math.max(1, Math.ceil(((first?.getTime() ?? Date.now()) + HOUR - Date.now()) / 60_000));
  }
  await tx.insert(R).values({ id: uuidv7(), firmId, userId, feature });
  return null;
}

/** takeAiTurn in a transaction of its own. */
export function aiTurn(firmId: string, userId: string | null, feature: AiFeature): Promise<number | null> {
  return withTenantContext(firmId, (tx) => takeAiTurn(tx, firmId, userId, feature));
}

export const inMinutes = (m: number) => (m <= 1 ? "in about a minute" : `in about ${m} minutes`);

/** What a person is told when they have used up the hour's AI readings. */
export const aiLimitText = (minutes: number) =>
  `You have reached the limit of ${AI_PER_PERSON_HOUR} AI readings an hour. You can use the AI again ${inMinutes(minutes)}.`;
