"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Item } from "@/lib/board-geometry";
import { clientPrice, formatMoney } from "@/lib/money";
import type { Can } from "./board";
import { approve, recordAnswer, setAsideMany, setPrices, startOrders, type SelectResult } from "./select-actions";

/**
 * The bar that appears when products are chosen on the board. Every action here runs on the chosen products only,
 * whatever step each one is at; a product that isn't ready is named and left as it is while the others go ahead.
 */

const MAX_IN_ADDRESS = 200;
type How = "markup" | "retail" | "typed";
type Pending = { text: string; run: () => Promise<SelectResult> };

const plural = (n: number, one = "product", more = "products") => `${n} ${n === 1 ? one : more}`;
const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export function ActionBar({ projectId, chosen, can, usualPct, onDone, onClear, toast }: {
  projectId: string; chosen: Item[]; can: Can;
  /** The studio's usual percentage on top of the supplier's price, when it has set one. */
  usualPct: string | null;
  onDone: (r: Extract<SelectResult, { ok: true }>) => void;
  onClear: () => void;
  toast: (text: string) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [pricing, setPricing] = useState(false);
  const [answering, setAnswering] = useState(false);
  const [ask, setAsk] = useState<Pending | null>(null);
  const ids = useMemo(() => chosen.map((it) => it.linkId), [chosen]);
  const n = chosen.length;
  const allApproved = n > 0 && chosen.every((it) => it.standing?.approved);

  const run = async (key: string, call: () => Promise<SelectResult>, said: (done: number) => string, again?: () => Promise<SelectResult>) => {
    if (busy) return;
    setBusy(key);
    try {
      const r = await call();
      if (r.ok) {
        onDone(r);
        toast([r.done ? said(r.done) : null, r.note].filter(Boolean).join(" ") || "Nothing to change.");
      } else if ("ask" in r) {
        if (again) setAsk({ text: r.ask, run: again });
      } else toast(r.error);
    } catch {
      toast("That change couldn't be saved. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  };

  const go = (path: "quotes/new" | "presentations/new") => {
    if (n > MAX_IN_ADDRESS) { toast(`Choose up to ${MAX_IN_ADDRESS} products at a time for this.`); return; }
    router.push(`/app/projects/${projectId}/${path}?links=${ids.join(",")}`);
  };

  const order = (confirmed: boolean) => startOrders({ projectId, linkIds: ids, confirmed, today: localDay() });
  const ordered = (d: number) => `${plural(d)} marked as ordered. Dates are kept on Tracking.`;

  if (!n) return null;
  return (
    <>
      <div role="toolbar" aria-label="Actions for the chosen products" data-action-bar data-no-gesture
        className="absolute left-1/2 -translate-x-1/2 bottom-5 z-40 max-w-[calc(100%-2rem)] rounded-[16px] bg-surface border border-strong shadow-lift px-3 py-2.5 flex flex-wrap items-center gap-1.5">
        <span className="px-2 text-[13px] font-medium whitespace-nowrap" data-chosen-count><span className="num">{n}</span> chosen</span>
        <span className="w-px h-5 bg-[var(--border-strong)] mx-1" aria-hidden />
        {can.setPrice && <button type="button" className="btn-quiet" data-act="price" disabled={!!busy} onClick={() => setPricing(true)}>Set price</button>}
        {can.askPrices && <button type="button" className="btn-quiet" data-act="ask" disabled={!!busy} onClick={() => go("quotes/new")}>Ask for prices</button>}
        {can.show && <button type="button" className="btn-quiet" data-act="show" disabled={!!busy} onClick={() => go("presentations/new")}>Show to client</button>}
        {can.recordAnswer && (
          <span className="relative">
            <button type="button" className="btn-quiet" data-act="answer" aria-expanded={answering} disabled={!!busy} onClick={() => setAnswering((v) => !v)}>Client said…</button>
            {answering && (
              <span role="menu" className="absolute bottom-[calc(100%+8px)] left-0 w-[220px] rounded-[12px] bg-surface border border-hairline shadow-lift p-1.5 flex flex-col" data-answer-menu>
                {([["yes", "Yes"], ["no", "No"], ["clear", "Clear what the studio recorded"]] as const).map(([answer, label]) => (
                  <button key={answer} type="button" role="menuitem" data-answer={answer} className="text-left text-[13px] rounded-[8px] px-3 py-2 hover:bg-hover"
                    onClick={() => {
                      setAnswering(false);
                      void run("answer", () => recordAnswer({ projectId, linkIds: ids, answer }),
                        (d) => (answer === "clear" ? `Cleared on ${plural(d)}.` : `Recorded on ${plural(d)}: the client said ${answer}. Nothing else moved.`));
                    }}>{label}</button>
                ))}
              </span>
            )}
          </span>
        )}
        {(allApproved ? can.unapprove : can.approve) && (
          <button type="button" className="btn-quiet" data-act={allApproved ? "unapprove" : "approve"} disabled={!!busy}
            onClick={() => void run("approve", () => approve({ projectId, linkIds: ids, approved: !allApproved }),
              (d) => (allApproved ? `Approval taken back on ${plural(d)}.` : `${plural(d)} approved and on the final list.`))}>
            {allApproved ? "Take approval back" : "Approve"}
          </button>
        )}
        {can.order && (
          <button type="button" className="btn-quiet" data-act="order" disabled={!!busy}
            onClick={() => void run("order", () => order(false), ordered, () => order(true))}>Order</button>
        )}
        {can.setAside && (
          <button type="button" className="btn-quiet" data-act="aside" disabled={!!busy}
            onClick={() => void run("aside", () => setAsideMany({ projectId, linkIds: ids }), (d) => `${plural(d)} set aside. Kept in this project's archive.`)}>Set aside</button>
        )}
        <span className="w-px h-5 bg-[var(--border-strong)] mx-1" aria-hidden />
        <button type="button" className="tile-btn" aria-label="Clear the selection" data-act="clear" onClick={onClear}>×</button>
      </div>

      {pricing && (
        <PriceDialog chosen={chosen} seeCost={can.seeCost} usualPct={usualPct} onClose={() => setPricing(false)}
          onSet={(how) => {
            setPricing(false);
            void run("price", () => setPrices({ projectId, linkIds: ids, how }), (d) => `Client's price set on ${plural(d)}.`);
          }} />
      )}

      {ask && (
        <Modal label="Before this goes ahead" onClose={() => setAsk(null)}>
          <p className="text-[14px] leading-relaxed" data-ask-text>{ask.text}</p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="btn-quiet" onClick={() => setAsk(null)}>Cancel</button>
            <button type="button" className="btn-primary" data-ask-yes
              onClick={() => { const again = ask.run; setAsk(null); void run("order", again, ordered); }}>Order anyway</button>
          </div>
        </Modal>
      )}
    </>
  );
}

function Modal({ label, onClose, children, wide = false }: { label: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label={label} data-no-gesture onClose={onClose} onCancel={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className={`m-auto rounded-[20px] bg-surface text-ink border border-hairline shadow-lift p-0 backdrop:bg-black/30 ${wide ? "w-[min(680px,calc(100vw-2rem))]" : "w-[min(440px,calc(100vw-2rem))]"}`}>
      <div className="p-6">{children}</div>
    </dialog>
  );
}

/** One client price rule for the chosen products, with what each would cost, sell for and leave as profit. */
function PriceDialog({ chosen, seeCost, usualPct, onClose, onSet }: {
  chosen: Item[]; seeCost: boolean; usualPct: string | null; onClose: () => void;
  onSet: (how: { kind: "markup"; pct: number } | { kind: "retail" } | { kind: "typed"; price: string }) => void;
}) {
  const [how, setHow] = useState<How>("markup");
  const [pct, setPct] = useState(usualPct ?? "");
  const [typed, setTyped] = useState("");
  const pctNum = pct.trim() === "" ? NaN : Number(pct.replace(",", "."));
  const pctOk = Number.isFinite(pctNum) && pctNum >= 0 && pctNum <= 1000;

  const rows = chosen.map((it) => {
    const cost = it.standing?.cost ?? null;
    let price: string | null;
    if (how === "markup") price = pctOk ? clientPrice("trade_plus_pct", String(pctNum), cost, it.publicPrice, null) : null;
    else if (how === "retail") price = it.publicPrice;
    else price = null;
    const profit = price != null && cost != null ? (Number(price) - Number(cost)).toFixed(2) : null;
    return { it, cost, price, profit };
  });
  // People who may not see supplier prices can't preview a markup; the server still works it out.
  const missing = how === "retail" ? rows.filter((r) => r.it.publicPrice == null).length : how === "markup" && seeCost ? rows.filter((r) => r.cost == null).length : 0;
  const ready = how === "markup" ? pctOk : how === "retail" ? missing < rows.length : typed.trim() !== "";

  return (
    <Modal label="Set the client's price" onClose={onClose} wide>
      <h2 className="font-display text-[22px] leading-tight">Client&apos;s price for {plural(chosen.length)}</h2>
      <p className="mt-1 text-[13px] text-ink-secondary">For this project only. The library keeps its own price.</p>
      <div className="mt-4 space-y-2.5" role="radiogroup" aria-label="How to price">
        <label className="flex items-center gap-3 text-[14px]">
          <input type="radio" name="how" checked={how === "markup"} onChange={() => setHow("markup")} data-how="markup" />
          <span>Supplier&apos;s price plus</span>
          <span className="inline-block w-[84px]"><input className="input h-9 num text-right" inputMode="decimal" value={pct} aria-label="Percentage on top of the supplier's price" data-pct
            onFocus={() => setHow("markup")} onChange={(e) => setPct(e.target.value)} placeholder="%" /></span>
          <span>%</span>
        </label>
        <label className="flex items-center gap-3 text-[14px]">
          <input type="radio" name="how" checked={how === "retail"} onChange={() => setHow("retail")} data-how="retail" />
          <span>The retail price</span>
        </label>
        <label className="flex items-center gap-3 text-[14px]">
          <input type="radio" name="how" checked={how === "typed"} onChange={() => setHow("typed")} data-how="typed" />
          <span>This price, per unit</span>
          <span className="inline-block w-[130px]"><input className="input h-9 num text-right" inputMode="decimal" value={typed} aria-label="Price per unit" data-typed
            onFocus={() => setHow("typed")} onChange={(e) => setTyped(e.target.value)} placeholder="1.250,00" /></span>
        </label>
      </div>

      {how !== "typed" && (
        <div className="mt-4 max-h-[240px] overflow-y-auto rounded-[12px] border border-hairline">
          <table className="w-full text-[13px]" data-price-preview>
            <thead className="text-left text-[12px] text-ink-muted bg-subtle sticky top-0">
              <tr>
                <th className="font-medium px-3 py-2">Product</th>
                {seeCost && <th className="font-medium px-3 py-2 text-right">Cost</th>}
                <th className="font-medium px-3 py-2 text-right">Client&apos;s price</th>
                {seeCost && <th className="font-medium px-3 py-2 text-right">Profit</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {rows.map(({ it, cost, price, profit }) => (
                <tr key={it.linkId}>
                  <td className="px-3 py-2 truncate max-w-[260px]">{it.title}</td>
                  {seeCost && <td className="px-3 py-2 text-right num">{cost ? formatMoney(cost, it.currency) : <span className="text-ink-muted">No price yet</span>}</td>}
                  <td className="px-3 py-2 text-right num">{price ? formatMoney(price, it.currency) : <span className="text-ink-muted">{how === "markup" && !seeCost ? "Worked out when set" : "Stays as it is"}</span>}</td>
                  {seeCost && <td className="px-3 py-2 text-right num">{profit ? formatMoney(profit, it.currency) : ""}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {missing > 0 && (
        <p className="mt-3 text-[13px] text-ink-secondary" data-price-missing>
          {plural(missing)} {missing === 1 ? "has" : "have"} no {how === "retail" ? "retail price" : "supplier's price"} yet and will stay as {missing === 1 ? "it is" : "they are"}. The others go ahead.
        </p>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn-quiet" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-primary" disabled={!ready} data-price-set
          onClick={() => onSet(how === "markup" ? { kind: "markup", pct: pctNum } : how === "retail" ? { kind: "retail" } : { kind: "typed", price: typed })}>Set price</button>
      </div>
    </Modal>
  );
}
