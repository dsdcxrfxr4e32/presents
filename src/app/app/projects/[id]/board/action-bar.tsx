"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Item } from "@/lib/board-geometry";
import { clientPrice, formatMoney } from "@/lib/money";
import type { Can } from "./board";
import { UNNAMED_PROJECT } from "@/lib/projects";
import { slugOf } from "@/lib/share-key";
import { Checkout, readyToOrder } from "./checkout";
import { approve, recordAnswer, setPrices, setSupplierMany, showToClient, type SelectResult, type ShowResult } from "./select-actions";

/**
 * The bar that appears when products are chosen on the board. Every action here runs on the chosen products only,
 * whatever step each one is at; a product that isn't ready is named and left as it is while the others go ahead.
 */

const MAX_IN_ADDRESS = 200;
type How = "markup" | "retail" | "typed";

const plural = (n: number, one = "product", more = "products") => `${n} ${n === 1 ? one : more}`;
const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export function ActionBar({ projectId, projectName, chosen, can, usualPct, onDone, onClear, onAside, onTakeOff = null, toast, suppliers = [] }: {
  /** "Take off this project": out of the areas and off the project, asked once; the cards stay in the library (founder, 30 Dec 2026). */
  onTakeOff?: ((linkIds: string[]) => void) | null;
  /** The studio's suppliers by name, for "Set the supplier". */
  suppliers?: string[];
  /** In the list the bar stands at the far right, the checkout last (founder, 24 Dec 2026). */
  right?: boolean;
  projectId: string; projectName: string; chosen: Item[]; can: Can;
  /** The studio's usual percentage on top of the supplier price, when it has set one. */
  usualPct: string | null;
  onDone: (r: Extract<SelectResult, { ok: true }>) => void;
  onClear: () => void;
  /** "Set aside": the chosen products leave their areas and wait on the board (founder, 27 Dec 2026). */
  onAside: (linkIds: string[]) => void;
  toast: (text: string) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [pricing, setPricing] = useState(false);
  const [supplying, setSupplying] = useState(false);
  const [menu, setMenu] = useState(false);
  const [taking, setTaking] = useState(false);
  const [showing, setShowing] = useState(false);
  const [paying, setPaying] = useState(false);
  const ids = useMemo(() => chosen.map((it) => it.linkId), [chosen]);
  const n = chosen.length;
  const ready = chosen.filter(readyToOrder);
  const allApproved = n > 0 && chosen.every((it) => it.standing?.approved);

  const run = async (key: string, call: () => Promise<SelectResult>, said: (done: number) => string) => {
    if (busy) return;
    setBusy(key);
    try {
      const r = await call();
      if (r.ok) {
        onDone(r);
        toast([r.done ? said(r.done) : null, r.note].filter(Boolean).join(" ") || "Nothing to change.");
      } else toast("error" in r ? r.error : r.ask);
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

  // Escape or a click elsewhere puts the "…" menu away.
  const more = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!menu && !taking) return;
    const away = (e: PointerEvent) => { if (!more.current?.contains(e.target as Node)) { setMenu(false); setTaking(false); } };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setMenu(false); setTaking(false); } };
    document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", key, true); };
  }, [menu, taking]);
  const line = "text-left text-[13px] rounded-[8px] px-3 py-2 hover:bg-hover";
  const said = (answer: "yes" | "no") => { setMenu(false); void run("answer", () => recordAnswer({ projectId, linkIds: ids, answer }), (d) => `${plural(d)} set to "Client ${answer === "yes" ? "approved" : "rejected"}".`); };

  // The dark bar of the Library (founder, 28 Dec 2026, his pick of three, "Dark edge, dark bar"): centred at the foot, the count in serif, More and Clear as words.
  const dark = "inline-flex h-9 items-center rounded-[10px] bg-white/[0.12] px-[15px] text-[13.5px] font-medium text-white whitespace-nowrap hover:bg-white/20 disabled:opacity-50";
  if (!n) return null;
  return (
    <>
      <div role="toolbar" aria-label="Actions for the chosen products" data-action-bar data-no-gesture
        className="absolute left-1/2 -translate-x-1/2 bottom-6 z-40 max-w-[calc(100%-2rem)] rounded-[16px] bg-[#161616] text-white shadow-[0_14px_34px_rgba(22,22,22,0.28)] pl-[18px] pr-2.5 py-2 flex flex-wrap items-center gap-2">
        <span className="mr-2.5 font-display text-[21px] leading-none whitespace-nowrap" data-chosen-count>{n} chosen</span>
        {/* Three buttons only (founder, 24 Dec 2026): the rest is set in the list's own columns, and for many products at once in the "…". */}
        {can.askPrices && <button type="button" className={dark} data-act="ask" disabled={!!busy} onClick={() => go("quotes/new")}>Ask supplier for a quotation</button>}
        {can.show && <button type="button" className={dark} data-act="show" disabled={!!busy} onClick={() => { if (n > 300) { toast("Choose up to 300 products for one link."); return; } setShowing(true); }}>Show to client</button>}
        {!allApproved && can.approve && (
          <button type="button" className={dark} data-act="approve" disabled={!!busy}
            onClick={() => void run("approve", () => approve({ projectId, linkIds: ids, approved: true }), (d) => `${plural(d)} ready to order.`)}>Ready to order</button>
        )}
        {(can.setPrice || can.editRow || can.recordAnswer || can.setAside || can.unapprove || onTakeOff) && (
          <span className="relative" ref={more}>
            <button type="button" className={dark} data-act="more" aria-haspopup="menu" aria-expanded={menu} disabled={!!busy} onClick={() => setMenu((v) => !v)}>More</button>
            {menu && (
              <span role="menu" className="absolute bottom-[calc(100%+8px)] right-0 w-[210px] rounded-[12px] bg-surface text-ink border border-hairline shadow-lift p-1.5 flex flex-col" data-more-menu>
                {can.setPrice && <button type="button" role="menuitem" className={line} data-act="price" onClick={() => { setMenu(false); setPricing(true); }}>Set the client price</button>}
                {can.editRow && <button type="button" role="menuitem" className={line} data-act="supplier" onClick={() => { setMenu(false); setSupplying(true); }}>Set the supplier</button>}
                {can.recordAnswer && <button type="button" role="menuitem" className={line} data-answer="yes" onClick={() => said("yes")}>The client said yes</button>}
                {can.recordAnswer && <button type="button" role="menuitem" className={line} data-answer="no" onClick={() => said("no")}>The client said no</button>}
                {can.unapprove && ready.length > 0 && <button type="button" role="menuitem" className={line} data-act="unapprove"
                  onClick={() => { setMenu(false); void run("approve", () => approve({ projectId, linkIds: ready.map((it) => it.linkId), approved: false }), (d) => `${plural(d)} no longer ready to order.`); }}>Not ready to order</button>}
                {can.setAside && <button type="button" role="menuitem" className={line} data-act="aside"
                  onClick={() => { setMenu(false); onAside(ids); }}>Set aside</button>}
                {onTakeOff && <button type="button" role="menuitem" className={`${line} text-[#93291B]`} data-act="takeoff"
                  onClick={() => { setMenu(false); setTaking(true); }}>Take off this project</button>}
              </span>
            )}
            {taking && onTakeOff && (
              <span role="alertdialog" aria-label="Take off this project?" className="absolute bottom-[calc(100%+8px)] right-0 w-[300px] rounded-[12px] bg-surface text-ink border border-hairline shadow-lift p-4 flex flex-col" data-takeoff-ask>
                <span className="text-[13.5px] leading-snug">Take {n === 1 ? `“${chosen[0].title}”` : `${n} products`} off this project?</span>
                <span className="mt-1 text-[12.5px] leading-snug text-ink-muted">{n === 1 ? "It leaves its area and the project. It stays" : "They leave their areas and the project. They stay"} in the library.</span>
                <span className="mt-3 flex gap-2">
                  <button type="button" autoFocus className="btn-primary h-8 px-3 text-[12.5px] whitespace-nowrap" data-takeoff-yes onClick={() => { setTaking(false); onTakeOff(ids); }}>{n === 1 ? "Take it off" : "Take them off"}</button>
                  <button type="button" className="btn-quiet h-8 px-3 text-[12.5px] whitespace-nowrap" onClick={() => setTaking(false)}>{n === 1 ? "Keep it" : "Keep them"}</button>
                </span>
              </span>
            )}
          </span>
        )}
        <span className="w-px h-[22px] bg-white/25 mx-1" aria-hidden />
        <button type="button" className="h-9 rounded-[10px] px-2.5 text-[13.5px] text-[#D9D2C6] hover:bg-white/10 hover:text-white" data-act="clear" onClick={onClear}>Clear</button>
        {/* The checkout shows only for ticked products, never by itself (founder, 24 Dec 2026). */}
        {ready.length > 0 && <button type="button" className="ml-1 inline-flex h-9 items-center rounded-[10px] bg-white px-[15px] text-[13.5px] font-semibold text-[#161616] hover:bg-[#EFEAE2] disabled:opacity-50" data-checkout-open disabled={!!busy} onClick={() => setPaying(true)}>Proceed to checkout</button>}
      </div>

      {paying && <Checkout projectId={projectId} ready={ready} leftOut={chosen.filter((it) => !it.standing?.approved).length} seeCost={can.seeCost} canOrder={can.order} onDone={onDone} toast={toast} onClose={() => setPaying(false)} />}

      {pricing && (
        <PriceDialog chosen={chosen} seeCost={can.seeCost} usualPct={usualPct} onClose={() => setPricing(false)}
          onSet={(how) => {
            setPricing(false);
            void run("price", () => setPrices({ projectId, linkIds: ids, how }), (d) => `Client's price set on ${plural(d)}.`);
          }} />
      )}

      {supplying && (
        <SupplierDialog n={n} suppliers={suppliers} onClose={() => setSupplying(false)}
          onSet={(name) => { setSupplying(false); void run("supplier", () => setSupplierMany({ projectId, linkIds: ids, name }), (d) => `${name} is the supplier of ${plural(d)}.`); }} />
      )}

      {showing && (
        <ShowDialog projectId={projectId} chosen={chosen} suggested={projectName === UNNAMED_PROJECT ? "" : projectName}
          onClose={() => setShowing(false)} onMade={(r) => onDone({ ok: true, standing: r.standing, done: r.shown })}
          onFull={() => { setShowing(false); go("presentations/new"); }} />
      )}
    </>
  );
}

