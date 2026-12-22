"use client";
import Image from "next/image";
import { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { formatMoney } from "@/lib/money";
import { createPresentation } from "../actions";

type Product = {
  linkId: string; title: string; brand: string | null; imageUrl: string | null; clientPrice: string | null;
  currency: string; quantity: string; approved: boolean;
};
type Area = { id: string; name: string; linkIds: string[] };

export function NewPresentationForm({ projectId, areas, unplaced, products, chosen = [] }: {
  projectId: string; areas: Area[]; unplaced: string[]; products: Product[];
  /** The products chosen on the board, already ticked when the form opens. */
  chosen?: string[];
}) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set(chosen));
  const [localDate, setLocalDate] = useState("");
  // The presentation is dated by the designer's own calendar, not the server's.
  useEffect(() => setLocalDate(new Date().toLocaleDateString("en-CA")), []);

  const byId = new Map(products.map((p) => [p.linkId, p]));
  const groups = [...areas.map((a) => ({ key: a.id, name: a.name, ids: a.linkIds })), ...(unplaced.length ? [{ key: "unplaced", name: "Not in an area yet", ids: unplaced }] : [])];
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const setMany = (ids: string[], on: boolean) => setPicked((s) => { const n = new Set(s); for (const id of ids) if (on) n.add(id); else n.delete(id); return n; });
  const unpriced = [...picked].filter((id) => !byId.get(id)?.clientPrice).length;

  return (
    <form action={createPresentation} className="space-y-6">
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="localDate" value={localDate} />
      {[...picked].map((id) => <input key={id} type="hidden" name="linkIds" value={id} />)}

      <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-5">
        <label className="block">
          <span className="field-label">Name</span>
          <input className="input" name="description" required maxLength={120} placeholder="For example: Living room, first round" />
        </label>
        <p className="text-xs text-ink-muted mt-2">The client sees this name with today&apos;s date at the top of the page.</p>
      </section>

      <section className="rounded-[24px] bg-surface border border-hairline shadow-card">
        <div className="p-5 border-b border-hairline flex items-center gap-4">
          <div className="flex-1">
            <h2 className="section-title">Products</h2>
            <p className="text-xs text-ink-muted mt-0.5 num">{picked.size} of {products.length} chosen</p>
          </div>
          <button type="button" className="btn-quiet border border-hairline" onClick={() => setMany(products.map((p) => p.linkId), picked.size < products.length)}>
            {picked.size < products.length ? "Choose every product" : "Clear"}
          </button>
        </div>
        {groups.map((g) => {
          const all = g.ids.every((id) => picked.has(id));
          return (
            <div key={g.key} className="border-b border-hairline last:border-b-0">
              <div className="px-5 pt-4 pb-2 flex items-baseline gap-3">
                <h3 className="font-display text-[19px] flex-1">{g.name}</h3>
                <button type="button" className="text-xs text-ink-secondary hover:text-ink underline underline-offset-4" onClick={() => setMany(g.ids, !all)}>
                  {all ? "Clear this area" : "Choose all in this area"}
                </button>
              </div>
              <ul className="px-2 pb-3">
                {g.ids.map((id) => {
                  const p = byId.get(id);
                  if (!p) return null;
                  return (
                    <li key={id}>
                      <label className="flex items-center gap-3 rounded-[12px] px-3 py-2 hover:bg-hover cursor-pointer">
                        <input type="checkbox" checked={picked.has(id)} onChange={() => toggle(id)} data-link={id} className="h-4 w-4 accent-[var(--ink-primary)]" />
                        <span className="relative h-12 w-12 shrink-0 rounded-[8px] bg-matte overflow-hidden">
                          {p.imageUrl && <Image src={p.imageUrl} alt="" fill sizes="96px" className="object-contain p-1 mix-blend-multiply" />}
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-sm truncate">{p.title}</span>
                          <span className="block text-xs text-ink-muted truncate">{p.brand ?? "Brand not set"} · <span className="num">Quantity {Number(p.quantity)}</span></span>
                        </span>
                        {p.approved && <span className="pill pill-green shrink-0">Approved before</span>}
                        {p.clientPrice
                          ? <span className="text-sm num shrink-0">{formatMoney(p.clientPrice, p.currency)}</span>
                          : <span className="text-xs text-[var(--pill-yellow-ink)] shrink-0">No client price yet</span>}
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </section>

      <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-5">
        <h2 className="section-title">How long the link stays open</h2>
        <div className="mt-4 flex items-end gap-3">
          <label><span className="field-label">Days</span><input className="input w-[96px] num" type="number" name="days" min={0} max={90} defaultValue={14} required /></label>
          <label><span className="field-label">Hours</span><input className="input w-[96px] num" type="number" name="hours" min={0} max={23} defaultValue={0} required /></label>
        </div>
        <p className="text-xs text-ink-muted mt-2">The link also closes as soon as the client sends their choices.</p>
      </section>

      <div className="flex items-center gap-4">
        <CreateButton disabled={picked.size === 0} />
        {unpriced > 0 && (
          <p className="text-xs text-[var(--pill-yellow-ink)]">
            {unpriced === 1 ? "One chosen product has" : `${unpriced} chosen products have`} no client price yet; the client will see “Price on request”.
          </p>
        )}
      </div>
    </form>
  );
}

function CreateButton({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  return <button className="btn-primary" disabled={disabled || pending}>{pending ? "Creating…" : "Create presentation"}</button>;
}
