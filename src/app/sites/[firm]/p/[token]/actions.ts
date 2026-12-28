"use server";
import { headers } from "next/headers";
import { and, count, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { firmSlugFromHost } from "@/lib/hosts";
import { notifyTeam } from "@/lib/notifications";
import { ANSWER_KIND } from "@/lib/item-steps";
import { resolveShareToken, type ClientComment, type SharedPresentation } from "@/lib/presentations";
import { isShareKey } from "@/lib/share-key";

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
  if (!isShareKey(token)) return CLOSED;
  const slug = firmSlugFromHost((await headers()).get("host"));
  const p = await resolveShareToken(token, slug);
  return p && p.state === "live" ? p : CLOSED;
}

const answerUrl = (p: SharedPresentation) => `/app/projects/${p.projectId}/presentations/${p.id}`;

async function itemOf(tx: Parameters<Parameters<typeof withTenantContext>[1]>[0], p: SharedPresentation, itemId: string) {
  const t = schema.presentationItems;
  const [item] = await tx.select({ id: t.id, linkId: t.projectLinkId, cardId: t.productCardId, title: t.frozenTitle, decision: t.clientDecision, remark: t.clientRemark })
    .from(t).where(and(eq(t.id, itemId), eq(t.presentationId, p.id))).limit(1);
  return item ?? null;
}

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];
/**
 * Founder, 28 Dec 2026 ("One notice per client link"): a client who answers fifty products rings the bell once. The
 * one notice says where the answers stand and what the newest one was, and is brought up to date with each answer.
 */
async function tell(tx: Tx, p: SharedPresentation, eventKey: string, last: string, sent = false) {
  const t = schema.presentationItems;
  const tally = await tx.select({ decision: t.clientDecision, remark: t.clientRemark, n: count() }).from(t).where(eq(t.presentationId, p.id)).groupBy(t.clientDecision, t.clientRemark);
  const n = (k: string) => tally.filter((x) => (x.decision === "pending" ? (x.remark ? "changes" : "pending") : x.decision) === k).reduce((a, x) => a + x.n, 0);
  const [{ notes }] = await tx.select({ notes: count() }).from(schema.cardClientComments).where(eq(schema.cardClientComments.presentationId, p.id));
  const parts = [`${n("approved")} yes`, `${n("rejected")} no`, n("changes") ? `${n("changes")} unsure` : null, notes ? `${notes} ${notes === 1 ? "note" : "notes"}` : null, `${n("pending")} without an answer`];
  await notifyTeam(tx, {
    firmId: p.firmId, projectId: p.projectId, createdBy: p.createdBy, eventKey, actionUrl: answerUrl(p), oneFor: "presentation.",
    title: sent ? `Client sent their answers for ${p.description}` : `Client is answering ${p.description}`,
    body: `${parts.filter(Boolean).join(", ")}. ${last}`.slice(0, 400),
  });
}

/** A client clicks a few times a minute; hundreds of changes in ten minutes is a script, not a person. */
async function tooBusy(tx: Parameters<Parameters<typeof withTenantContext>[1]>[0], p: SharedPresentation) {
  const l = schema.cardActivityLogs;
  const [{ n }] = await tx.select({ n: count() }).from(l)
    .where(and(eq(l.firmId, p.firmId), eq(l.projectId, p.projectId), eq(l.actorType, "client"), gt(l.createdAt, new Date(Date.now() - 10 * 60_000))));
  return n >= 300;
}
const BUSY: ClientFail = { ok: false, error: "That's a lot of changes at once. Wait a minute, then try again." };

const DecideInput = z.object({
  token: z.string(), itemId: z.string().uuid(), decision: z.enum(["approved", "rejected", "pending"]),
  /** A remark that is neither yes nor no; it travels with decision "pending". */
  remark: z.enum(["price", "cheaper"]).nullish(),
});

/**
 * One answer per piece, in the words clients use (founder, 22 Dec 2026): let's get this, I like it but the price,
 * something similar but cheaper, or no. Or take the answer back. A yes to one product never says no to another (spec 4.7).
 */
