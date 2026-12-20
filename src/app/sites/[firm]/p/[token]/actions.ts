"use server";
import { headers } from "next/headers";
import { and, count, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { approveIntoBoq, removeFromDraft } from "@/lib/boq";
import { firmSlugFromHost } from "@/lib/hosts";
import { notifyTeam } from "@/lib/notifications";
import { resolveShareToken, TOKEN_RE, type ClientComment, type SharedPresentation } from "@/lib/presentations";

/**
 * What a client may do on a live presentation link (spec 5.6): answer each product and leave notes, then send
 * their choices once. Every call proves itself with the share token on the studio's own subdomain; nothing
 * here reads or returns supplier, trade price, source link, designer notes or any other presentation.
 */

export type ClientFail = { ok: false; error: string; closed?: boolean };
export type ClientResult = { ok: true } | ClientFail;

const CLOSED: ClientFail = { ok: false, error: "This presentation is closed, so it can't take new answers.", closed: true };
const FAILED: ClientFail = { ok: false, error: "That didn't save. Check your connection and try again." };
const GONE: ClientFail = { ok: false, error: "That piece is no longer part of this presentation." };
const NOTE_LIMIT = 500;

async function openLink(token: unknown): Promise<SharedPresentation | ClientFail> {
  if (typeof token !== "string" || !TOKEN_RE.test(token)) return CLOSED;
  const slug = firmSlugFromHost((await headers()).get("host"));
  const p = await resolveShareToken(token, slug);
  return p && p.state === "live" ? p : CLOSED;
}

const answerUrl = (p: SharedPresentation) => `/app/projects/${p.projectId}/presentations/${p.id}`;

async function itemOf(tx: Parameters<Parameters<typeof withTenantContext>[1]>[0], p: SharedPresentation, itemId: string) {
  const t = schema.presentationItems;
  const [item] = await tx.select({ id: t.id, linkId: t.projectLinkId, cardId: t.productCardId, title: t.frozenTitle, decision: t.clientDecision })
    .from(t).where(and(eq(t.id, itemId), eq(t.presentationId, p.id))).limit(1);
  return item ?? null;
}

/** A client clicks a few times a minute; hundreds of changes in ten minutes is a script, not a person. */
async function tooBusy(tx: Parameters<Parameters<typeof withTenantContext>[1]>[0], p: SharedPresentation) {
  const l = schema.cardActivityLogs;
  const [{ n }] = await tx.select({ n: count() }).from(l)
    .where(and(eq(l.firmId, p.firmId), eq(l.projectId, p.projectId), eq(l.actorType, "client"), gt(l.createdAt, new Date(Date.now() - 10 * 60_000))));
  return n >= 300;
}
const BUSY: ClientFail = { ok: false, error: "That's a lot of changes at once. Wait a minute, then try again." };

const DecideInput = z.object({ token: z.string(), itemId: z.string().uuid(), decision: z.enum(["approved", "rejected", "pending"]) });

/** Approve, decline, or take an answer back. Approving one product never declines another (spec 4.7). */
export async function decide(input: z.input<typeof DecideInput>): Promise<ClientResult> {
  const d = DecideInput.safeParse(input);
  if (!d.success) return FAILED;
  const p = await openLink(d.data.token);
  if (!("id" in p)) return p;
  const next = d.data.decision;
  try {
    return await withTenantContext(p.firmId, async (tx): Promise<ClientResult> => {
      const item = await itemOf(tx, p, d.data.itemId);
      if (!item) return GONE;
      if (item.decision === next) return { ok: true };
      if (await tooBusy(tx, p)) return BUSY;
      await tx.update(schema.presentationItems).set({ clientDecision: next, decidedAt: next === "pending" ? null : new Date() })
        .where(eq(schema.presentationItems.id, item.id));

      // The project's product follows the client's latest answer (spec 4.7 step 3); a substituted one stays as it is.
      const [link] = await tx.select({ status: schema.projectLinks.linkStatus }).from(schema.projectLinks)
        .where(eq(schema.projectLinks.id, item.linkId)).limit(1);
      let boq: Record<string, number> = {};
      if (link && link.status !== "substituted") {
        let status: "approved" | "rejected" | "active" | "dump";
        if (next === "pending") {
          const [{ n }] = await tx.select({ n: count() }).from(schema.projectLinkZones).where(eq(schema.projectLinkZones.projectLinkId, item.linkId));
          status = n > 0 ? "active" : "dump";
        } else status = next;
        if (status !== link.status) {
          await tx.update(schema.projectLinks).set({ linkStatus: status, updatedAt: new Date() }).where(eq(schema.projectLinks.id, item.linkId));
        }
        // Approving puts the product on the draft BOQ; taking an approval back takes it off the draft (spec 3.6.1).
        // An archived project's BOQ doesn't change.
        const [project] = await tx.select({ status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.id, p.projectId)).limit(1);
        if (project && project.status !== "completed") {
          if (next === "approved") {
            const v = await approveIntoBoq(tx, { firmId: p.firmId, userId: p.createdBy, label: "Client", kind: "client" }, p.projectId, item.linkId);
            if (v) boq = { boq: v };
          } else if (item.decision === "approved") {
            const v = await removeFromDraft(tx, p.projectId, item.linkId);
            if (v) boq = { boqRemoved: v };
          }
        }
      }

      await tx.insert(schema.cardActivityLogs).values({
        firmId: p.firmId, productCardId: item.cardId, projectId: p.projectId, eventType: next === "pending" ? "updated" : next,
        actorType: "client", actorUserId: null, actorLabel: "Client",
        metadata: next === "pending" ? { presentation: p.title, clientCleared: true, ...boq } : { presentation: p.title, ...boq },
      });
      await notifyTeam(tx, {
        firmId: p.firmId, projectId: p.projectId, createdBy: p.createdBy, body: p.title, actionUrl: answerUrl(p),
        eventKey: next === "approved" ? "presentation.item_approved" : next === "rejected" ? "presentation.item_rejected" : "presentation.item_cleared",
        title: next === "approved" ? `Client approved ${item.title}` : next === "rejected" ? `Client declined ${item.title}` : `Client took back their answer on ${item.title}`,
      });
      return { ok: true };
    });
  } catch (e) {
    console.error("presentation: answer failed", e);
    return FAILED;
  }
}

const NoteInput = z.object({ token: z.string(), itemId: z.string().uuid(), body: z.string().trim().min(1).max(2000), author: z.string().trim().max(80) });

/** A client note goes on the product card for the whole studio to see (OD-14), tied to this presentation. */
export async function addNote(input: z.input<typeof NoteInput>): Promise<{ ok: true; comment: ClientComment } | ClientFail> {
  const d = NoteInput.safeParse(input);
  if (!d.success) return { ok: false, error: "Write a note of up to 2,000 characters." };
  const p = await openLink(d.data.token);
  if (!("id" in p)) return p;
  const author = d.data.author || "Client";
  try {
    return await withTenantContext(p.firmId, async (tx) => {
      const item = await itemOf(tx, p, d.data.itemId);
      if (!item) return GONE;
      const c = schema.cardClientComments;
      const [{ n }] = await tx.select({ n: count() }).from(c).where(eq(c.presentationId, p.id));
      if (n >= NOTE_LIMIT) return { ok: false, error: "This presentation can't take more notes. Please contact the studio directly." } as const;
      const [row] = await tx.insert(c).values({
        firmId: p.firmId, productCardId: item.cardId, projectId: p.projectId, presentationId: p.id, presentationItemId: item.id,
        clientAuthorLabel: author, body: d.data.body,
      }).returning({ id: c.id, createdAt: c.createdAt });
      await notifyTeam(tx, {
        firmId: p.firmId, projectId: p.projectId, createdBy: p.createdBy, eventKey: "presentation.client_commented", actionUrl: answerUrl(p),
        title: `${author} left a note on ${item.title}`, body: d.data.body.slice(0, 280),
      });
      return { ok: true, comment: { id: row.id, itemId: item.id, author, body: d.data.body, createdAt: row.createdAt.toISOString() } } as const;
    });
  } catch (e) {
    console.error("presentation: note failed", e);
    return FAILED;
  }
}

/** One-time send (OD-04): the answers become final and the link closes for good. */
export async function sendChoices(input: { token: string }): Promise<ClientResult> {
  const p = await openLink(input?.token);
  if (!("id" in p)) return p;
  try {
    return await withTenantContext(p.firmId, async (tx): Promise<ClientResult> => {
      const t = schema.presentations;
      const done = await tx.update(t).set({ submittedAt: new Date(), isLockedBySubmission: true })
        .where(and(eq(t.id, p.id), isNull(t.submittedAt), eq(t.isLinkActive, true))).returning({ id: t.id });
      if (!done.length) return CLOSED;
      const tally = await tx.select({ decision: schema.presentationItems.clientDecision, n: count() }).from(schema.presentationItems)
        .where(eq(schema.presentationItems.presentationId, p.id)).groupBy(schema.presentationItems.clientDecision);
      const n = (k: string) => tally.find((x) => x.decision === k)?.n ?? 0;
      await notifyTeam(tx, {
        firmId: p.firmId, projectId: p.projectId, createdBy: p.createdBy, eventKey: "presentation.submitted", actionUrl: answerUrl(p),
        title: `Client sent their choices for ${p.description}`,
        body: `${n("approved")} approved, ${n("rejected")} declined, ${n("pending")} without an answer`,
      });
      return { ok: true };
    });
  } catch (e) {
    console.error("presentation: send failed", e);
    return FAILED;
  }
}
