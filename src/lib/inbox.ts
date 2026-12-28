import "server-only";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import type { ReadErrorCode } from "./inbound";

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

/** How long a reply can be "reading" before the Inbox Triage offers to read it again. */
export const READING_MINUTES = 10;

export type ReplyState = "reading" | "unread" | "failed" | "needs_request" | "processed" | "aside";

/** Where a reply stands, as the Inbox Triage shows it. */
export function replyState(r: { status: string; readError: string | null; rfqId: string | null; receivedAt: Date }, now = Date.now()): ReplyState {
  if (r.status === "processed") return "processed";
  if (r.status === "ignored") return "aside";
  if (r.readError) return r.readError === "no_request" ? "needs_request" : r.readError === "limit" ? "unread" : "failed";
  if (r.status === "matched" && r.rfqId) return now - r.receivedAt.getTime() < READING_MINUTES * 60_000 ? "reading" : "unread";
  return "needs_request";
}

export const REPLY_STATE: Record<ReplyState, { label: string; pill: string }> = {
  reading: { label: "Reading", pill: "pill pill-neutral" },
  unread: { label: "Not read yet", pill: "pill pill-yellow" },
  failed: { label: "Couldn't read", pill: "pill pill-yellow" },
  needs_request: { label: "Not matched", pill: "pill pill-yellow" },
  processed: { label: "Turned into a quotation", pill: "pill pill-green" },
  aside: { label: "Set aside", pill: "pill pill-neutral" },
};

export const errorCode = (v: string | null): ReadErrorCode | null =>
  v === "no_prices" || v === "too_big" || v === "failed" || v === "project_closed" || v === "no_request" || v === "limit" ? v : null;

/** Replies waiting for a person: not yet a quote and not set aside. */
export const toSort = () => inArray(schema.inboundEmails.matchStatus, ["unmatched_needs_triage", "matched"]);

export async function repliesToSortCount(tx: Tx) {
  const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.inboundEmails).where(toSort());
  return row?.n ?? 0;
}

/** Quotes waiting for review in active projects, with how many values the AI marked to check. */
export async function quotesToReview(tx: Tx, limit = 100) {
  const q = schema.quotes;
  return tx.select({
    id: q.id, projectId: q.projectId, number: q.quoteNumber, date: q.quoteDate, source: q.sourceChannel, updatedAt: q.updatedAt,
    supplier: schema.suppliers.name, code: schema.projects.projectCode, project: schema.projects.name,
    lines: sql<number>`(select count(*)::int from quote_lines ql where ql.quote_id = ${q.id})`,
    marks: sql<number>`((select count(*)::int from jsonb_each(${q.aiNeedsCheckFields}) e where e.value = 'true'::jsonb)
      + (select count(*)::int from quote_lines ql, jsonb_each(ql.ai_needs_check_fields) e where ql.quote_id = ${q.id} and e.value = 'true'::jsonb))`,
  }).from(q).innerJoin(schema.suppliers, eq(schema.suppliers.id, q.supplierId)).innerJoin(schema.projects, eq(schema.projects.id, q.projectId))
    .where(and(eq(q.status, "draft_ai_review"), eq(schema.projects.status, "active"))).orderBy(desc(q.updatedAt)).limit(limit);
}