export function Modal({ label, onClose, children, wide = false }: { label: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label={label} data-no-gesture onClose={onClose} onCancel={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className={`m-auto rounded-[20px] bg-surface text-ink border border-hairline shadow-lift p-0 backdrop:bg-black/30 ${wide ? "w-[min(680px,calc(100vw/var(--ui,1)-2rem))]" : "w-[min(440px,calc(100vw/var(--ui,1)-2rem))]"}`}>
      <div className="p-6">{children}</div>
    </dialog>
  );
}

/** One supplier for every chosen product (founder, 28 Dec 2026): a name from the studio's list, or a new one typed. */
function SupplierDialog({ n, suppliers, onClose, onSet }: { n: number; suppliers: string[]; onClose: () => void; onSet: (name: string) => void }) {
  const [name, setName] = useState("");
  const ok = name.trim() !== "";
  const near = suppliers.filter((x) => x.toLowerCase().includes(name.trim().toLowerCase())).slice(0, 8);
  return (
    <Modal label="Set the supplier" onClose={onClose}>
      <h2 className="font-display text-[22px] leading-tight">Supplier for {plural(n)}</h2>
      <p className="mt-1 text-[13px] text-ink-secondary">For this project&apos;s lines. Products already ordered keep their supplier.</p>
      <form className="mt-4" onSubmit={(e) => { e.preventDefault(); if (ok) onSet(name.trim()); }}>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Type or choose a supplier" aria-label="Supplier" data-supplier-many className="input w-full" />
        {near.length > 0 && <div className="mt-2 flex flex-col" data-supplier-options>
          {near.map((x) => <button key={x} type="button" className="text-left text-[14px] rounded-[8px] px-3 py-2 hover:bg-hover" onClick={() => onSet(x)}>{x}</button>)}
        </div>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn-quiet border border-hairline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={!ok}>Set the supplier</button>
        </div>
      </form>
    </Modal>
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
          <span>Supplier price plus</span>
          <span className="inline-block w-[84px]"><input className="input h-9 num text-right" inputMode="decimal" value={pct} aria-label="Percentage on top of the supplier price" data-pct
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
          {plural(missing)} {missing === 1 ? "has" : "have"} no {how === "retail" ? "retail price" : "supplier price"} yet and will stay as {missing === 1 ? "it is" : "they are"}. The others go ahead.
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

/**
 * From ticked products to a link the client can open (founder, 22 Dec 2026): a name, how long it stays open, and
 * the link is there to copy into WhatsApp or an email. The studio keeps talking to its client the way it does today.
 */
export function ShowDialog({ projectId, chosen, suggested, onClose, onMade, onFull }: {
  projectId: string; chosen: Item[]; suggested: string; onClose: () => void;
  onMade: (r: Extract<ShowResult, { ok: true }>) => void; onFull: () => void;
}) {
  const [name, setName] = useState(suggested);
  const [days, setDays] = useState(14);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<Extract<ShowResult, { ok: true }> | null>(null);
  const [copied, setCopied] = useState(false);
  const noPrice = chosen.filter((it) => !it.clientPrice).length;
  const rough = chosen.filter((it) => it.clientPrice && it.roughPct).length;

  const copy = async (url: string) => {
    try { await navigator.clipboard.writeText(url); setCopied(true); window.setTimeout(() => setCopied(false), 2500); } catch { /* the link stays visible to copy by hand */ }
  };
  const make = async () => {
    if (busy || !name.trim()) return;
    setBusy(true);
    setError(null);
    const r = await showToClient({ projectId, linkIds: chosen.map((it) => it.linkId), description: name.trim(), days, localDate: localDay() })
      .catch((): ShowResult => ({ ok: false, error: "That couldn't be saved. Check your connection and try again." }));
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setMade(r);
    onMade(r);
    void copy(r.url);
  };

  if (made) {
    return (
      <Modal label="The client's link" onClose={onClose} wide>
        <h2 className="font-display text-[22px] leading-tight" data-show-made>The link is ready</h2>
        <p className="mt-1 text-[13px] text-ink-secondary">
          Send it to your client the way you usually do. They see {plural(made.shown)} in your studio&apos;s look and answer each one with a tap or a note.
          Every answer shows on the product in your list, and nothing moves until you decide.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <code data-show-url className="flex-1 min-w-[260px] font-mono text-[13px] rounded-[10px] bg-subtle border border-hairline px-3 py-2 break-all select-all">{made.url}</code>
          <button type="button" className="btn-primary min-h-[36px] text-[13px] px-4" data-show-copy onClick={() => void copy(made.url)}>{copied ? "Copied" : "Copy link"}</button>
        </div>
        {made.note && <p className="mt-3 text-[13px] text-ink-secondary" data-show-out>{made.note}</p>}
        <p className="mt-3 text-[12px] text-ink-muted">
          Anyone with this link can answer for your client, so send it only to them. Suppliers, supplier prices, web links and your notes never appear on it.
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <a href={made.url} target="_blank" rel="noreferrer" className="btn-quiet border border-hairline" data-show-open>See it as the client does</a>
          <a href={made.page} className="btn-quiet border border-hairline" data-show-page>Answers and settings</a>
          <button type="button" className="btn-primary" data-show-done onClick={onClose}>Done</button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal label="Show to the client" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void make(); }} data-show-form>
        <h2 className="font-display text-[22px] leading-tight">Show {plural(chosen.length)} to the client</h2>
        <p className="mt-1 text-[13px] text-ink-secondary">You get a link in your studio&apos;s look. Your client opens it and says what they think of each one.</p>
        <label className="block mt-4 text-[13px] text-ink-secondary" htmlFor="show-name">Title your client sees</label>
        <input id="show-name" className="input mt-1" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoFocus placeholder="Living room, first ideas" data-show-name />
        <p className="mt-1.5 text-[12px] text-ink-muted" data-show-address>
          The link will read <span className="font-mono text-ink-secondary">{slugOf(suggested) || slugOf(name) || "presentation"}</span>, from the project&apos;s name, then a few random characters to keep it private.
        </p>
        <label className="mt-3 flex items-center gap-2 text-[13px] text-ink-secondary">
          The link stays open for
          <select className="input h-9 w-auto num" value={days} onChange={(e) => setDays(Number(e.target.value))} data-show-days aria-label="Days the link stays open">
            {[7, 14, 30, 60].map((d) => <option key={d} value={d}>{d} days</option>)}
          </select>
        </label>
        {(noPrice > 0 || rough > 0) && (
          <p className="mt-3 text-[12px] text-ink-muted num" data-show-note>
            {[noPrice ? `${plural(noPrice)} ${noPrice === 1 ? "has" : "have"} no price yet and will show "Price on request".` : null,
              rough ? `${plural(rough)} will show a rough estimate.` : null].filter(Boolean).join(" ")}
          </p>
        )}
        {error && <p role="alert" className="mt-3 text-[13px] text-[var(--pill-red-ink)]" data-show-error>{error}</p>}
        <div className="mt-5 flex items-center gap-2">
          <button type="button" className="text-[12px] text-ink-muted hover:text-ink underline underline-offset-4 mr-auto" onClick={onFull} data-show-full>More options</button>
          <button type="button" className="btn-quiet" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy || !name.trim()} data-show-make>{busy ? "Making the link…" : "Make the link"}</button>
        </div>
      </form>
    </Modal>
  );
}
