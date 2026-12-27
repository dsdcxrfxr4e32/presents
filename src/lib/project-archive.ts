import "server-only";
import { and, count, desc, eq, inArray } from "drizzle-orm";
import { schema, type withTenantContext } from "@/db";
import { logCard } from "./cards";
import type { requireSession } from "./session";

type Session = Awaited<ReturnType<typeof requireSession>>;
type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

/**
 * The project archive (spec 6.7, 3.3.8, 3.6.3): products the client declined, products replaced on the BOQ,
 * and products the studio set aside while narrowing down its research.
 * They leave the board, the presentations and the quote requests, and are never deleted.
 */
export const ARCHIVED_LINK = ["rejected", "substituted", "set_aside"] as const;
/** Products still in play in the project: on the board, presentable, requestable, addable to the BOQ. */
export const LIVE_LINK = ["dump", "active", "approved"] as const;

export type ArchiveErrorCode = "archived" | "missing" | "card_archived";
export class ArchiveRefused extends Error {
  constructor(public code: ArchiveErrorCode) { super(code); }
}

export const ARCHIVE_ERRORS: Record<ArchiveErrorCode | "permission", string> = {
  permission: "You don't have permission to do that. Ask your studio admin.",
  archived: "This project is completed, so it's read-only.",
  missing: "That product isn't in this project's archive any more.",
  card_archived: "It's in the Library Archive. Restore it to the library first, then put it back.",
};

/** The archived product of this project, locked for the change. */
async function archivedLink(tx: Tx, projectId: string, linkId: string) {
  const L = schema.projectLinks;
  const [link] = await tx.select({ id: L.id, status: L.linkStatus, cardId: L.productCardId, title: L.snapshotTitle })
    .from(L).where(and(eq(L.id, linkId), eq(L.projectId, projectId), inArray(L.linkStatus, [...ARCHIVED_LINK]))).for("update").limit(1);
  if (!link) throw new ArchiveRefused("missing");
  return link;
}

/**
 * Brings a declined or replaced product back into play. It returns to its areas on the board (or to the tray when it
 * has none); a replaced product the client had approved comes back approved. The BOQ doesn't change.
 */
export async function putBackOnBoard(tx: Tx, s: Session, projectId: string, linkId: string) {
  const [p] = await tx.select({ status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
  if (!p) throw new ArchiveRefused("missing");
  if (p.status === "completed") throw new ArchiveRefused("archived");
  const link = await archivedLink(tx, projectId, linkId);
  const [card] = await tx.select({ status: schema.productCards.status }).from(schema.productCards).where(eq(schema.productCards.id, link.cardId)).limit(1);
  if (card?.status === "archived") throw new ArchiveRefused("card_archived");

  let next: (typeof LIVE_LINK)[number] | null = null;
  if (link.status === "substituted") {
    const [last] = await tx.select({ decision: schema.presentationItems.clientDecision }).from(schema.presentationItems)
      .where(and(eq(schema.presentationItems.projectLinkId, link.id), inArray(schema.presentationItems.clientDecision, ["approved", "rejected"])))
      .orderBy(desc(schema.presentationItems.decidedAt)).limit(1);
    if (last?.decision === "approved") next = "approved";
  }
  if (!next) {
    const [{ n }] = await tx.select({ n: count() }).from(schema.projectLinkZones).where(eq(schema.projectLinkZones.projectLinkId, link.id));
    next = n > 0 ? "active" : "dump";
  }
  await tx.update(schema.projectLinks).set({ linkStatus: next, substitutedByLinkId: null, updatedAt: new Date() })
    .where(eq(schema.projectLinks.id, link.id));
  await logCard(tx, s, link.cardId, "restored", projectId, { putBack: true, from: link.status });
  return { title: link.title, status: next };
}

/**
 * Spec 3.3.8: files the product's master card in the studio's office archive, where it stays searchable and can be
 * restored for future projects. The studio-wide card changes; this project's record of it doesn't.
 */
export async function moveToOfficeArchive(tx: Tx, s: Session, projectId: string, linkId: string) {
  const link = await archivedLink(tx, projectId, linkId);
  const C = schema.productCards;
  const [card] = await tx.select({ status: C.status }).from(C).where(eq(C.id, link.cardId)).for("update").limit(1);
  if (!card) throw new ArchiveRefused("missing");
  if (card.status === "archived") return { title: link.title, already: true };
  await tx.update(C).set({ status: "archived", archivedAt: new Date(), archivedBy: s.user.id, updatedAt: new Date() }).where(eq(C.id, link.cardId));
  await logCard(tx, s, link.cardId, "archived", projectId, { fromProject: true });
  return { title: link.title, already: false };
}

/**
 * The studio takes a product off the board. It goes to the project archive: as "declined by the client" when the
 * client's newest answer on it is a no, otherwise as set aside by the studio. A product the studio approved stays.
 * Returns what happened, so the caller can word its answer.
 */
export async function setAsideLink(tx: Tx, s: Session, projectId: string, linkId: string): Promise<"set_aside" | "rejected" | "approved" | "missing"> {
  const L = schema.projectLinks;
  const [link] = await tx.select({ id: L.id, cardId: L.productCardId, status: L.linkStatus }).from(L)
    .where(and(eq(L.id, linkId), eq(L.projectId, projectId))).limit(1);
  if (!link) return "missing";
  if (link.status === "approved") return "approved";
  if (link.status !== "dump" && link.status !== "active") return "missing";
  const F = schema.itemFlags;
  const [flag] = await tx.select({ kind: F.kind }).from(F).where(eq(F.projectLinkId, linkId)).orderBy(desc(F.createdAt), desc(F.id)).limit(1);
  const next = flag?.kind === "client_no" ? "rejected" as const : "set_aside" as const;
  await tx.update(L).set({ linkStatus: next, updatedAt: new Date() }).where(eq(L.id, linkId));
  await logCard(tx, s, link.cardId, "updated", projectId, { setAside: true, ...(next === "rejected" ? { afterClientNo: true } : {}) });
  return next;
}
