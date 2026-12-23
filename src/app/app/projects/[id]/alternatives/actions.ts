"use server";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, count, desc, eq, gt, inArray } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { can } from "@/lib/access";
import { AcceptRefused, acceptCandidate, copyPhotos } from "@/lib/alternatives/accept";
import { criteriaFor, readProposal, runTray } from "@/lib/alternatives/search";
import { SEARCHES_PER_HOUR, SEARCH_STALE_MS, emptyRun, type CandidateDraft, type TrayJson } from "@/lib/alternatives/types";
import { LIVE_LINK } from "@/lib/project-archive";
import { requireSession } from "@/lib/session";
import { FIND_ALTERNATIVES } from "@/lib/features";
import { removeStored } from "@/lib/storage";
import { aiTurn, takeAiTurn } from "@/lib/ai-limits";

/**
 * Spec 4.4: Find Alternatives. Starting a search needs capture create ("Run AI Alternatives"), accepting a
 * proposal needs capture approve ("Accept AI alternative candidates into project"), both on an open project.
 */

const ID = z.string().uuid();
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
/** Where the tray's close button leads: only a path inside the workspace. */
const safeBack = (v: string) => (/^\/app\/[A-Za-z0-9/_\-?=&.%]*$/.test(v) && !v.includes("//") ? v : "");
const trayUrl = (projectId: string, trayId: string, back: string, extra: string) =>
  `/app/projects/${projectId}/alternatives/${trayId}?${back ? `back=${encodeURIComponent(back)}&` : ""}${extra}`;
const REUSE_MS = 24 * 3_600_000;

/** While the feature is switched off (src/lib/features.ts) nothing here runs: the person goes back to the project. */
function unlessOff(form: FormData) {
  if (FIND_ALTERNATIVES) return;
  const id = str(form, "projectId");
  redirect(ID.safeParse(id).success ? `/app/projects/${id}/board` : "/app");
}

