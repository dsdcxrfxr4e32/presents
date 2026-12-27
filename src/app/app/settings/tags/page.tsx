import { sql } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import { Notice } from "@/components/auth-card";
import { SettingsTabs } from "@/components/settings-tabs";
import { Submit } from "@/components/submit";
import { documentError, tagLabel } from "@/lib/document-files";
import { TAG_MAX, sortTags } from "@/lib/documents";
import { requireAdmin } from "@/lib/session";
import { createTag, deleteTag, saveTag } from "./actions";

export const metadata = { title: "Document tags · Settings · presents.design" };

const OK: Record<string, string> = {
  added: "Tag added. Every project can use it now.",
  renamed: "Renamed. Documents with this tag show the new name.",
  unchanged: "Nothing to change.",
  removed: "Tag removed.",
};

/** The tags a studio files its project documents under: the 16 standard ones and its own (spec 2.6.6, 5.3.6). */
export default async function TagSettingsPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { ok, error } = await searchParams;
  const { firm } = await requireAdmin();
  const { tags, used } = await withTenantContext(firm.id, async (tx) => {
    const tags = await tx.select({ id: schema.documentTags.id, name: schema.documentTags.name, isSystemDefault: schema.documentTags.isSystemDefault }).from(schema.documentTags);
    const used = await tx.select({ tagId: schema.documents.tagId, n: sql<number>`count(*)::int` }).from(schema.documents).groupBy(schema.documents.tagId);
    return { tags: sortTags(tags), used: new Map(used.map((u) => [u.tagId, u.n])) };
  });
  const own = tags.filter((t) => !t.isSystemDefault);
  const standard = tags.filter((t) => t.isSystemDefault);

  return (
    <div className="max-w-[1040px] mx-auto space-y-8">
      <div>
        <h1 className="page-title">Settings</h1>
        <p className="text-sm text-ink-secondary mt-1">Tags keep each project&apos;s documents easy to find.</p>
      </div>
      <SettingsTabs current="tags" />
      <Notice ok={ok ? OK[ok] : undefined} error={error ? documentError(error) : undefined} />

      <section className="rounded-[24px] bg-surface border border-hairline shadow-card" data-own-tags>
        <div className="p-6 pb-4">
          <h2 className="text-sm font-semibold">Your studio&apos;s tags</h2>
          <p className="text-sm text-ink-secondary mt-1 max-w-[640px]">
            Add the tags your studio files by, such as structural report or lighting plan. They stay inside your studio and show
            next to the standard ones when anyone uploads a document.
          </p>
        </div>
        <form action={createTag} className="px-6 pb-5 flex flex-wrap items-end gap-3" data-add-tag>
          <label className="block w-[320px]">
            <span className="field-label">New tag</span>
            <input className="input" name="name" maxLength={TAG_MAX} required placeholder="For example, lighting plan" />
          </label>
          <Submit className="btn-primary" busy="Adding…">Add tag</Submit>
        </form>
        {own.length > 0 && (
          <ul className="border-t border-hairline divide-y divide-[var(--border-hairline)]">
            {own.map((t) => {
              const n = used.get(t.id) ?? 0;
              return (
                <li key={t.id} className="px-6 py-3 flex flex-wrap items-center gap-3" data-tag={t.name}>
                  <form action={saveTag.bind(null, t.id)} className="flex items-center gap-2 flex-1 min-w-[320px]">
                    <span className="w-[320px]"><input className="input" name="name" defaultValue={t.name} maxLength={TAG_MAX} required aria-label={`Name of the tag ${t.name}`} /></span>
                    <Submit busy="Saving…">Rename</Submit>
                  </form>
                  <span className="text-xs text-ink-muted num">{n === 0 ? "Not used yet" : n === 1 ? "On 1 document" : `On ${n} documents`}</span>
                  {n === 0 && <form action={deleteTag.bind(null, t.id)}><Submit className="btn-quiet btn-danger" busy="Removing…">Remove</Submit></form>}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-6" data-standard-tags>
        <h2 className="text-sm font-semibold">Standard tags</h2>
        <p className="text-sm text-ink-secondary mt-1">Every studio has these, so they can&apos;t be renamed or removed.</p>
        <ul className="mt-4 flex flex-wrap gap-2">
          {standard.map((t) => <li key={t.id} className="pill pill-neutral">{tagLabel(t.name)}</li>)}
        </ul>
      </section>
    </div>
  );
}
