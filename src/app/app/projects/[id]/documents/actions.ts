"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { documentError } from "@/lib/document-files";
import { DocumentRefused, addVersion, createDocument, discardUpload, editDocument, readUpload, setRemoved } from "@/lib/documents";
import { requireSession } from "@/lib/session";

/** Changes to a project's documents (spec 2.6.7, permissions 5.2 documents, status guards 5.4). */

const UUID = z.string().uuid();
export type UploadResult = { ok: true; version: number } | { ok: false; error: string };

async function allowed(action: "canCreate" | "canEdit" | "canDelete") {
  const s = await requireSession();
  const perms = await getPermissions(s);
  if (!perms.documents.canView || !perms.documents[action]) throw new DocumentRefused("permission");
  return s;
}

const listUrl = (projectId: string, params: Record<string, string | undefined>, documentId?: string) => {
  const q = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1]));
  const qs = q.toString();
  return `/app/projects/${projectId}/documents${qs ? `?${qs}` : ""}${documentId ? `#doc-${documentId}` : ""}`;
};

/** Keeps the tag filter the person was looking at, when it is a plausible tag slug. */
const tagParam = (form: FormData) => {
  const t = String(form.get("tag") ?? "");
  return /^[a-z0-9-]{1,60}$/.test(t) ? t : undefined;
};

/** Saves a file the browser has just stored as a new document of the project, version 1. */
export async function uploadDocument(projectId: string, input: {
  documentId: string; url: string; filename: string; type: string; title: string; tagId: string;
}): Promise<UploadResult> {
  if (!UUID.safeParse(projectId).success || !UUID.safeParse(input?.documentId).success) return { ok: false, error: documentError("path") };
  try {
    const s = await allowed("canCreate");
    const file = await readUpload(input.url, s.firm.id, projectId, input.documentId);
    try {
      await withTenantContext(s.firm.id, (tx) => createDocument(tx, { firmId: s.firm.id, userId: s.user.id }, projectId, input.documentId, file, input));
    } catch (e) {
      if (e instanceof DocumentRefused) await discardUpload(file.url, s.firm.id);
      throw e;
    }
    revalidatePath(`/app/projects/${projectId}/documents`);
    return { ok: true, version: 1 };
  } catch (e) {
    if (e instanceof DocumentRefused) return { ok: false, error: documentError(e.code) };
    throw e;
  }
}

/** Saves a file the browser has just stored as the next version of a document. */
export async function uploadVersion(projectId: string, documentId: string, input: {
  url: string; filename: string; type: string; note: string;
}): Promise<UploadResult> {
  if (!UUID.safeParse(projectId).success || !UUID.safeParse(documentId).success) return { ok: false, error: documentError("path") };
  try {
    const s = await allowed("canCreate");
    const file = await readUpload(input?.url, s.firm.id, projectId, documentId);
    let version: number;
    try {
      version = await withTenantContext(s.firm.id, (tx) => addVersion(tx, { firmId: s.firm.id, userId: s.user.id }, projectId, documentId, file, input));
    } catch (e) {
      if (e instanceof DocumentRefused) await discardUpload(file.url, s.firm.id);
      throw e;
    }
    revalidatePath(`/app/projects/${projectId}/documents`);
    return { ok: true, version };
  } catch (e) {
    if (e instanceof DocumentRefused) return { ok: false, error: documentError(e.code) };
    throw e;
  }
}

export async function saveDocument(projectId: string, documentId: string, form: FormData) {
  if (!UUID.safeParse(projectId).success || !UUID.safeParse(documentId).success) redirect("/app");
  const tag = tagParam(form);
  let to: string;
  try {
    const s = await allowed("canEdit");
    const changed = await withTenantContext(s.firm.id, (tx) => editDocument(tx, projectId, documentId, { title: form.get("title"), tagId: form.get("tagId") }));
    to = listUrl(projectId, { tag, ok: changed ? "saved" : "unchanged" }, documentId);
  } catch (e) {
    if (!(e instanceof DocumentRefused)) throw e;
    const keepOpen = ["title", "title_long", "tag"].includes(e.code) ? documentId : undefined;
    to = listUrl(projectId, { tag, edit: keepOpen, error: e.code }, e.code === "doc_missing" ? undefined : documentId);
  }
  redirect(to);
}

export async function removeDocument(projectId: string, documentId: string, form: FormData) {
  if (!UUID.safeParse(projectId).success || !UUID.safeParse(documentId).success) redirect("/app");
  const tag = tagParam(form);
  let to: string;
  try {
    const s = await allowed("canDelete");
    await withTenantContext(s.firm.id, (tx) => setRemoved(tx, projectId, documentId, true));
    to = listUrl(projectId, { tag, ok: "removed" });
  } catch (e) {
    if (!(e instanceof DocumentRefused)) throw e;
    to = listUrl(projectId, { tag, error: e.code }, e.code === "doc_missing" ? undefined : documentId);
  }
  redirect(to);
}

export async function restoreDocument(projectId: string, documentId: string) {
  if (!UUID.safeParse(projectId).success || !UUID.safeParse(documentId).success) redirect("/app");
  let to: string;
  try {
    const s = await allowed("canDelete");
    await withTenantContext(s.firm.id, (tx) => setRemoved(tx, projectId, documentId, false));
    to = listUrl(projectId, { ok: "restored" }, documentId);
  } catch (e) {
    if (!(e instanceof DocumentRefused)) throw e;
    to = listUrl(projectId, { show: "removed", error: e.code });
  }
  redirect(to);
}