export async function findAlternatives(form: FormData) {
  unlessOff(form);
  const s = await requireSession();
  const projectId = str(form, "projectId"), linkId = str(form, "linkId"), back = safeBack(str(form, "back"));
  const again = ID.safeParse(str(form, "again")).success ? str(form, "again") : null;
  if (!ID.safeParse(projectId).success || !ID.safeParse(linkId).success) redirect("/app");
  const refuse = (code: string): never => redirect(`/app/projects/${projectId}/alternatives?error=${code}${back ? `&back=${encodeURIComponent(back)}` : ""}`);
  if (!(await can(s, "capture", "canCreate"))) refuse("permission");

  const r = await withTenantContext(s.firm.id, async (tx) => {
    const [p] = await tx.select({ status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
    if (!p) return { error: "missing" } as const;
    if (p.status === "completed") return { error: "archived" } as const;
    const [row] = await tx.select({ link: schema.projectLinks, card: schema.productCards, group: schema.selectionGroups.name })
      .from(schema.projectLinks).innerJoin(schema.productCards, eq(schema.productCards.id, schema.projectLinks.productCardId))
      .innerJoin(schema.selectionGroups, eq(schema.selectionGroups.id, schema.productCards.selectionGroupId))
      .where(and(eq(schema.projectLinks.id, linkId), eq(schema.projectLinks.projectId, projectId))).limit(1);
    if (!row || !(LIVE_LINK as readonly string[]).includes(row.link.linkStatus)) return { error: "product" } as const;

    const T = schema.aiAlternativeTrays;
    if (again) {
      await tx.update(T).set({ status: "closed" }).where(and(eq(T.id, again), eq(T.sourceProjectLinkId, linkId)));
    } else {
      // Asking again for the same product reopens the tray from earlier today instead of paying for a new search.
      const [open] = await tx.select({ id: T.id, status: T.status, createdAt: T.createdAt }).from(T)
        .where(and(eq(T.sourceProjectLinkId, linkId), inArray(T.status, ["searching", "ready"]), gt(T.createdAt, new Date(Date.now() - REUSE_MS))))
        .orderBy(desc(T.createdAt)).limit(1);
      if (open && !(open.status === "searching" && Date.now() - open.createdAt.getTime() > SEARCH_STALE_MS)) return { trayId: open.id, fresh: false } as const;
    }
    const [{ n }] = await tx.select({ n: count() }).from(T)
      .where(and(eq(T.createdBy, s.user.id), gt(T.createdAt, new Date(Date.now() - 3_600_000))));
    if (n >= SEARCHES_PER_HOUR) return { error: "busy" } as const;
    if (await takeAiTurn(tx, s.firm.id, s.user.id, "alternatives_search") != null) return { error: "limit" } as const;
    const json: TrayJson = { criteria: criteriaFor(row.link, row.card, row.group), run: emptyRun() };
    const [tray] = await tx.insert(T).values({
      id: uuidv7(), firmId: s.firm.id, projectId, sourceProjectLinkId: linkId, sourceCardId: row.card.id,
      searchCriteriaJson: json as unknown as Record<string, unknown>, status: "searching", createdBy: s.user.id,
    }).returning({ id: T.id });
    return { trayId: tray.id, fresh: true } as const;
  });
  if ("error" in r) refuse(String(r.error));
  const { trayId, fresh } = r as { trayId: string; fresh: boolean };
  if (fresh) {
    after(() => runTray(s.firm.id, trayId).catch((e) => console.error("alternatives: search crashed", e)));
  }
  redirect(trayUrl(projectId, trayId, back, ""));
}

type Target = { s: Awaited<ReturnType<typeof requireSession>>; projectId: string; trayId: string; candidateId: string; back: string };

async function target(form: FormData): Promise<Target> {
  const s = await requireSession();
  const projectId = str(form, "projectId"), trayId = str(form, "trayId"), candidateId = str(form, "candidateId");
  if (![projectId, trayId, candidateId].every((v) => ID.safeParse(v).success)) redirect("/app");
  return { s, projectId, trayId, candidateId, back: safeBack(str(form, "back")) };
}

// Next drops a #fragment from an action's redirect; the tray panel keeps its own scroll position instead.
const at = (t: Target, extra: string) => trayUrl(t.projectId, t.trayId, t.back, extra);

export async function acceptAlternative(form: FormData) {
  unlessOff(form);
  const t = await target(form);
  if (!(await can(t.s, "capture", "canApprove"))) redirect(at(t, "error=approve"));
  const pending = await withTenantContext(t.s.firm.id, async (tx) => {
    const K = schema.aiAlternativeCandidates, T = schema.aiAlternativeTrays;
    const [row] = await tx.select({ payload: K.candidatePayload, decision: K.decision, group: schema.selectionGroups.slug, project: schema.projects.status })
      .from(K).innerJoin(T, eq(T.id, K.trayId)).innerJoin(schema.projects, eq(schema.projects.id, T.projectId))
      .innerJoin(schema.productCards, eq(schema.productCards.id, T.sourceCardId))
      .innerJoin(schema.selectionGroups, eq(schema.selectionGroups.id, schema.productCards.selectionGroupId))
      .where(and(eq(K.id, t.candidateId), eq(T.id, t.trayId), eq(T.projectId, t.projectId)))
      .limit(1);
    return row ?? null;
  });
  if (!pending) redirect(at(t, "error=missing"));
  if (pending.decision !== "pending") redirect(at(t, "error=decided"));
  if (pending.project === "completed") redirect(at(t, "error=archived"));
  // The search read the proposed page without the AI; now the AI reads it, the same way as a pasted link (spec 4.2).
  // Past the hour's AI limit (spec 7.5) the card holds what the search found, marked for a check.
  const proposal = pending.payload as unknown as CandidateDraft;
  const usesAi = proposal.origin !== "library" && !!proposal.sourceUrl;
  const limited = usesAi && (await aiTurn(t.s.firm.id, t.s.user.id, "alternatives_accept")) != null;
  const read = limited ? { draft: proposal, read: false } : await readProposal(proposal, pending.group);
  const draft = read.draft;
  const cardId = uuidv7();
  const photos = await copyPhotos(t.s.firm.id, cardId, draft);
  let refused: AcceptRefused | null = null;
  try {
    await withTenantContext(t.s.firm.id, (tx) => acceptCandidate(tx, t.s, { projectId: t.projectId, trayId: t.trayId, candidateId: t.candidateId, cardId, photos: photos.urls, read }));
  } catch (e) {
    if (!(e instanceof AcceptRefused)) throw e;
    refused = e;
  }
  if (refused) {
    for (const u of photos.urls) await removeStored(u);
    redirect(at(t, `error=${refused.code}`));
  }
  revalidatePath(`/app/projects/${t.projectId}`, "layout");
  revalidatePath("/app/library");
  const lostPhotos = draft.origin !== "library" && draft.images.length > 0 && photos.urls.length === 0;
  redirect(at(t, `ok=accepted${limited ? "&read=limit" : draft.origin !== "library" && !read.read ? "&read=failed" : ""}${lostPhotos ? "&photos=failed" : ""}`));
}

async function decide(form: FormData, from: "pending" | "dismissed", to: "pending" | "dismissed", ok: string) {
  const t = await target(form);
  if (!(await can(t.s, "capture", "canCreate"))) redirect(at(t, "error=permission"));
  const changed = await withTenantContext(t.s.firm.id, async (tx) => {
    const [p] = await tx.select({ status: schema.projects.status }).from(schema.projects).where(eq(schema.projects.id, t.projectId)).limit(1);
    if (!p || p.status === "completed") return false;
    const [tray] = await tx.select({ id: schema.aiAlternativeTrays.id }).from(schema.aiAlternativeTrays)
      .where(and(eq(schema.aiAlternativeTrays.id, t.trayId), eq(schema.aiAlternativeTrays.projectId, t.projectId))).limit(1);
    if (!tray) return false;
    const rows = await tx.update(schema.aiAlternativeCandidates).set({ decision: to })
      .where(and(eq(schema.aiAlternativeCandidates.id, t.candidateId), eq(schema.aiAlternativeCandidates.trayId, t.trayId), eq(schema.aiAlternativeCandidates.decision, from)))
      .returning({ id: schema.aiAlternativeCandidates.id });
    return rows.length > 0;
  });
  redirect(at(t, changed ? `ok=${ok}` : "error=decided"));
}

/** Dismiss: the proposal folds away in the tray; nothing was ever saved for it. */
export async function dismissAlternative(form: FormData) {
  unlessOff(form);
  await decide(form, "pending", "dismissed", "dismissed");
}

export async function restoreAlternative(form: FormData) {
  unlessOff(form);
  await decide(form, "dismissed", "pending", "restored");
}

/** Done: the tray closes and the designer goes back to where they came from. */
export async function closeTray(form: FormData) {
  unlessOff(form);
  const s = await requireSession();
  const projectId = str(form, "projectId"), trayId = str(form, "trayId"), back = safeBack(str(form, "back"));
  if (!ID.safeParse(projectId).success || !ID.safeParse(trayId).success) redirect("/app");
  if (await can(s, "capture", "canView")) {
    await withTenantContext(s.firm.id, (tx) => tx.update(schema.aiAlternativeTrays).set({ status: "closed" })
      .where(and(eq(schema.aiAlternativeTrays.id, trayId), eq(schema.aiAlternativeTrays.projectId, projectId), inArray(schema.aiAlternativeTrays.status, ["searching", "ready", "failed"]))));
  }
  redirect(back || `/app/projects/${projectId}/board`);
}