export async function decide(input: z.input<typeof DecideInput>): Promise<ClientResult> {
  const d = DecideInput.safeParse(input);
  if (!d.success) return FAILED;
  const p = await openLink(d.data.token);
  if (!("id" in p)) return p;
  const next = d.data.decision;
  const remark = next === "pending" ? d.data.remark ?? null : null;
  const answer = next === "approved" ? "yes" as const : next === "rejected" ? "no" as const : remark;
  try {
    return await withTenantContext(p.firmId, async (tx): Promise<ClientResult> => {
      const item = await itemOf(tx, p, d.data.itemId);
      if (!item) return GONE;
      if (item.decision === next && (item.remark ?? null) === remark) return { ok: true };
      if (await tooBusy(tx, p)) return BUSY;
      await tx.update(schema.presentationItems).set({ clientDecision: next, clientRemark: remark, decidedAt: answer ? new Date() : null })
        .where(eq(schema.presentationItems.id, item.id));

      // The answer is a flag on the product (founder, 22 Dec 2026): it never moves the product by itself. The studio
      // sees it on the board and decides what follows. Taking an answer back takes this link's flag away.
      const F = schema.itemFlags;
      await tx.delete(F).where(and(eq(F.projectLinkId, item.linkId), eq(F.presentationId, p.id)));
      if (answer) {
        await tx.insert(F).values({
          firmId: p.firmId, projectId: p.projectId, projectLinkId: item.linkId, kind: ANSWER_KIND[answer],
          via: "link", presentationId: p.id, actorUserId: null, actorLabel: "Client",
        });
      }

      await tx.insert(schema.cardActivityLogs).values({
        firmId: p.firmId, productCardId: item.cardId, projectId: p.projectId, eventType: next === "pending" ? "updated" : next,
        actorType: "client", actorUserId: null, actorLabel: "Client",
        metadata: !answer ? { presentation: p.title, clientCleared: true } : remark ? { presentation: p.title, clientRemark: remark } : { presentation: p.title, flag: true },
      });
      await tell(tx, p,
        next === "approved" ? "presentation.item_approved" : next === "rejected" ? "presentation.item_rejected" : remark ? "presentation.client_commented" : "presentation.item_cleared",
        answer === "yes" ? `Newest: yes to ${item.title}.` : answer === "no" ? `Newest: no to ${item.title}.`
          : answer ? `Newest: unsure about ${item.title}.` : `Newest: took back the answer on ${item.title}.`);
      return { ok: true };
    });
  } catch (e) {
    console.error("presentation: answer failed", e);
    return FAILED;
  }
}

const NoteInput = z.object({
  token: z.string(), itemId: z.string().uuid(), body: z.string().trim().min(1).max(2000), author: z.string().trim().max(80),
  /** The note being typed: saving again writes over it instead of adding another (founder, 28 Dec 2026: "Save the note as they type"). */
  noteId: z.string().uuid().optional(),
});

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
      if (d.data.noteId) {
        // Only a note of this link and this piece, written in the last day, is typed over.
        const [mine] = await tx.update(c).set({ body: d.data.body, clientAuthorLabel: author })
          .where(and(eq(c.id, d.data.noteId), eq(c.presentationId, p.id), eq(c.presentationItemId, item.id), gt(c.createdAt, new Date(Date.now() - 86_400_000))))
          .returning({ id: c.id, createdAt: c.createdAt });
        if (mine) return { ok: true, comment: { id: mine.id, itemId: item.id, author, body: d.data.body, createdAt: mine.createdAt.toISOString() } } as const;
      }
      const [{ n }] = await tx.select({ n: count() }).from(c).where(eq(c.presentationId, p.id));
      if (n >= NOTE_LIMIT) return { ok: false, error: "This presentation can't take more notes. Please contact the studio directly." } as const;
      const [row] = await tx.insert(c).values({
        firmId: p.firmId, productCardId: item.cardId, projectId: p.projectId, presentationId: p.id, presentationItemId: item.id,
        clientAuthorLabel: author, body: d.data.body,
      }).returning({ id: c.id, createdAt: c.createdAt });
      await tell(tx, p, "presentation.client_commented", `Newest: a note on ${item.title}, "${d.data.body.slice(0, 160)}".`);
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
      await tell(tx, p, "presentation.submitted", "The link is now closed.", true);
      return { ok: true };
    });
  } catch (e) {
    console.error("presentation: send failed", e);
    return FAILED;
  }
}
