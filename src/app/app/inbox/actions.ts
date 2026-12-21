"use server";
import { redirect } from "next/navigation";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { readEmailIntoQuote } from "@/lib/inbound";
import { requireSession } from "@/lib/session";

const UUID = z.string().uuid();

/**
 * The Inbox Triage's steps for one reply: say which quote request it answers and let the AI read it into a quote,
 * read it again, set it aside, or put it back.
 */
export async function readReplyAction(form: FormData) {
  const s = await requireSession();
  const perms = await getPermissions(s);
  const eid = String(form.get("emailId") ?? ""), rfqId = String(form.get("rfqId") ?? "");
  if (!UUID.safeParse(eid).success) redirect("/app/inbox");
  const back = `/app/inbox/${eid}`;
  if (!perms.quotes.canCreate) redirect(`${back}?error=permission`);
  if (!UUID.safeParse(rfqId).success) redirect(`${back}?error=no_request`);
  const ie = schema.inboundEmails;
  const set = await withTenantContext(s.firm.id, async (tx) => {
    const [r] = await tx.select({ projectId: schema.rfqs.projectId, supplierId: schema.rfqs.supplierId }).from(schema.rfqs).where(eq(schema.rfqs.id, rfqId)).limit(1);
    if (!r) return "missing" as const;
    const [row] = await tx.update(ie).set({ rfqId, projectId: r.projectId, supplierId: r.supplierId, matchStatus: "matched", readError: null })
      .where(and(eq(ie.id, eid), inArray(ie.matchStatus, ["unmatched_needs_triage", "matched"]))).returning({ id: ie.id });
    return row ? "ok" as const : "decided" as const;
  });
  if (set !== "ok") redirect(`${back}?error=${set}`);
  const out = await readEmailIntoQuote(s.firm.id, eid, { by: s.user.id });
  redirect(out.ok ? `/app/projects/${out.projectId}/quotes/${out.quoteId}?ok=from_email` : `${back}?error=${out.code}`);
}

export async function setAsideAction(form: FormData) {
  const s = await requireSession();
  const perms = await getPermissions(s);
  const eid = String(form.get("emailId") ?? "");
  if (!UUID.safeParse(eid).success) redirect("/app/inbox");
  if (!perms.quotes.canCreate && !perms.quotes.canEdit) redirect(`/app/inbox/${eid}?error=permission`);
  const ie = schema.inboundEmails;
  const ok = await withTenantContext(s.firm.id, async (tx) => (await tx.update(ie).set({ matchStatus: "ignored", handledBy: s.user.id, handledAt: new Date() })
    .where(and(eq(ie.id, eid), inArray(ie.matchStatus, ["unmatched_needs_triage", "matched"]))).returning({ id: ie.id })).length > 0);
  redirect(ok ? "/app/inbox?ok=aside" : `/app/inbox/${eid}?error=decided`);
}

export async function putBackAction(form: FormData) {
  const s = await requireSession();
  const perms = await getPermissions(s);
  const eid = String(form.get("emailId") ?? "");
  if (!UUID.safeParse(eid).success) redirect("/app/inbox");
  if (!perms.quotes.canCreate && !perms.quotes.canEdit) redirect(`/app/inbox/${eid}?error=permission`);
  const ie = schema.inboundEmails;
  // Back to sort: nothing reads it again by itself; a person chooses its request and reads it.
  const ok = await withTenantContext(s.firm.id, async (tx) => (await tx.update(ie).set({ matchStatus: "unmatched_needs_triage", handledBy: null, handledAt: null })
    .where(and(eq(ie.id, eid), eq(ie.matchStatus, "ignored"))).returning({ id: ie.id })).length > 0);
  redirect(ok ? `/app/inbox/${eid}?ok=back` : `/app/inbox/${eid}?error=decided`);
}
