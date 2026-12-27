import Link from "next/link";
import { notFound } from "next/navigation";
import { desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { DocumentUpload, NewVersionUpload } from "@/components/document-upload";
import { LocalTime } from "@/components/local-time";
import { ProjectHeader } from "@/components/project-header";
import { Submit } from "@/components/submit";
import { getPermissions } from "@/lib/access";
import { TITLE_MAX, documentError, fileKind, formatBytes, isInlineType, tagLabel } from "@/lib/document-files";
import { sortTags } from "@/lib/documents";
import { requireSession } from "@/lib/session";
import { removeDocument, restoreDocument, saveDocument, uploadDocument, uploadVersion } from "./actions";

export const metadata = { title: "Documents · presents.design" };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const fileUrl = (versionId: string, inline = false) => `/api/documents/${versionId}/download${inline ? "?inline=1" : ""}`;

/** The project's documents (spec 2.6.7 and 6.7): tagged files, each with its full version history. */
export default async function DocumentsPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { id } = await params;
  const q = await searchParams;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const s = await requireSession();
  const perms = await getPermissions(s);

  const data = await withTenantContext(s.firm.id, async (tx) => {
    const [p] = await tx.select({ id: schema.projects.id, name: schema.projects.name, code: schema.projects.projectCode, status: schema.projects.status, clientName: schema.projects.clientName })
      .from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
    if (!p) return null;
    if (!perms.documents.canView) return { p, tags: [], docs: [], versions: [] };
    const tags = await tx.select({ id: schema.documentTags.id, name: schema.documentTags.name, slug: schema.documentTags.slug, isSystemDefault: schema.documentTags.isSystemDefault })
      .from(schema.documentTags);
    const docs = await tx.select({ id: schema.documents.id, title: schema.documents.title, tagId: schema.documents.tagId, current: schema.documents.currentVersionNumber, removedAt: schema.documents.removedAt })
      .from(schema.documents).where(eq(schema.documents.projectId, id));
    const versions = docs.length ? await tx.select({
      id: schema.documentVersions.id, documentId: schema.documentVersions.documentId, n: schema.documentVersions.versionNumber,
      filename: schema.documentVersions.filename, mime: schema.documentVersions.mimeType, size: schema.documentVersions.byteSize,
      note: schema.documentVersions.changeNote, at: schema.documentVersions.createdAt, by: schema.users.fullName,
    }).from(schema.documentVersions).innerJoin(schema.users, eq(schema.users.id, schema.documentVersions.uploadedBy))
      .where(inArray(schema.documentVersions.documentId, docs.map((d) => d.id))).orderBy(desc(schema.documentVersions.versionNumber)) : [];
    return { p, tags: sortTags(tags), docs, versions };
  });
  if (!data) notFound();
  const { p, tags, docs, versions } = data;

  type Version = (typeof versions)[number];
  const history = new Map<string, Version[]>();
  for (const v of versions) history.set(v.documentId, [...(history.get(v.documentId) ?? []), v]);
  const rows = docs.flatMap((d) => {
    const vs = history.get(d.id) ?? [];
    const cur = vs.find((v) => v.n === d.current) ?? vs[0];
    return cur ? [{ ...d, versions: vs, cur }] : [];
  }).sort((a, b) => b.cur.at.getTime() - a.cur.at.getTime() || a.title.localeCompare(b.title));

  const tagById = new Map(tags.map((t) => [t.id, t]));
  const removedView = q.show === "removed";
  const tagFilter = !removedView && q.tag ? tags.find((t) => t.slug === q.tag) : undefined;
  const active = rows.filter((r) => !r.removedAt);
  const removed = rows.filter((r) => r.removedAt);
  const shown = removedView ? removed : tagFilter ? active.filter((r) => r.tagId === tagFilter.id) : active;
  const counts = new Map<string, number>();
  for (const r of active) counts.set(r.tagId, (counts.get(r.tagId) ?? 0) + 1);

  const editable = p.status !== "completed";
  const canUpload = editable && perms.documents.canCreate;
  const canEdit = editable && perms.documents.canEdit;
  const canRemove = editable && perms.documents.canDelete;
  const canDownload = perms.documents.canExport;

  const base = `/app/projects/${p.id}/documents`;
  const href = (params: Record<string, string | undefined>, hash?: string) => {
    const qs = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1])).toString();
    return `${base}${qs ? `?${qs}` : ""}${hash ? `#${hash}` : ""}`;
  };
  const listHref = removedView ? href({ show: "removed" }) : href({ tag: tagFilter?.slug });
  const tagOptions = tags.map((t) => ({ id: t.id, label: tagLabel(t.name) }));

  const n = Number(q.n);
  const OK: Record<string, string> = {
    added: Number.isInteger(n) && n > 0 ? `${plural(n, "document", "documents")} added.` : "Added.",
    version: /^\d{1,5}$/.test(q.v ?? "") ? `Version ${q.v} uploaded. The earlier ones are in its history.` : "New version uploaded.",
    saved: "Saved.",
    unchanged: "Nothing to change.",
    removed: "Removed from the list. It stays under Removed with every version, should you need it again.",
    restored: "Back on the list.",
  };
  const ok = q.ok ? OK[q.ok] ?? null : null;
  const error = q.error ? documentError(q.error) : null;
  const chip = (on: boolean) => `rounded-full px-3 h-8 inline-flex items-center gap-1.5 text-[13px] border ${on ? "border-ink bg-ink text-ink-inverse" : "border-hairline text-ink-secondary hover:text-ink hover:bg-hover"}`;
  const Chip = ({ on, to, children, data }: { on: boolean; to: string; children: React.ReactNode; data?: string }) => on
    ? <span aria-current="true" className={chip(true)} data-chip={data}>{children}</span>
    : <Link href={to} className={chip(false)} data-chip={data}>{children}</Link>;

  return (
    <div className="max-w-[1280px] mx-auto space-y-6">
      <ProjectHeader p={p} current="documents" />

      {ok && <p className="notice notice-ok" role="status" data-flash="ok">{ok}</p>}
      {error && <p className="notice" role="alert" data-flash="error">{error}</p>}

      {!perms.documents.canView ? (
        <p className="text-sm text-ink-secondary" data-no-access>Your admin hasn&apos;t given you access to documents.</p>
      ) : (
        <>
          {!editable && <p className="text-sm text-ink-secondary" data-locked>This project is archived, so its documents are read-only.</p>}

          {canUpload && !removedView && (
            <DocumentUpload projectId={p.id} firmId={s.firm.id} tags={tagOptions} defaultTagId={tagFilter?.id}
              listHref={listHref} add={uploadDocument.bind(null, p.id)} />
          )}

          {(active.length > 0 || removed.length > 0) && (
            <nav aria-label="Filter by tag" className="flex flex-wrap gap-2" data-tag-filter>
              <Chip on={!removedView && !tagFilter} to={base} data="all">All <span className="num">{active.length}</span></Chip>
              {tags.filter((t) => counts.get(t.id)).map((t) => (
                <Chip key={t.id} on={tagFilter?.id === t.id} to={href({ tag: t.slug })} data={t.slug}>
                  {tagLabel(t.name)} <span className="num">{counts.get(t.id)}</span>
                </Chip>
              ))}
              {removed.length > 0 && <Chip on={removedView} to={href({ show: "removed" })} data="removed">Removed <span className="num">{removed.length}</span></Chip>}
            </nav>
          )}

          {shown.length === 0 ? (
            <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-8 text-center" data-documents-empty>
              <h2 className="section-title">{removedView ? "Nothing removed" : tagFilter ? `Nothing tagged ${tagLabel(tagFilter.name)}` : "No documents yet"}</h2>
              {!removedView && !tagFilter && (
                <p className="text-sm text-ink-secondary mt-2 max-w-[520px] mx-auto">
                  {canUpload ? "Add the contract, drawings, permits and site photos above. Each document keeps every version you upload." : "The project's contracts, drawings and permits will show here, each with its version history."}
                </p>
              )}
            </section>
          ) : (
            <section className="rounded-[24px] bg-surface border border-hairline shadow-card" data-documents>
              <ul className="divide-y divide-[var(--border-hairline)]">
                {shown.map((r) => {
                  const tag = tagById.get(r.tagId);
                  const editing = !removedView && (canEdit || canRemove) && q.edit === r.id;
                  const versioning = !removedView && canUpload && q.version === r.id && !editing;
                  return (
                    <li key={r.id} id={`doc-${r.id}`} data-doc={r.id} className="p-5 scroll-mt-24">
                      <div className="flex items-start gap-4">
                        <span aria-hidden="true" className="shrink-0 w-12 h-12 rounded-[12px] bg-subtle border border-hairline grid place-items-center text-[11px] font-medium tracking-wide text-ink-secondary" data-doc-kind>
                          {fileKind(r.cur.filename, r.cur.mime)}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                            <h3 className="text-[15px] font-medium text-ink break-words" data-doc-title>{r.title}</h3>
                            {tag && <span className="pill pill-neutral" data-doc-tag>{tagLabel(tag.name)}</span>}
                            {r.current > 1 && <span className="text-xs text-ink-muted" data-doc-version>Version <span className="num">{r.current}</span></span>}
                          </div>
                          <p className="text-xs text-ink-muted mt-1 break-words">
                            {r.cur.filename} · <span className="num">{formatBytes(r.cur.size)}</span> · {r.cur.by}, <LocalTime iso={r.cur.at.toISOString()} />
                          </p>
                          {r.cur.note && <p className="text-sm text-ink-secondary mt-1.5 whitespace-pre-line" data-doc-note>{r.cur.note}</p>}
                          {r.removedAt && <p className="text-xs text-ink-muted mt-1">Removed <LocalTime iso={r.removedAt.toISOString()} /></p>}
                        </div>
                        <div className="shrink-0 flex flex-wrap justify-end gap-2 max-w-[420px]">
                          {isInlineType(r.cur.mime) && <a className="btn-quiet" href={fileUrl(r.cur.id, true)} target="_blank" rel="noopener" data-open>Open</a>}
                          {canDownload && <a className="btn-quiet" href={fileUrl(r.cur.id)} data-download>Download</a>}
                          {!removedView && canUpload && !versioning && <Link className="btn-quiet" href={href({ tag: tagFilter?.slug, version: r.id }, `doc-${r.id}`)} data-new-version>New version</Link>}
                          {!removedView && (canEdit || canRemove) && !editing && <Link className="btn-quiet" href={href({ tag: tagFilter?.slug, edit: r.id }, `doc-${r.id}`)} data-edit>Edit</Link>}
                          {removedView && canRemove && (
                            <form action={restoreDocument.bind(null, p.id, r.id)}><Submit busy="Putting back…">Put back</Submit></form>
                          )}
                        </div>
                      </div>

                      {versioning && (
                        <div className="mt-4 ml-16">
                          <NewVersionUpload projectId={p.id} firmId={s.firm.id} documentId={r.id} nextVersion={r.current + 1}
                            listHref={listHref} add={uploadVersion.bind(null, p.id, r.id)} />
                        </div>
                      )}

                      {editing && (
                        <div className="mt-4 ml-16 rounded-[16px] border border-hairline bg-subtle p-4 space-y-3" data-edit-form>
                          {canEdit && (
                            <form action={saveDocument.bind(null, p.id, r.id)} className="grid grid-cols-[minmax(0,1fr)_220px_auto] gap-3 items-end">
                              <input type="hidden" name="tag" value={tagFilter?.slug ?? ""} />
                              <label className="block">
                                <span className="field-label">Title</span>
                                <input className="input" name="title" defaultValue={r.title} maxLength={TITLE_MAX} required />
                              </label>
                              <label className="block">
                                <span className="field-label">Tag</span>
                                <select className="input" name="tagId" defaultValue={r.tagId}>
                                  {tagOptions.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                                </select>
                              </label>
                              <Submit className="btn-primary" busy="Saving…">Save</Submit>
                            </form>
                          )}
                          <div className="flex flex-wrap items-center gap-2">
                            {canRemove && (
                              <form action={removeDocument.bind(null, p.id, r.id)}>
                                <input type="hidden" name="tag" value={tagFilter?.slug ?? ""} />
                                <Submit className="btn-quiet btn-danger" busy="Removing…">Remove document</Submit>
                              </form>
                            )}
                            <Link href={href({ tag: tagFilter?.slug }, `doc-${r.id}`)} className="btn-quiet">Cancel</Link>
                          </div>
                          {canRemove && <p className="text-xs text-ink-muted">Removing takes it off this list. Every version is kept, and you can put it back.</p>}
                        </div>
                      )}

                      {r.versions.length > 1 && (
                        <details className="mt-3 ml-16 group" data-history>
                          <summary className="text-xs text-ink-secondary cursor-pointer hover:text-ink w-fit">
                            Version history, <span className="num">{r.versions.length}</span> versions
                          </summary>
                          <ol className="mt-3 space-y-2.5 border-l border-hairline pl-4">
                            {r.versions.map((v) => (
                              <li key={v.id} className="flex items-start gap-3 text-xs" data-version={v.n}>
                                <span className="num text-ink-secondary w-16 shrink-0">Version {v.n}</span>
                                <div className="flex-1 min-w-0">
                                  <p className="text-ink-secondary break-words">
                                    {v.filename} · <span className="num">{formatBytes(v.size)}</span> · {v.by}, <LocalTime iso={v.at.toISOString()} />
                                    {v.n === r.current && <span className="text-ink-muted"> · current</span>}
                                  </p>
                                  {v.note && <p className="text-ink-muted mt-0.5 whitespace-pre-line">{v.note}</p>}
                                </div>
                                <span className="shrink-0 flex gap-3">
                                  {isInlineType(v.mime) && <a className="text-ink-secondary hover:text-ink underline underline-offset-2" href={fileUrl(v.id, true)} target="_blank" rel="noopener" data-version-open>Open</a>}
                                  {canDownload && <a className="text-ink-secondary hover:text-ink underline underline-offset-2" href={fileUrl(v.id)} data-version-download>Download</a>}
                                </span>
                              </li>
                            ))}
                          </ol>
                        </details>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {rows.length > 0 && !canDownload && (
            <p className="text-xs text-ink-muted" data-no-download>PDFs and pictures open here. Downloading files needs Export access to documents, which your admin can give you.</p>
          )}
        </>
      )}
    </div>
  );
}
