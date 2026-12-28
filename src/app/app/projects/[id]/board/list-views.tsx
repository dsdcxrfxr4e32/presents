"use client";
import { SHEET_IMPORT } from "@/lib/sheet-switch";
import { boxOf, px } from "@/lib/ui-scale";
import { IconClose, IconOut, IconPencil } from "@/components/icons";
import { productHref } from "@/lib/links";
import Image from "next/image";
import Link from "next/link";
import { Fragment, useEffect, useMemo, useRef, useState, useLayoutEffect } from "react";
import { AltButton } from "./alt-button";
import { formatMoney } from "@/lib/money";
import { TILE_W, type Frame, type Item, type Placement } from "@/lib/board-geometry";
import { TileFace } from "./canvas-view";
import { CLIENT_STATUS, ClientStatus, DELIVERY_STATES, DeliveryStatus, ORDER_SEEN, OrderStatus, deliveryKey, orderSeenKey, PRICE_STATUS, PriceStatus, QUOTE_STATUS, QuoteStatus, clientKey, orderKey, priceKey, quoteKey } from "./standing";
import { TRACKING_LABEL, type Tracking } from "@/lib/tracking-labels";
import type { RowField } from "./select-actions";
import type { ClientAnswer, Standing } from "@/lib/item-steps";
import { FINISH } from "@/lib/quote-labels";

const NO_GROUP = "No type yet";
const byArrival = (a: Placement, b: Placement) => (a.id < b.id ? -1 : 1);


type Group = { key: string; name: string; items: Item[] };

/**
 * Spec 6.5 "Zone Grid": the same board as product cards, grouped by area or by type of product.
 * By type, every product appears once; by area, a product in two areas appears in both.
 */
export function GridView({ by, zones, items, placements, projectId, canAdd, selected, onToggle, onChooseMany }: {
  by: "area" | "type"; zones: Frame[]; items: Item[]; placements: Placement[]; projectId: string; canAdd: boolean;
  onSetAside: ((linkId: string) => void) | null;
  selected: Set<string>; onToggle: ((linkId: string) => void) | null; onChooseMany: ((linkIds: string[]) => void) | null;
}) {
  let groups: Group[];
  if (by === "area") {
    const byLink = new Map(items.map((it) => [it.linkId, it]));
    const sorted = [...placements].sort(byArrival);
    groups = [
      ...zones.map((z) => ({
        key: z.id, name: z.name,
        items: sorted.filter((p) => p.zoneId === z.id).map((p) => byLink.get(p.linkId)).filter((it): it is Item => Boolean(it)),
      })),
    ];
  } else {
    const m = new Map<string, Item[]>();
    for (const it of items) m.set(it.groupName ?? NO_GROUP, [...(m.get(it.groupName ?? NO_GROUP) ?? []), it]);
    // Named types in alphabetical order; what still waits to be sorted comes last.
    const last = (n: string) => (n === NO_GROUP || n === "Unsorted" ? 1 : 0);
    groups = [...m.entries()].sort(([a], [b]) => last(a) - last(b) || a.localeCompare(b)).map(([name, list]) => ({ key: name, name, items: list }));
  }

  return (
    <div className="h-full overflow-y-auto" data-grid-by={by}>
      <div className="max-w-[1180px] mx-auto px-8 py-8 space-y-10">
        {groups.length === 0 && (
          <p className="text-sm text-ink-secondary">
            {by === "area" ? "No areas or products yet." : "No products yet."}{canAdd && <> Drop pictures or web links here, or <Link href={`/app/library/new?project=${projectId}`} className="underline underline-offset-4">add a product</Link>.</>}
          </p>
        )}
        {groups.map((g) => (
          <section key={g.key} data-group={g.name}>
            <h2 className="font-display text-[26px] leading-tight">
              {g.name} <span className="font-sans text-xs text-ink-muted num align-middle ml-1">{g.items.length}</span>
              {onChooseMany && g.items.length > 0 && (
                <button type="button" className="font-sans text-xs text-ink-muted hover:text-ink underline underline-offset-4 align-middle ml-3" data-choose-all={g.key}
                  onClick={() => onChooseMany(g.items.map((it) => it.linkId))}>{g.items.every((it) => selected.has(it.linkId)) ? "Let go" : "Choose all"}</button>
              )}
            </h2>
            {g.items.length === 0 ? (
              <p className="mt-2 text-sm text-ink-muted">Nothing in this area yet.</p>
            ) : (
              <ul className="mt-5 flex flex-wrap gap-x-[22px] gap-y-6">
                {/* The same tile as on the board (founder, 24 Dec 2026): photo, step, number of pieces, name and brand. */}
                {g.items.map((it) => (
                  <li key={`${g.key}-${it.linkId}`} data-link={it.linkId} data-chosen={selected.has(it.linkId) || undefined} className="group relative" style={{ width: TILE_W }}>
                    <Link href={productHref(it.cardId, projectId, "board")} className="block" aria-label={`Open ${it.title}`} data-grid-tile>
                      <TileFace item={it} count={1} chosen={selected.has(it.linkId)} />
                    </Link>
                    {onToggle && (
                      <label className={`absolute left-1.5 top-1.5 h-6 w-6 grid place-items-center rounded-full bg-surface/95 shadow-card cursor-pointer ${selected.has(it.linkId) ? "" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"}`}>
                        <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--ink-primary)]" checked={selected.has(it.linkId)} onChange={() => onToggle(it.linkId)} aria-label={`Choose ${it.title}`} data-choose />
                      </label>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

/** Spec 6.5 "Table List": every product on the project in one table. */
/** True on a phone-sized screen, where the list is laid out as cards. Starts false, so the first paint matches the server's. */
export function usePhone() {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(max-width: 767px)");
    const on = () => setPhone(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return phone;
}

type Move = "down" | "right" | "left" | null;
const WIDTHS_KEY = "presents.list.widths";
const WHO_ORDERS: Record<string, string> = { studio: "Studio", client: "Client", contractor: "Contractor" };

/** A column heading whose right edge is dragged to set the column's width; a double click gives the width back to the list. */

/** Which choice of the pencil's menu a client status stands for. */
const SAID_OF: Record<string, string> = { none: "never", sent: "asked", yes: "yes", changes: "price", no: "no" };

/** Holds a small window of ours to its cell: fixed to the screen, so the table's own scrolling never cuts it. Escape and a click elsewhere are told to the caller. */
function useAtCell(onAway: () => void, onEscape: () => void) {
  const box = useRef<HTMLDivElement>(null);
  const told = useRef({ onAway, onEscape }); told.current = { onAway, onEscape };
  // Fixed to the screen under its cell, so the table's own scrolling never cuts it and it follows its cell; it opens upwards near the foot of the page.
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current, anchor = el?.parentElement;
    if (!el || !anchor) return;
    // It follows its cell when the page or the table scrolls.
    const place = () => {
      const by = boxOf(anchor), h = el.offsetHeight, w = el.offsetWidth;
      setAt({ left: Math.max(8, Math.min(by.left, px(window.innerWidth) - w - 8)), top: by.bottom + 4 + h > px(window.innerHeight) - 8 ? Math.max(8, by.top - 4 - h) : by.bottom + 4 });
    };
    place();
    window.addEventListener("scroll", place, true); window.addEventListener("resize", place);
    const away = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) told.current.onAway(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); told.current.onEscape(); } };
    document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", key, true); };
  }, []);
  return { box, style: at ? { left: at.left, top: at.top } : { left: 0, top: 0, visibility: "hidden" as const } };
}

/**
 * A small menu of our own under a pill (founder, 24 Dec 2026): a click on a line saves it, and Escape or a click
 * elsewhere puts it away and leaves things as they were. The one in force carries a check.
 */
function PickMenu({ label, name, options, current, onPick, onClose, foot }: {
  /** A last line that does something else than setting the value. */
  foot?: { text: string; run: () => void };
  label: string; name: string; options: [string, string][]; current: string | null; onPick: (v: string) => void; onClose: () => void;
}) {
  const { box, style } = useAtCell(onClose, onClose);
  useEffect(() => { box.current?.querySelector<HTMLButtonElement>("[aria-checked='true'], button")?.focus({ preventScroll: true }); }, [box]);
  return (
    <div ref={box} role="menu" aria-label={label} {...{ [`data-${name}`]: "" }} style={style} className="fixed z-50 min-w-[190px] rounded-[12px] border border-hairline bg-surface shadow-lift p-1 text-left whitespace-nowrap">
      {options.map(([v, l]) => (
        <button key={v} type="button" role="menuitemradio" aria-checked={current === v} data-value={v} onClick={() => onPick(v)}
          className={`w-full flex items-center justify-between gap-4 rounded-[8px] px-2.5 py-1.5 text-[13px] hover:bg-hover focus:bg-hover focus:outline-none ${current === v ? "text-ink font-medium" : "text-ink-secondary"}`}>
          <span>{l}</span>{current === v && <span aria-hidden>✓</span>}
        </button>
      ))}
      {foot && <button type="button" role="menuitem" data-menu-foot onClick={foot.run} className="mt-1 w-full border-t border-hairline px-2.5 pt-2.5 pb-1.5 text-left text-[13px] font-medium text-ink hover:underline underline-offset-4 focus:outline-none">{foot.text}</button>}
    </div>
  );
}

/**
 * How many the project needs, in a small window (founder, 24 Dec 2026): − and +, or a number typed over. Done, Enter
 * and a click elsewhere keep the number; Escape leaves it as it was. It is saved once, when the window closes.
 */
function QtyPop({ title, value, ordered = false, onSave, onClose }: { title: string; value: number; ordered?: boolean; onSave: (v: string) => void; onClose: () => void }) {
  const [text, setText] = useState(String(value));
  // Founder, 28 Dec 2026 ("Ask once, then note it"): a number changed after the order is asked about once.
  const [ask, setAsk] = useState(false);
  const n = Number(text.trim().replace(",", ".")), ok = text.trim() !== "" && Number.isFinite(n) && n > 0;
  const keep = () => { if (ok && n !== value && ordered && !ask) { setAsk(true); return; } onClose(); if (ok && n !== value) onSave(text.trim()); };
  const { box, style } = useAtCell(keep, onClose);
  // Focused once it stands in its place; a hidden window can't take the cursor.
  const placed = !("visibility" in style);
  useEffect(() => { if (placed) box.current?.querySelector("input")?.select(); }, [placed, box]);
  const step = (by: 1 | -1) => setText(String(Math.round(((ok ? n : 0) + by) * 100) / 100));
  const round = "h-11 w-11 shrink-0 grid place-items-center rounded-full border border-hairline bg-surface text-[22px] leading-none text-ink hover:bg-hover hover:border-strong disabled:opacity-35";
  return (
    <div ref={box} role="dialog" aria-label={`Quantity of ${title}`} data-qty-pop style={style} className="fixed z-50 w-[248px] rounded-[18px] border border-hairline bg-surface shadow-lift p-4 text-left whitespace-normal">
      <p className="text-[12px] text-ink-muted">Quantity</p>
      <p className="font-name text-[17px] leading-tight line-clamp-2">{title}</p>
      {ask ? (
        <div data-qty-ask>
          <p className="mt-3 text-[15px] leading-snug">{value} {value === 1 ? "is" : "are"} ordered. Change to {n}?</p>
          <p className="mt-1 text-[13px] text-ink-secondary">The order itself does not change. The line will say it was {value} when ordered.</p>
          <div className="mt-3 flex gap-2">
            <button type="button" data-qty-yes className="btn-primary flex-1 justify-center whitespace-nowrap" onClick={() => { onClose(); onSave(text.trim()); }}>Yes, change</button>
            <button type="button" data-qty-no className="btn-quiet border border-hairline flex-1 justify-center whitespace-nowrap" onClick={onClose}>Keep {value}</button>
          </div>
        </div>
      ) : <form onSubmit={(e) => { e.preventDefault(); if (ok) keep(); }}>
        <div className="mt-3 flex items-center gap-2">
          <button type="button" data-qty-less aria-label="One fewer" disabled={!ok || n <= 1} onClick={() => step(-1)} className={round}>−</button>
          <input value={text} onChange={(e) => setText(e.target.value)} inputMode="decimal" aria-label="Quantity" aria-invalid={!ok} className="input h-11 min-w-0 flex-1 num text-center text-[20px]" />
          <button type="button" data-qty-more aria-label="One more" onClick={() => step(1)} className={round}>+</button>
        </div>
        <button type="submit" disabled={!ok} className="btn-primary mt-3 w-full justify-center">Done</button>
      </form>}
    </div>
  );
}

/**
 * What the line must not let her miss (founder, 28 Dec 2026), said in the notes column and its window: the supplier
 * cannot supply it, the supplier price rose after the client's yes, the price's last valid day, a number changed
 * after the order. Each is information; she decides what follows.
 */
function lineFacts(it: Item): { key: string; head: string; text: string; red: boolean }[] {
  const st = it.standing, q = st?.quote, out: { key: string; head: string; text: string; red: boolean }[] = [];
  if (q?.state === "unavailable") out.push({ key: "gone", head: "Supplier:", text: q.why ? `\u201C${q.why}\u201D` : "not available", red: true });
  if (st?.costWas && st.cost && Number(st.cost) > Number(st.costWas)) out.push({ key: "up", head: "Supplier price up:", text: `${formatMoney(st.costWas, st.currency)} to ${formatMoney(st.cost, st.currency)}`, red: true });
  if (q?.validUntil && (st?.tracking ?? "not_ordered") === "not_ordered") {
    const left = Math.ceil((Date.parse(q.validUntil) - Date.now()) / 86_400_000);
    out.push(left < 0 ? { key: "valid", head: "Price was valid until", text: day(q.validUntil), red: true } : { key: "valid", head: "Price valid until", text: day(q.validUntil), red: left <= 7 });
  }
  if (st?.orderedQty && Number(st.orderedQty) !== Number(it.quantity ?? 1)) out.push({ key: "qty", head: "Quantity:", text: `was ${Number(st.orderedQty)} when ordered`, red: false });
  return out;
}

/** What the client said on an older link beside a yes or a no. */
const REMARK: Record<string, string> = { price: "Unsure about the price", cheaper: "Wants something cheaper" };

/**
 * Everything written about a product, on one line (founder, 25 Dec 2026, his pick of three): the studio's note for this
 * project, then the client's words with their day, then the days of the supplier's quote. What doesn't fit ends in "…",
 * and a click opens a small window with all of it, where the note is typed and a quote's day is set.
 */
function NotesCell({ item: it, open, onOpen, onClose, onTab, onSave, onQuoteDay }: {
  item: Item; open: boolean; onOpen: () => void; onClose: () => void; onTab: (m: Move) => void;
  onSave: ((text: string) => Promise<boolean>) | null; onQuoteDay: ((value: string) => void) | null;
}) {
  const [saving, setSaving] = useState<string | null>(null);
  const client = it.standing?.client ?? null, said = it.clientNote, q = it.standing?.quote, k = quoteKey(it);
  const mine = saving ?? it.notes ?? "";
  const remark = client?.via === "link" ? REMARK[client.answer] : undefined;
  const at = client?.at ?? said?.at;
  const quote = k === "received" ? `${day(q!.receivedOn!)}${q!.askedOn ? `, asked ${day(q!.askedOn)}` : ""}` : k === "asked" && q?.askedOn ? `asked ${day(q.askedOn)}` : null;
  const facts = lineFacts(it);
  const save = (text: string) => { const next = text.trim(); if (!onSave || next === (it.notes ?? "").trim()) return; setSaving(next); void onSave(next).finally(() => setSaving(null)); };
  const parts = [
    mine && <span key="mine" className="min-w-[120px] shrink-[3] truncate" data-note-mine>{mine}</span>,
    at && <span key="client" className="min-w-[110px] truncate" data-client-when>{said || remark
      ? <><b className="font-semibold">Client, {day(at)}:</b> {remark}{remark && said ? ". " : ""}{said && <span data-client-note>&ldquo;{said.body}&rdquo;</span>}</>
      : <><b className="font-semibold">Client:</b> {day(at)}</>}</span>,
    quote && <span key="quote" className="shrink-0 whitespace-nowrap" data-quote-when><b className="font-semibold">Quotation:</b> {quote}</span>,
    ...facts.map((f) => <span key={f.key} className={`${f.key === "gone" ? "min-w-[110px] truncate" : "shrink-0 whitespace-nowrap"} num`} style={f.red ? { color: "#93291B" } : undefined} {...{ [`data-note-${f.key}`]: "" }}><b className="font-semibold">{f.head}</b> {f.text}</span>),
  ].filter(Boolean) as React.ReactElement[];
  if (!parts.length && !onSave) return null;
  void facts;
  return (
    <span className="relative block">
      <button type="button" onClick={onOpen} data-cell="notes" aria-haspopup="dialog" aria-label={`Notes on ${it.title}. Click to read them all${onSave ? " or write" : ""}`}
        className={`flex w-[calc(100%+16px)] min-h-[32px] items-center rounded-[8px] px-2 -mx-2 py-1 border text-left whitespace-nowrap overflow-hidden hover:border-hairline hover:bg-surface focus-visible:border-strong ${open ? "border-strong bg-surface" : "border-transparent"}`}>
        {parts.length ? parts.flatMap((p, i) => (i ? [<span key={`bar${i}`} aria-hidden className="mx-2.5 h-3.5 w-px shrink-0 bg-[var(--border-strong)]" />, p] : [p])) : <span className="text-ink-muted">Add a note</span>}
      </button>
      {open && <NotesPop item={it} mine={mine} remark={remark} onSave={onSave ? save : null} onClose={onClose} onTab={onTab} onQuoteDay={onQuoteDay} />}
    </span>
  );
}

function NotesPop({ item: it, mine, remark, onSave, onClose, onTab, onQuoteDay }: {
  item: Item; mine: string; remark?: string; onSave: ((text: string) => void) | null; onClose: () => void; onTab: (m: Move) => void; onQuoteDay: ((value: string) => void) | null;
}) {
  const [text, setText] = useState(mine);
  const keep = () => { onSave?.(text); onClose(); };
  const { box, style } = useAtCell(keep, onClose);
  const placed = !("visibility" in style);
  useLayoutEffect(() => { if (!placed) return; const t = box.current?.querySelector("textarea"); t?.focus(); t?.setSelectionRange(t.value.length, t.value.length); }, [placed, box]);
  const client = it.standing?.client ?? null, said = it.clientNote, q = it.standing?.quote, k = quoteKey(it);
  const head = "text-[13px] text-ink-secondary";
  const when = (key: "received" | "asked", iso: string, byApp: boolean | undefined) => (onQuoteDay && !byApp && k === key
    ? <DayCell value={iso} label={key === "received" ? "The day the quotation came" : "The day the supplier was asked"} onSave={(d) => onQuoteDay(`${key}:${d}`)} /> : day(iso));
  return (
    <div ref={box} role="dialog" aria-label={`Notes on ${it.title}`} data-notes-pop style={style} className="fixed z-50 w-[420px] max-w-[calc(100vw-16px)] rounded-[18px] border border-hairline bg-surface shadow-lift p-4 text-left text-[15px] leading-snug whitespace-normal">
      {onSave ? (
        <form onSubmit={(e) => { e.preventDefault(); keep(); }}>
          <label className="block"><span className={head}>Your note for this project</span>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={2000} placeholder="Add a note" data-cell-input="notes" className="input mt-1 w-full h-auto py-2 px-2.5 text-[15px] leading-snug resize-none [field-sizing:content] min-h-[76px] max-h-[260px]"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); keep(); }
                else if (e.key === "Tab") { e.preventDefault(); onSave(text); onTab(e.shiftKey ? "left" : "right"); }
              }} /></label>
          <button type="submit" className="btn-primary mt-2 w-full justify-center">Done</button>
        </form>
      ) : mine && <><p className={head}>Note for this project</p><p className="mt-1 whitespace-pre-line">{mine}</p></>}
      {(client || said) && (
        <div className="mt-3 border-t border-hairline pt-3 first:mt-0 first:border-0 first:pt-0" data-pop-client>
          <p className={`${head} num`}>Client, {day((client?.at ?? said?.at)!)}{client?.via === "link" ? ", on a link" : ""}</p>
          <p className="mt-1">{CLIENT_STATUS[clientKey(it)]}{remark ? `. ${remark}` : ""}</p>
          {said && <p className="mt-1 max-h-[200px] overflow-y-auto whitespace-pre-line">&ldquo;{said.body}&rdquo;{said.more > 0 && <span className="ml-1.5 text-ink-secondary num">and {said.more} more</span>}</p>}
        </div>
      )}
      {lineFacts(it).map((f) => (
        <div key={f.key} className="mt-3 border-t border-hairline pt-3 first:mt-0 first:border-0 first:pt-0 num" data-pop-fact={f.key}>
          <p style={f.red ? { color: "#93291B" } : undefined}><b className="font-semibold">{f.head}</b> {f.text}</p>
          {f.key === "up" && <p className="mt-1 text-[13px] text-ink-secondary">The client price stays as the client agreed it. Type a new one in the Client price column when you have told them.</p>}
        </div>
      ))}
      {(k === "received" || k === "asked") && (q?.receivedOn || q?.askedOn) && (
        <div className="mt-3 border-t border-hairline pt-3 first:mt-0 first:border-0 first:pt-0 num" data-pop-quote>
          <p className={head}>Supplier quotation</p>
          <p className="mt-1">{k === "received" && q!.receivedOn && <>Came {when("received", q!.receivedOn, q!.appReceived)}{q!.askedOn && ", "}</>}{q!.askedOn && <>{k === "received" ? "asked" : "Asked"} {when("asked", q!.askedOn, q!.appAsked)}</>}</p>
        </div>
      )}
    </div>
  );
}

/** The least a column takes, so the headings keep their places when every area is folded away. */
const orderSeen = orderSeenKey;
const COL_LABEL: Record<string, string> = { area: "Area", quantity: "Quantity", supplier: "Supplier", shop: "Retail price", quote: "Supplier quotation", cost: "Supplier price", price: "Client price", total: "Total", profit: "Profit", client: "Client Status", orderedby: "Ordered By", ostatus: "Order status", delivery: "Estimated delivery", dstatus: "Delivery Status", notes: "Notes for this project" };
const COL_MIN: Record<string, number> = { product: 424, area: 216, quantity: 118, supplier: 216, shop: 143, quote: 216, cost: 158, price: 163, total: 130, profit: 128, notes: 620, client: 216, orderedby: 216, ostatus: 216, delivery: 264, dstatus: 216, ready: 216 };

/** A heading stays on top while the lines scroll under it. */
const FROZEN = "sticky top-0 z-20 bg-subtle shadow-[inset_0_-1px_0_var(--border-hairline)]";

/** What the arrow in a heading opens (founder, 27 Dec 2026, his pick of three, "An arrow in each heading"): tick boxes for the column's values, several at once, and "Hide this column". */
// The one look of every filter menu in the list (founder, 28 Dec 2026, his pick of three, "Quiet rows, check at right", then "same for all filters in the List"):
// no tick boxes; a serif title, each value a plain row with the number of products that carry it, a ticked row on a soft band with a drawn check at its right.
const MENU_BOX = "absolute top-full mt-1.5 z-50 w-[320px] rounded-[14px] border border-strong bg-surface pb-2 text-left font-sans text-[14px] font-normal tracking-normal text-ink shadow-[0_14px_34px_rgba(45,37,31,0.16)]";
function QuietRows({ title, opts, on, count, tick, clear, name }: { title: string; opts: [string, string][]; on: string[]; count: (v: string) => number; tick: (v: string) => void; clear: () => void; name: string }) {
  return (<>
    <div className="flex items-baseline gap-3 px-4 pt-3.5 pb-1.5">
      <span className="font-display text-[21px] leading-tight text-ink">{title}</span>
      {on.length > 0 && <span className="num ml-auto whitespace-nowrap text-[12.5px] text-ink-muted">{on.length} of {opts.length} · <button type="button" className="underline underline-offset-2 hover:text-ink" onClick={clear} data-col-clear={name}>Show all</button></span>}
    </div>
    <div className="max-h-[340px] overflow-y-auto px-1.5 [scrollbar-width:thin]">
      {opts.map(([v, l]) => {
        const ticked = on.includes(v);
        return (
          <button key={v} type="button" role="menuitemcheckbox" aria-checked={ticked} title={l} onClick={() => tick(v)} data-col-tick={v}
            className={`mb-px flex h-[38px] w-full items-center gap-3 rounded-[9px] px-2.5 text-left ${ticked ? "bg-[#EFEAE2] font-semibold text-[#161616]" : "text-[#4A423B] hover:bg-hover"}`}>
            <span className="min-w-0 flex-1 truncate">{l}</span>
            <span className="num shrink-0 text-[12.5px] font-normal text-ink-muted">{count(v)}</span>
            <span className="grid w-[14px] shrink-0 place-items-center" aria-hidden>
              {ticked && <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="#161616" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 7.4l3 3 6-6.6" /></svg>}
            </span>
          </button>
        );
      })}
    </div>
  </>);
}
// A filter that has no column of its own (Price) opens the same menu from a button above the list.
function BarFilter({ label, title, value, set, options, count, name }: { label: string; title: string; value: string | null; set: (v: string | null) => void; options: [string, string][]; count: (v: string) => number; name: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", away); window.addEventListener("keydown", key);
    return () => { window.removeEventListener("pointerdown", away); window.removeEventListener("keydown", key); };
  }, [open]);
  const said = options.find(([v]) => v === value)?.[1];
  return (
    <span ref={ref} className="relative inline-flex">
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} data-filter={name}
        className={`inline-flex h-8 items-center gap-1.5 rounded-[10px] border bg-surface pl-3 pr-2 text-[12.5px] text-ink hover:border-strong ${value || open ? "border-strong font-medium" : "border-hairline"}`}>
        {label}{said ? `: ${said}` : ""}
        <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 4.5l3 3 3-3" /></svg>
      </button>
      {open && <div role="menu" data-bar-menu={name} className={`${MENU_BOX} left-0`}>
        <QuietRows title={title} opts={options} on={value ? [value] : []} count={count} tick={(v) => set(v === value ? null : v)} clear={() => set(null)} name={name} />
      </div>}
    </span>
  );
}
type ColMenu = { open: string | null; setOpen: (k: string | null) => void; hidden: string[]; hide: (k: string) => void; options: (k: string) => [string, string][] | null; ticks: Record<string, string[]>; tick: (k: string, v: string) => void; clear: (k: string) => void; count: (k: string, v: string) => number; title: (k: string) => string };
function ColHead({ k, className, right = false, widths, onWidth, menu, children }: {
  k: string; className: string; right?: boolean; widths: Record<string, number>; onWidth: (k: string, w: number | null) => void; menu?: ColMenu; children: React.ReactNode;
}) {
  const ref = useRef<HTMLTableCellElement>(null);
  if (menu?.hidden.includes(k)) return null;
  const open = menu?.open === k, on = (menu?.ticks[k]?.length ?? 0) > 0, opts = menu ? menu.options(k) : null;
  const arrow = menu && (
    <button type="button" data-col-arrow={k} aria-haspopup="menu" aria-expanded={open} aria-label={`Filter or hide the column ${typeof children === "string" ? children : k}`} title="Filter or hide this column"
      onClick={() => menu.setOpen(open ? null : k)}
      className={`inline-grid h-[22px] w-[22px] place-items-center rounded-[6px] align-middle ${right ? "mr-1.5" : "ml-1.5"} ${open || on ? "bg-[#161616] text-white" : "text-ink-secondary opacity-0 hover:bg-hover group-hover/th:opacity-100 focus-visible:opacity-100"}`}>
      <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 4.5l3 3 3-3" /></svg>
    </button>
  );
  const w = widths[k];
  const start = (e: React.PointerEvent) => {
    e.preventDefault();
    const from = px(e.clientX), was = ref.current ? boxOf(ref.current).width : 120;
    const move = (m: PointerEvent) => onWidth(k, Math.min(900, Math.max(60, was + px(m.clientX) - from)));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); document.body.style.cursor = ""; };
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  return (
    <th ref={ref} data-col={k} data-stick={k === "product" ? "product" : undefined} className={`${className} ${FROZEN} group/th ${right ? "text-right" : ""} ${open ? "!z-40" : ""}`} style={w ? { width: w, minWidth: w, maxWidth: w } : { minWidth: COL_MIN[k] }}>
      {right && arrow}{children}{!right && arrow}
      {menu && open && (
        <div role="menu" data-col-menu={k} className={`${MENU_BOX} ${right ? "right-2" : "left-2"}`}>
          {opts && opts.length > 0 && <>
            <QuietRows title={menu.title(k)} opts={opts} on={menu.ticks[k] ?? []} count={(v) => menu.count(k, v)} tick={(v) => menu.tick(k, v)} clear={() => menu.clear(k)} name={k} />
            <div className="mt-2 h-px bg-[var(--border-hairline)]" />
          </>}
          <div className="px-1.5 pt-1.5">
            <button type="button" role="menuitem" className="flex h-[36px] w-full items-center gap-2.5 rounded-[9px] px-2.5 text-[13.5px] text-ink-muted hover:bg-hover hover:text-ink" onClick={() => { menu.hide(k); menu.setOpen(null); }} data-col-hide={k}>
              <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d="M1.5 8c1.2-2.6 3.6-4.2 6.5-4.2S13.3 5.4 14.5 8c-1.2 2.6-3.6 4.2-6.5 4.2S2.7 10.6 1.5 8z" /><circle cx="8" cy="8" r="1.9" /><path d="M2.5 13.5l11-11" /></svg>
              Hide this column
            </button>
          </div>
        </div>
      )}
      <span role="separator" aria-orientation="vertical" aria-label="Drag to set the column's width" title="Drag to set the width. Double click to reset." data-col-edge={k}
        onPointerDown={start} onDoubleClick={() => onWidth(k, null)}
        className="absolute right-0 top-1 bottom-1 w-[9px] cursor-col-resize after:absolute after:right-[4px] after:top-1 after:bottom-1 after:w-px after:bg-[var(--border-strong)] after:opacity-40 hover:after:opacity-100" />
    </th>
  );
}
const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };
const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(new Date(iso));

/** Today where she is, not in UTC. */
const todayHere = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };

/** The three marks of the Photos switch, drawn like the Library's size buttons: a line with a large photo, lines with small ones, lines alone. */
function PhotoMark({ size }: { size: "large" | "small" | "none" }) {
  const rows = [1.5, 6.5, 11.5];
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden fill="currentColor">
      {size === "large" && <><rect x="0.8" y="3.5" width="9" height="9" rx="1.6" /><rect x="11.6" y="7" width="3.6" height="2" rx="1" /></>}
      {size === "small" && rows.map((y) => <g key={y}><rect x="0.8" y={y} width="3" height="3" rx="0.9" /><rect x="5.6" y={y + 0.5} width="9.6" height="2" rx="1" /></g>)}
      {size === "none" && rows.map((y) => <rect key={y} x="0.8" y={y + 0.5} width="14.4" height="2" rx="1" />)}
    </svg>
  );
}

const fullDay = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
const plusDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/**
 * When a product should arrive (founder, 27 Dec 2026, his pick of three: "Worked out by itself"). A day set by hand
 * wins; else the day of the order plus the supplier's lead time, said as "about"; before the order only the lead
 * time itself. A click sets a day, and a day that has passed without delivery reads late, in red.
 */
/** A delivery day that has passed while the product has not arrived. */
export function lateOf(it: Item): boolean {
  const on = it.deliveryDate ?? (it.orderDate && it.leadDays ? plusDays(it.orderDate, it.leadDays) : null);
  const t = it.standing?.tracking ?? "not_ordered";
  return !!on && t !== "delivered" && t !== "not_ordered" && on < todayHere();
}
function DeliveryCell({ item: it, onSave }: { item: Item; onSave: ((v: string) => void) | null }) {
  const [text, setText] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const open = text != null;
  useEffect(() => { if (open) { box.current?.focus(); try { box.current?.showPicker(); } catch { /* typed instead */ } } }, [open]);
  const set = it.deliveryDate ?? null, days = it.leadDays ?? null;
  const worked = !set && it.orderDate && days ? plusDays(it.orderDate, days) : null;
  const on = set ?? worked;
  const arrived = it.standing?.tracking === "delivered";
  const late = !!on && !arrived && on < todayHere();
  const lead = days ? (days >= 14 ? `${Math.round(days / 7)} weeks` : `${days} ${days === 1 ? "day" : "days"}`) : null;
  const words = on ? `${worked ? "about " : ""}${fullDay(on)}${late ? " · late" : ""}` : lead ? `${lead} after the order` : it.leadText ? it.leadText : onSave ? "Set a date" : "";
  const save = () => { const v = text ?? ""; setText(null); if (onSave && v !== (set ?? "") && (!v || /^20\d{2}-\d{2}-\d{2}$/.test(v))) onSave(v); };
  // A day picked in the calendar saves by itself a moment later, as the quote's day does.
  const later = useRef<() => void>(() => {});
  later.current = save;
  useEffect(() => {
    if (text == null || text === (set ?? "") || !/^20\d{2}-\d{2}-\d{2}$/.test(text)) return;
    const t = window.setTimeout(() => later.current(), 900);
    return () => window.clearTimeout(t);
  }, [text, set]);
  if (open) return (
    <span className="inline-flex items-center gap-2">
      <input ref={box} type="date" value={text} aria-label={`Estimated delivery of ${it.title}`} onChange={(e) => setText(e.target.value)} data-delivery-input
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setText(null); } }}
        className="h-8 rounded-[8px] border border-strong bg-surface px-1.5 text-[14px] text-ink" />
      <button type="button" className="text-[14px] font-medium text-ink underline underline-offset-2" onClick={save}>Done</button>
      {set && <button type="button" className="text-[14px] text-ink-muted underline underline-offset-2" onClick={() => { setText(null); onSave?.(""); }}>Clear</button>}
    </span>
  );
  const tone = late ? "text-[#C23A2B] font-medium" : on ? "text-ink" : "text-ink-muted";
  if (!onSave) return <span className={`truncate ${tone}`}>{words}</span>;
  return (
    <button type="button" className={`block max-w-full truncate rounded-[8px] px-2 -mx-2 py-1 text-left hover:bg-hover ${tone}`} data-delivery-set
      title={worked ? "Worked out from the day of the order and the supplier's lead time. Click to set the day yourself." : set ? "Click to change the day" : "Click to set the day"}
      aria-label={`Estimated delivery of ${it.title}: ${words}. Click to change`} onClick={() => setText(on ?? "")}>{words}</button>
  );
}

/** A day under a pill: a click opens the calendar to set another. A picked day saves by itself, Escape leaves it. */
function DayCell({ value, label, onSave }: { value: string; label: string; onSave: (d: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const open = text != null;
  useEffect(() => { if (open) { box.current?.focus(); try { box.current?.showPicker(); } catch { /* typed instead */ } } }, [open]);
  // A day picked in the calendar saves by itself a moment later; typing the parts one by one has time to finish.
  const later = useRef<() => void>(() => {});
  useEffect(() => {
    if (text == null || text === value || !/^20\d{2}-\d{2}-\d{2}$/.test(text)) return;
    const t = window.setTimeout(() => later.current(), 900);
    return () => window.clearTimeout(t);
  }, [text, value]);
  const save = () => { setText(null); if (text && /^20\d{2}-\d{2}-\d{2}$/.test(text) && text !== value) onSave(text); };
  later.current = save;
  if (text == null) return <button type="button" className="underline decoration-dotted underline-offset-2 hover:text-ink" title="Change the day" aria-label={`${label}: ${day(value)}. Click to change`} onClick={() => setText(value)} data-day>{day(value)}</button>;
  return <input ref={box} type="date" value={text} max={todayHere()} aria-label={label} onChange={(e) => setText(e.target.value)} onBlur={save} data-day-input
    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setText(null); } }}
    className="h-7 rounded-[8px] border border-strong bg-surface px-1.5 text-[12px] text-ink" />;
}

/**
 * One cell of the list, typed over like a cell in a sheet: click, type, Enter. Enter goes down, Tab goes across,
 * Escape leaves it as it was. The row shows what was typed while it is being saved.
 */
function EditCell({ field, label, value, active, onStart, onSave, onMove, children, align = "left", listId, numeric = false, placeholder }: {
  field: RowField; label: string; value: string; active: boolean; onStart: () => void; onSave: (next: string) => Promise<boolean>; onMove: (m: Move) => void;
  children: React.ReactNode; align?: "left" | "right"; listId?: string; numeric?: boolean; placeholder: string;
}) {
  const [text, setText] = useState(value);
  const [saving, setSaving] = useState<string | null>(null);
  const done = useRef(false);
  useEffect(() => { if (active) { setText(value); done.current = false; } }, [active, value]);
  const commit = (move: Move) => {
    if (done.current) return;
    done.current = true;
    const next = text.replace(/\s+/g, " ").trim();
    onMove(move);
    if (next === value.trim()) return;
    setSaving(next);
    void onSave(next).finally(() => setSaving(null));
  };
  if (!active) {
    return (
      <button type="button" onClick={onStart} data-cell={field} aria-label={`${label}: ${value || "empty"}. Click to change`}
        className={`block w-[calc(100%+16px)] min-h-[32px] rounded-[8px] px-2 -mx-2 py-1 border border-transparent hover:border-hairline hover:bg-surface focus-visible:border-strong cursor-text truncate min-w-0 ${align === "right" ? "text-right" : "text-left"}`}>
        {saving != null ? <span className="text-ink-muted">{saving || "\u00a0"}</span> : value ? children : <span className="text-ink-muted">{placeholder}</span>}
      </button>
    );
  }
  return (
    <input autoFocus value={text} aria-label={label} data-cell-input={field} list={listId} inputMode={numeric ? "decimal" : undefined} placeholder={placeholder}
      onChange={(e) => setText(e.target.value)} onFocus={(e) => e.currentTarget.select()} onBlur={() => commit(null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); commit("down"); }
        else if (e.key === "Tab") { e.preventDefault(); commit(e.shiftKey ? "left" : "right"); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done.current = true; onMove(null); }
      }}
      className={`input h-8 w-[calc(100%+16px)] min-w-[84px] px-2 -mx-2 text-[15px] ${numeric ? "num" : ""} ${align === "right" ? "text-right" : ""}`} />
  );
}

/**
 * The project as one light list (founder, 22 Dec 2026): each line is a product's photo and name, then its area,
 * price, note and what the client said. Every column always shows (founder, 24 Dec 2026: no "Fewer columns"),
 * and the shop's page is an arrow beside the name; its address is kept on the product.
 */
/**
 * A quote that waits (founder, 28 Dec 2026, his pick of three, "Yellow pill, small window"): one yellow pill in the
 * list's own shape, "Review €299.00"; a click opens a small window with what the supplier said, the quotation
 * itself and Accept. The price counts only once a person accepts.
 */
function WaitingQuote({ w, onAccept, href, linkId, now, ordered }: { now?: string | null; ordered?: boolean; w: NonNullable<Standing["waiting"]>; onAccept: ((quoteId: string, linkId?: string, reject?: boolean) => Promise<void>) | null; href: string; linkId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative flex justify-end" data-quote-waits>
      <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} title={`Review the quotation from ${w.supplier}`}
        className="pill pill-waiting pill-press whitespace-nowrap">Review{w.price ? ` ${formatMoney(w.price, w.currency)}` : ""}</button>
      {open && <WaitingPop w={w} now={now} ordered={ordered} onAccept={onAccept} href={href} linkId={linkId} onClose={() => setOpen(false)} />}
    </span>
  );
}
function WaitingPop({ w, onAccept, href, linkId, onClose, now, ordered }: { now?: string | null; ordered?: boolean; w: NonNullable<Standing["waiting"]>; onAccept: ((quoteId: string, linkId?: string, reject?: boolean) => Promise<void>) | null; href: string; linkId: string; onClose: () => void }) {
  const { box, style } = useAtCell(onClose, onClose);
  const [busy, setBusy] = useState(false);
  const line = "flex items-baseline justify-between gap-4 py-1";
  const [sure, setSure] = useState(false);
  const go = (only?: string, reject?: boolean) => { if (!onAccept) return; setBusy(true); void onAccept(w.quoteId, only, reject).finally(() => { setBusy(false); onClose(); }); };
  // Founder, 28 Dec 2026 ("Supplier follows the accepted price"): accepting another supplier's price makes them the
  // line's supplier. The window says so, and asks once when the product is already ordered from somebody else.
  const other = !!now && now !== w.supplier;
  const [swap, setSwap] = useState(false);
  const accept = (only?: string) => { if (other && ordered && !swap) { setSwap(true); return; } go(only); };
  const no = "btn-quiet border border-hairline justify-center whitespace-nowrap";
  const red = { color: "#93291B" };
  return (
    <div ref={box} role="dialog" aria-label={`Quotation from ${w.supplier}`} data-quote-pop style={style} className="fixed z-50 w-[360px] max-w-[calc(100vw-16px)] rounded-[18px] border border-hairline bg-surface shadow-lift p-4 text-left text-[15px] leading-snug whitespace-normal">
      <p className="font-display text-[22px] leading-tight">Quotation from {w.supplier}</p>
      <dl className="mt-2">
        {w.price && <div className={line}><dt className="text-ink-muted">Supplier price</dt><dd className="num font-semibold">{formatMoney(w.price, w.currency)}</dd></div>}
        <div className={line}><dt className="text-ink-muted">Lead time</dt><dd className="font-semibold">{w.lead ?? "Not said"}</dd></div>
        <div className={line}><dt className="text-ink-muted">Availability</dt><dd className="font-semibold">{FINISH[w.finish as keyof typeof FINISH]?.label ?? "Not said"}</dd></div>
      </dl>
      {onAccept && other && <p className="mt-2 text-[13px] leading-snug text-ink-secondary" data-supplier-follows style={swap ? { color: "#93291B" } : undefined}>
        {swap ? `This product is already ordered from ${now}. Accept again to make ${w.supplier} its supplier.` : `Accepting makes ${w.supplier} the supplier of this line, in place of ${now}.`}</p>}
      {onAccept && <div className="mt-3 flex gap-2">
        <button type="button" disabled={busy} data-accept-one className="btn-primary flex-1 justify-center whitespace-nowrap" onClick={() => accept(w.products > 1 ? linkId : undefined)}>{busy ? "Accepting…" : w.products > 1 ? "Accept this product" : "Accept"}</button>
        {w.products > 1 && <button type="button" disabled={busy} data-accept-quote className="btn-quiet border border-hairline justify-center whitespace-nowrap" onClick={() => accept()}>Accept all {w.products}</button>}
      </div>}
      {onAccept && <div className="mt-2 flex gap-2">
        <button type="button" disabled={busy} data-reject-one style={red} className={`${no} flex-1`} onClick={() => go(w.products > 1 ? linkId : undefined, true)}>{w.products > 1 ? "Reject this product" : "Reject"}</button>
        {w.products > 1 && <button type="button" disabled={busy} data-reject-quote style={red} className={no} onClick={() => (sure ? go(undefined, true) : setSure(true))}>{sure ? `Sure? Reject all ${w.products}` : `Reject all ${w.products}`}</button>}
      </div>}
      <a href={href} data-view-quote className="btn-quiet border border-hairline mt-2 w-full justify-center">Open the quotation</a>
    </div>
  );
}

export function ListView({ zones, items: unsorted, waiting = 0, placements, altFor, projectId, seeCost, selected, onToggle, onChooseMany, onEdit, onAcceptQuote, onAnswer, onArea, onAddRow, suppliers, onSeen, onPickSheet, onReady, onOrderStatus, onShow, onRemind, start }: {
  /** What the list shows when it opens from a notice or from the project's page. */
  start?: string | null;
  /** Reminds the supplier of a request that still waits (founder, 28 Dec 2026). */
  onRemind?: ((rfqId: string) => void) | null;
  zones: Frame[]; items: Item[]; placements: Placement[]; altFor: string | null; projectId: string;
  /** How many products wait on the canvas in no area; they are not part of this list. */
  waiting?: number;
  /** People who may see supplier prices also see each product's cost and profit here. */
  seeCost: boolean;
  selected: Set<string>; onToggle: ((linkId: string) => void) | null; onChooseMany: ((linkIds: string[]) => void) | null;
  /** Saves one typed cell. Null when the person may not change products. */
  onEdit: ((linkId: string, field: RowField, value: string) => Promise<boolean>) | null;
  /** Accepts a supplier's quote that waits (founder, 28 Dec 2026). Null for people who may not. */
  onAcceptQuote?: ((quoteId: string, linkId?: string, reject?: boolean) => Promise<void>) | null;
  /** One tap for what the client said; the date is kept by itself. */
  onAnswer: ((linkId: string, answer: ClientAnswer | "clear" | "asked" | "never") => void) | null;
  onArea: ((linkId: string, zoneId: string) => void) | null;
  /** A line typed under an area becomes a product in that area. */
  onAddRow: ((text: string, zoneId: string) => Promise<boolean>) | null;
  suppliers: string[];
  /** Puts a product among the ones ready to order, or takes it out again (founder, 24 Dec 2026). */
  onReady: ((linkId: string, ready: boolean) => void) | null;
  /** Sends one product to the client, also a second time: the new answer takes the place of the old one. */
  onShow: ((linkId: string) => void) | null;
  onOrderStatus: ((linkId: string, status: Tracking) => void) | null;
  /** A cell marked "Check" came from a sheet that didn't say it clearly. One click says it is right. */
  onSeen: ((linkId: string, field: string) => void) | null;
  /** Opens the file picker for a studio's own Excel sheet. */
  onPickSheet: (() => void) | null;
}) {
  const phone = usePhone();
  // Always grouped by area (founder, 23 Dec 2026), in the areas' own order. A product in several areas is listed
  // once, under the first of them, so the totals count it once.
  const homeOf = useMemo(() => {
    const rank = new Map(zones.map((z, i) => [z.id, i]));
    const m = new Map<string, string>();
    for (const p of placements) {
      const was = m.get(p.linkId);
      if (rank.has(p.zoneId) && (was == null || rank.get(p.zoneId)! < rank.get(was)!)) m.set(p.linkId, p.zoneId);
    }
    return { of: m, rank };
  }, [zones, placements]);
  // A click on a supplier's pill shows only that supplier's products (founder, 24 Dec 2026); the same click, or the chip above the list, shows all again.
  const [onlySupplier, setOnlySupplier] = useState<string | null>(null);
  const supplierShown = onlySupplier && unsorted.some((it) => it.supplierName === onlySupplier) ? onlySupplier : null;
  // The same for an area's pill (founder, 24 Dec 2026).
  const [onlyArea, setOnlyArea] = useState<string | null>(null);
  const areaShown = onlyArea && zones.some((z) => z.id === onlyArea) ? onlyArea : null;
  // And for where a product stands: its price, the client, the order (founder, 24 Dec 2026).
  const [only, setOnly] = useState<{ price: string | null; client: string | null; order: string | null; who: string | null; quote: string | null }>({ price: null, client: null, order: null, who: null, quote: null });
  // Only the late ones (founder, 28 Dec 2026): where the bell's "deliveries are late" leads.
  const [onlyLate, setOnlyLate] = useState(false);
  const [notesFor, setNotesFor] = useState<string | null>(null);
  const [quoteFor, setQuoteFor] = useState<string | null>(null);
  const [orderFor, setOrderFor] = useState<string | null>(null);
  const [whoFor, setWhoFor] = useState<string | null>(null);
  const [sayFor, setSayFor] = useState<string | null>(null);
  const pick = (k: "price" | "client" | "order" | "who" | "quote", v: string | null) => setOnly((o) => ({ ...o, [k]: o[k] === v ? null : v }));
  // An area folds away on a click on its name (founder, 24 Dec 2026); kept on this device per project.
  const FOLD_KEY = `presents.list.folded.${projectId}`;
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  useEffect(() => { try { const f = JSON.parse(localStorage.getItem(FOLD_KEY) ?? "[]"); if (Array.isArray(f)) setFolded(new Set(f)); } catch {} }, [FOLD_KEY]);
  const fold = (zoneId: string) => setFolded((old) => {
    const next = new Set(old);
    if (!next.delete(zoneId)) next.add(zoneId);
    try { localStorage.setItem(FOLD_KEY, JSON.stringify([...next])); } catch {}
    return next;
  });
  // Hidden columns and the heading's tick boxes (founder, 27 Dec 2026: "ability to hide unhide columns", filters "for each column", several areas at once). Hidden is kept per device.
  const [hidden, setHidden] = useState<string[]>([]);
  useEffect(() => { try { const h = JSON.parse(localStorage.getItem("presents.list.hidden") ?? "[]"); if (Array.isArray(h)) setHidden(h.filter((x) => typeof x === "string" && x in COL_LABEL)); } catch {} }, []);
  const hideTo = (next: string[]) => { setHidden(next); try { localStorage.setItem("presents.list.hidden", JSON.stringify(next)); } catch {} };
  const [ticks, setTicks] = useState<Record<string, string[]>>({});
  const [menuFor, setMenuFor] = useState<string | null>(null);
  // A link from the bell or from the project's page opens the list already narrowed: "late", or a column and its values such as "quote:asked".
  useEffect(() => {
    if (!start) return;
    if (start === "late") { setOnlyLate(true); return; }
    const [k, v] = start.split(":");
    if (["quote", "client", "ostatus", "dstatus"].includes(k) && v) setTicks({ [k]: v.split(",").map((x) => (x === "none" && k === "dstatus" ? "" : x)) });
  }, [start]);
  useEffect(() => {
    if (!menuFor) return;
    const away = (e: PointerEvent) => { const t = e.target as Element | null; if (!t?.closest?.("[data-col-menu],[data-col-arrow]")) setMenuFor(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuFor(null); };
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", key); };
  }, [menuFor]);
  const supplierNames = useMemo(() => [...new Set(unsorted.map((it) => it.supplierName ?? ""))].sort((a, b) => a.localeCompare(b)), [unsorted]);
  // How many products carry each value of a column, shown beside it in the heading's menu (founder's pick, 28 Dec 2026).
  const valueOf = (k: string, it: Item) => k === "supplier" ? it.supplierName ?? "" : k === "quote" ? quoteKey(it) : k === "client" ? clientKey(it) : k === "orderedby" ? it.orderedBy ?? "" : k === "dstatus" ? deliveryKey(it) : orderSeen(it);
  const counts = useMemo(() => {
    const m = new Map<string, number>(), add = (k: string, v: string) => m.set(`${k}\n${v}`, (m.get(`${k}\n${v}`) ?? 0) + 1);
    const on = new Set(unsorted.map((it) => it.linkId));
    for (const key of new Set(placements.filter((p) => p.zoneId && on.has(p.linkId)).map((p) => `${p.zoneId}\n${p.linkId}`))) add("area", key.split("\n")[0]);
    for (const it of unsorted) { for (const k of ["supplier", "quote", "client", "orderedby", "ostatus", "dstatus"]) add(k, valueOf(k, it)); add("price", priceKey(it)); }
    return m;
  }, [unsorted, placements]);
  const colMenu: ColMenu = {
    count: (k, v) => counts.get(`${k}\n${v}`) ?? 0,
    title: (k) => ({ area: "Show areas", supplier: "Show suppliers", quote: "Show quotations", client: "Show client status", orderedby: "Show who orders", ostatus: "Show order status", dstatus: "Show delivery status" } as Record<string, string>)[k] ?? "Show",
    open: menuFor, setOpen: setMenuFor, hidden, hide: (k) => hideTo([...hidden.filter((x) => x !== k), k]), ticks,
    tick: (k, v) => setTicks((t) => { const was = t[k] ?? []; return { ...t, [k]: was.includes(v) ? was.filter((x) => x !== v) : [...was, v] }; }),
    clear: (k) => setTicks((t) => ({ ...t, [k]: [] })),
    options: (k) => k === "area" ? zones.map((z) => [z.id, z.name])
      : k === "supplier" ? supplierNames.map((n) => [n, n || "No supplier"])
      : k === "quote" ? Object.entries(QUOTE_STATUS) : k === "client" ? Object.entries(CLIENT_STATUS)
      : k === "orderedby" ? [...Object.entries(WHO_ORDERS), ["", "Not chosen"]] : k === "ostatus" ? Object.entries(ORDER_SEEN) : k === "dstatus" ? [["", "–"], ...DELIVERY_STATES.map((v) => [v, TRACKING_LABEL[v]])] as [string, string][] : null,
  };
  const show = (k: string) => !hidden.includes(k);
  const anyTick = Object.values(ticks).some((v) => v.length > 0);
  const narrowed = !!(supplierShown || areaShown || only.price || only.client || only.order || only.who || only.quote || anyTick || onlyLate);
  const showAll = () => { setOnlySupplier(null); setOnlyArea(null); setOnly({ price: null, client: null, order: null, who: null, quote: null }); setTicks({}); setOnlyLate(false); };
  const items = useMemo(() => unsorted.filter((it) => (!onlyLate || lateOf(it)) && Object.entries(ticks).every(([k, vs]) => !vs.length || (
    k === "area" ? placements.some((p) => p.linkId === it.linkId && !!p.zoneId && vs.includes(p.zoneId)) : vs.includes(k === "supplier" ? it.supplierName ?? "" : k === "quote" ? quoteKey(it) : k === "client" ? clientKey(it) : k === "orderedby" ? it.orderedBy ?? "" : k === "dstatus" ? deliveryKey(it) : orderSeen(it)))) && (!supplierShown || it.supplierName === supplierShown) && (!areaShown || placements.some((p) => p.linkId === it.linkId && p.zoneId === areaShown))
    && (!only.price || priceKey(it) === only.price) && (!only.client || clientKey(it) === only.client) && (!only.order || orderSeen(it) === only.order) && (!only.who || it.orderedBy === only.who) && (!only.quote || quoteKey(it) === only.quote)).sort((a, b) => (homeOf.rank.get(homeOf.of.get(a.linkId) ?? "") ?? 1e9) - (homeOf.rank.get(homeOf.of.get(b.linkId) ?? "") ?? 1e9)), [onlyLate, unsorted, homeOf, supplierShown, areaShown, placements, only, ticks]);
  // The list is grouped per area, per type or per supplier (founder, 24 Dec 2026); the choice is kept on this device.
  const [groupBy, setGroupBy] = useState<"area" | "type" | "supplier">("area");
  // How big the photos are (founder, 27 Dec 2026, his pick of three, "Large, Small, None"): a compact list for reading many lines at once. Kept per device.
  const [photo, setPhoto] = useState<"large" | "small" | "none">("large");
  useEffect(() => { try { const v = localStorage.getItem("presents.list.photo"); if (v === "small" || v === "none") setPhoto(v); } catch {} }, []);
  const photoTo = (v: "large" | "small" | "none") => { setPhoto(v); try { localStorage.setItem("presents.list.photo", v); } catch {} };
  useEffect(() => { try { const g = localStorage.getItem("presents.list.groupby"); if (g === "type" || g === "supplier") setGroupBy(g); } catch {} }, []);
  const groupTo = (g: "area" | "type" | "supplier") => { setGroupBy(g); try { localStorage.setItem("presents.list.groupby", g); } catch {} };
  const named = (pick: (it: Item) => string | null, none: string, tag: string) => {
    const m = new Map<string, Item[]>();
    for (const it of items) { const n = pick(it) ?? none; m.set(n, [...(m.get(n) ?? []), it]); }
    return [...m.entries()].sort(([a], [b]) => Number(a === none) - Number(b === none) || a.localeCompare(b))
      .map(([name, rows]) => ({ zone: { id: `${tag}:${name}`, name }, home: null as Frame | null, rows }));
  };
  // Shift and a click tick every line between the last one ticked and this one (founder, 28 Dec 2026: "it should select also the intermediary"), in the order the lines stand on the screen.
  const lastTick = useRef<string | null>(null);
  const tickRow = (id: string, shift: boolean) => {
    const from = lastTick.current;
    lastTick.current = id;
    if (shift && from && from !== id && onChooseMany) {
      const order = groups.flatMap((g) => (folded.has(g.zone.id) ? [] : g.rows.map((r) => r.linkId)));
      const a = order.indexOf(from), b = order.indexOf(id);
      if (a >= 0 && b >= 0) {
        const range = order.slice(Math.min(a, b), Math.max(a, b) + 1).filter((x) => !selected.has(x));
        if (range.length) onChooseMany([...new Set(range)]);
        return;
      }
    }
    onToggle?.(id);
  };
  const groups = groupBy === "type" ? named((it) => (it.groupName && it.groupName !== "Unsorted" ? it.groupName : null), "No type yet", "type")
    : groupBy === "supplier" ? named((it) => it.supplierName, "No supplier yet", "supplier")
    : zones.map((z) => ({ zone: { id: z.id, name: z.name }, home: z as Frame | null, rows: items.filter((it) => homeOf.of.get(it.linkId) === z.id) }))
      // While a pill narrows the list, areas with nothing to show step aside.
      .filter((g) => !narrowed || g.rows.length > 0);
  // One button folds every group away and opens them all again (founder, 24 Dec 2026).
  const allFolded = groups.length > 0 && groups.every((g) => folded.has(g.zone.id));
  const foldAll = () => setFolded((old) => {
    const next = new Set(old);
    for (const g of groups) { if (allFolded) next.delete(g.zone.id); else next.add(g.zone.id); }
    try { localStorage.setItem(FOLD_KEY, JSON.stringify([...next])); } catch {}
    return next;
  });
  const more = true as boolean;
  const [editing, setEditing] = useState<{ linkId: string; field: RowField } | null>(null);
  const [areaFor, setAreaFor] = useState<string | null>(null);
  const [adding, setAdding] = useState("");
  const [addingIn, setAddingIn] = useState<string | null>(null);
  const [addBusy, setAddBusy] = useState(false);

  // No "set aside" circle on the lines (founder, 24 Dec 2026): it is under "…" for ticked products.
  const tools = Boolean(altFor);
  const allChosen = items.length > 0 && items.every((it) => selected.has(it.linkId));
  // Totals only make sense in one currency; with several, each row still shows its own.
  const oneCurrency = new Set(items.map((it) => it.currency)).size <= 1 ? items[0]?.currency ?? null : null;
  const sum = (f: (it: Item) => number | null) => items.reduce((t, it) => t + (f(it) ?? 0) * Number(it.quantity), 0);
  const totalCost = sum((it) => (it.standing?.cost != null ? Number(it.standing.cost) : null));
  const totalPrice = sum((it) => (it.clientPrice != null ? Number(it.clientPrice) : null));
  const totalProfit = sum((it) => (it.clientPrice != null && it.standing?.cost != null ? Number(it.clientPrice) - Number(it.standing.cost) : null));
  const unpriced = items.filter((it) => it.clientPrice == null).length;
  const zoneName = new Map(zones.map((z) => [z.id, z.name]));
  const order = new Map(zones.map((z, i) => [z.id, i]));

  // The cells Tab and Enter walk through, in the order they sit on screen.
  const fields: RowField[] = more
    ? ["title", "supplier", "quantity", ...(seeCost ? ["cost" as const] : []), "price", "notes"]
    : ["title", "price", "notes"];
  const move = (linkId: string, field: RowField, m: Move) => {
    if (!m) { setEditing(null); return; }
    const row = items.findIndex((it) => it.linkId === linkId), col = fields.indexOf(field);
    let r = row, c = col;
    if (m === "down") r++;
    else if (m === "right") { c++; if (c >= fields.length) { c = 0; r++; } }
    else { c--; if (c < 0) { c = fields.length - 1; r--; } }
    setEditing(r >= 0 && r < items.length && c >= 0 ? { linkId: items[r].linkId, field: fields[c] } : null);
  };
  const cell = (it: Item, field: RowField) => ({
    field, active: editing?.linkId === it.linkId && editing.field === field,
    onStart: () => setEditing({ linkId: it.linkId, field }),
    onSave: (next: string) => onEdit!(it.linkId, field, next),
    onMove: (m: Move) => move(it.linkId, field, m),
  });
  const addRow = async () => {
    const text = adding.trim();
    if (!text || !onAddRow || addBusy || !addingIn) return;
    setAddBusy(true);
    if (await onAddRow(text, addingIn)) setAdding("");
    setAddBusy(false);
  };
  const cols = 7 + (onToggle ? 1 : 0) + (more ? 7 + (seeCost ? 2 : 0) : 0) + (tools ? 1 : 0) - hidden.filter((k) => (["area", "shop", "price", "total", "client", "notes"].includes(k) || (more && ["quantity", "supplier", "quote", "orderedby", "ostatus", "delivery", "dstatus"].includes(k)) || (more && seeCost && ["cost", "profit"].includes(k)))).length;
  const th = "[font-family:var(--font-logo),serif] text-[18px] leading-[1.25] tracking-[-0.01em] font-semibold px-3 py-3 whitespace-nowrap";
  // She sets a column's width by dragging the edge of its heading (founder, 24 Dec 2026); kept on this device.
  const [widths, setWidths] = useState<Record<string, number>>({});
  useEffect(() => { try { const w = JSON.parse(localStorage.getItem(WIDTHS_KEY) ?? "{}"); if (w && typeof w === "object") setWidths(w); } catch {} }, []);
  const setWidth = (k: string, w: number | null) => setWidths((old) => {
    const next = { ...old };
    if (w == null) delete next[k]; else next[k] = Math.round(w);
    try { localStorage.setItem(WIDTHS_KEY, JSON.stringify(next)); } catch {}
    return next;
  });
  const wide = (k: string): React.CSSProperties | undefined => (widths[k] ? { width: widths[k], minWidth: widths[k], maxWidth: widths[k] } : undefined);
  const side = phone ? "left" as const : "right" as const;

  /** Every cell of one product, made once and laid out as a table row on a desk or as a card on a phone. */
  const cellsOf = (it: Item) => {
    const inZones = placements.filter((p) => p.linkId === it.linkId).map((p) => p.zoneId);
    const areas = [...inZones].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)).map((z) => zoneName.get(z)).filter(Boolean);
    // One line per product (founder, 25 Dec 2026): the first area, or the one the list is showing, and "+1" for the rest.
    const shownAreas = zones.filter((z) => inZones.includes(z.id)).sort((a, b) => Number(b.id === areaShown) - Number(a.id === areaShown));
    const cost = it.standing?.cost ?? null;
    const profit = it.clientPrice != null && cost != null ? Number(it.clientPrice) - Number(cost) : null;
    const client = it.standing?.client ?? null;
    const qty = Number(it.quantity);
    const rough = it.clientPrice && it.roughPct ? Number(it.roughPct) : null;
    const mark = (field: string, what: string) => (it.checks?.includes(field) ? (
      <span className="inline-flex shrink-0">
        {onSeen
          ? <button type="button" className="pill pill-yellow hover:opacity-80" data-check={field} onClick={() => onSeen(it.linkId, field)}
              title={`The sheet didn't say ${what} clearly. Click when it is right, or change it.`} aria-label={`Check ${what} of ${it.title}. Click when it is right.`}>Check</button>
          : <span className="pill pill-yellow" data-check={field} title={`The sheet didn't say ${what} clearly.`}>Check</span>}
      </span>
    ) : null);
    const link = it.sourceUrl ? (
        <a href={it.sourceUrl} target="_blank" rel="noopener noreferrer" title={`Open the page on ${hostOf(it.sourceUrl)}`} aria-label={`Open the page of ${it.title}`} data-open-link
          className="h-7 w-7 shrink-0 grid place-items-center rounded-[8px] text-ink-muted hover:bg-hover hover:text-ink"><IconOut /></a>
      ) : null;
    return {
      choose: onToggle && (
        <input type="checkbox" className="h-4 w-4 accent-[var(--ink-primary)] align-middle" checked={selected.has(it.linkId)} onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }} onChange={(e) => tickRow(it.linkId, !!(e.nativeEvent as MouseEvent).shiftKey)} aria-label={`Choose ${it.title}`} data-choose />
      ),
      product: (
        <span className="flex items-center gap-3 min-w-0">
          {photo !== "none" && <Link href={productHref(it.cardId, projectId, "board")} title="Open the product" aria-label={`Open ${it.title}`} data-open-product
            className={`relative shrink-0 bg-matte overflow-hidden hover:ring-2 hover:ring-[var(--border-strong)] ${photo === "small" ? "h-[56px] w-[56px] rounded-[8px]" : "h-[148px] w-[148px] rounded-[10px]"}`}>
            {it.imageUrl && <Image src={it.imageUrl} alt="" fill sizes="176px" className={`object-contain mix-blend-multiply ${photo === "small" ? "p-0.5" : "p-1"}`} />}
          </Link>}
          <span className="flex min-w-0 flex-1 items-center gap-2 font-name text-[20px] leading-tight" data-title>
            <Link href={productHref(it.cardId, projectId, "board")} title={`Open ${it.title}`} data-name-open className="block min-w-0 truncate py-1 hover:underline underline-offset-4">
              {!more && Number(it.quantity) > 1 && <span className="num text-ink-muted" data-row-qty>{Number(it.quantity)} × </span>}{it.title}
            </Link>
            {mark("name", "the name")}
          </span>
          {!phone && <>{link}{mark("link", "the link")}</>}
        </span>
      ),
      area: onArea ? (
        <>
          {inZones.length ? (
            <span className="flex items-center gap-1 py-1">
              <span className="flex min-w-0 items-center gap-1.5">
              {shownAreas.slice(0, 1).map((z) => (
                <button key={z.id} type="button" className={`pill max-w-full ${areaShown === z.id ? "pill-neutral pill-press" : "pill-neutral pill-press"}`} data-area-pill={z.name} aria-pressed={areaShown === z.id}
                  title={areaShown === z.id ? "Show every area again" : `Show only ${z.name}`} onClick={() => setOnlyArea(areaShown === z.id ? null : z.id)}>
                  <span className="truncate">{z.name}</span>
                </button>
              ))}
              {shownAreas.length > 1 && <button type="button" className="shrink-0 h-8 px-1.5 rounded-[8px] text-[14px] text-ink-secondary num hover:bg-hover hover:text-ink" data-more-areas title={shownAreas.slice(1).map((z) => z.name).join(", ")}
                aria-label={`Also in ${shownAreas.slice(1).map((z) => z.name).join(", ")}`} onClick={() => setAreaFor(it.linkId)}>+{shownAreas.length - 1}</button>}
              </span>
              <button type="button" onClick={() => setAreaFor(areaFor === it.linkId ? null : it.linkId)} aria-expanded={areaFor === it.linkId} data-area-open aria-label="Change the areas" title="Change the areas"
                className="h-6 w-6 shrink-0 grid place-items-center rounded-[6px] text-[12px] text-ink-muted opacity-0 group-hover/cell:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 hover:bg-hover hover:text-ink"><IconPencil /></button>
            </span>
          ) : (
            <button type="button" onClick={() => setAreaFor(areaFor === it.linkId ? null : it.linkId)} aria-expanded={areaFor === it.linkId} data-area-open
              className="block w-full min-h-[32px] text-left rounded-[8px] px-2 -mx-2 py-1 border border-transparent hover:border-hairline hover:bg-surface">
              <span className="text-ink-muted">Choose</span>
            </button>
          )}
          {areaFor === it.linkId && (
            <>
              <button type="button" aria-label="Close" className="fixed inset-0 z-30 cursor-default" onClick={() => setAreaFor(null)} />
              <div className="absolute z-40 left-0 top-full w-[220px] max-h-[260px] overflow-y-auto rounded-[12px] bg-surface border border-hairline shadow-lift p-1.5" data-area-menu>
                {zones.length === 0 && <p className="px-2.5 py-2 text-ink-secondary">This project has no areas yet. Add one with + Area.</p>}
                {zones.map((z) => (
                  <label key={z.id} className="flex items-center gap-2.5 px-2.5 min-h-[40px] rounded-[8px] hover:bg-hover cursor-pointer">
                    <input type="checkbox" className="h-4 w-4 accent-[var(--ink-primary)]" checked={inZones.includes(z.id)} onChange={() => onArea(it.linkId, z.id)} data-area={z.id} />
                    <span className="truncate">{z.name}</span>
                  </label>
                ))}
              </div>
            </>
          )}
        </>
      ) : <span className="block truncate py-1">{areas.length ? areas.join(", ") : <span className="text-ink-muted">Not in an area yet</span>}</span>,
      areaCheck: mark("area", "the area"),
      quantity: <span className="flex items-center gap-2">{mark("quantity", "the quantity")}{onEdit
        ? <span className="relative block min-w-0 flex-1">
            <button type="button" onClick={() => cell(it, "quantity").onStart()} data-cell="quantity" aria-haspopup="dialog" aria-label={`Quantity: ${qty}. Click to change`}
              className={`block w-[calc(100%+16px)] min-h-[32px] rounded-[8px] px-2 -mx-2 py-1 border hover:border-hairline hover:bg-surface focus-visible:border-strong ${cell(it, "quantity").active ? "border-strong bg-surface" : "border-transparent"} ${side === "right" ? "text-right" : "text-left"}`}>{qty}</button>
            {cell(it, "quantity").active && <QtyPop title={it.title} value={qty} ordered={orderKey(it) !== "not_ordered"} onClose={() => setEditing(null)} onSave={(v) => void onEdit(it.linkId, "quantity", v)} />}
          </span>
        : <span className="block flex-1 py-1">{qty}</span>}</span>,
      supplier: it.supplierName && !(onEdit && cell(it, "supplier").active) ? (
        <span className="flex items-center gap-1.5 py-1">
          <button type="button" className={`pill max-w-full ${supplierShown === it.supplierName ? "pill-neutral pill-press" : "pill-neutral pill-press"}`} data-supplier-pill={it.supplierName} aria-pressed={supplierShown === it.supplierName}
            title={supplierShown === it.supplierName ? "Show every supplier again" : `Show only ${it.supplierName}`} onClick={() => setOnlySupplier(supplierShown === it.supplierName ? null : it.supplierName)}>
            <span className="truncate">{it.supplierName}</span>
          </button>
          {onEdit && <button type="button" data-cell="supplier" aria-label={`Supplier: ${it.supplierName}. Click to change`} title="Change the supplier" onClick={cell(it, "supplier").onStart}
            className="h-6 w-6 shrink-0 grid place-items-center rounded-[6px] text-[12px] text-ink-muted opacity-0 group-hover/cell:opacity-100 focus-visible:opacity-100 hover:bg-hover hover:text-ink"><IconPencil /></button>}
        </span>
      ) : onEdit
        ? <EditCell {...cell(it, "supplier")} label="Supplier" value={it.supplierName ?? ""} listId="list-suppliers" placeholder="Add">{it.supplierName}</EditCell>
        : <span className="block py-1">{it.supplierName ?? <span className="text-ink-muted">Not set</span>}</span>,
      // Whether the supplier was asked for a quote, whether it came, and the day (founder, 24 Dec 2026). A request sent from
      // presents and a quote that came through it fill this by themselves; the pencil notes the ones that went by email or phone.
      quote: (() => {
        const k = quoteKey(it), q = it.standing?.quote, set = (v: string) => void onEdit?.(it.linkId, "quote", v);
        return (
            <span className="relative inline-flex items-center gap-1.5">
              <QuoteStatus item={it} on={only.quote === k} onPick={phone ? undefined : () => pick("quote", k)} />
              {onEdit && (
                <button type="button" aria-label="Set the supplier quotation" title="Set the supplier quotation" onClick={() => setQuoteFor(it.linkId)} data-quote-edit
                  className="h-6 w-6 shrink-0 grid place-items-center rounded-[6px] text-[12px] text-ink-muted opacity-0 group-hover/cell:opacity-100 focus-visible:opacity-100 max-md:opacity-100 hover:bg-hover hover:text-ink"><IconPencil /></button>
              )}
              {onEdit && quoteFor === it.linkId && <PickMenu label={`The supplier's quotation for ${it.title}`} name="quote-set" current={k}
                options={(Object.entries(QUOTE_STATUS) as [string, string][]).filter(([v]) => v !== "rejected" && (v !== "none" || !(q?.appAsked || q?.appReceived)))}
                foot={k === "asked" && q?.rfqId && onRemind ? { text: "Send a reminder", run: () => { setQuoteFor(null); onRemind(q.rfqId!); } } : undefined}
                onClose={() => setQuoteFor(null)} onPick={(v) => { setQuoteFor(null); if (v !== k) set(v === "none" || v === "unneeded" || v === "unavailable" ? v : `${v}:${todayHere()}`); }} />}
            </span>
        );
      })(),
      cost: it.standing?.waiting ? <WaitingQuote w={it.standing.waiting} now={it.supplierName} ordered={orderKey(it) !== "not_ordered"} linkId={it.linkId} onAccept={onAcceptQuote ?? null} href={`/app/projects/${projectId}/quotes/${it.standing.waiting.quoteId}`} />
        : <span className="flex items-center gap-2">{mark("cost", "the supplier price")}<span className="block min-w-0 flex-1">{onEdit
        ? <EditCell {...cell(it, "cost")} label="Supplier price" value={cost ? String(Number(cost)) : ""} align={side} numeric placeholder="Add">{cost ? formatMoney(cost, it.currency) : null}</EditCell>
        : <span className="block py-1">{cost ? formatMoney(cost, it.currency) : <span className="text-ink-muted">No price yet</span>}</span>}</span></span>,
      // The shop's own price, as read from its page or typed on the card; the client's price stands beside it (founder, 24 Dec 2026).
      shop: <span className="block py-1">{it.publicPrice ? formatMoney(it.publicPrice, it.currency) : <span className="text-ink-muted">–</span>}</span>,
      price: (
        <span className="flex items-center justify-end gap-2 max-md:justify-start" title={it.clientPrice && qty !== 1 ? `${formatMoney(String(Number(it.clientPrice) * qty), it.currency)} for ${qty}` : undefined}>
          {mark("price", "the price")}
          {it.clientPrice && rough && (onEdit ? (
            // A rough price is typed, as in "900 ±15" (founder, 24 Dec 2026: no button to mark one). A tap here makes it a real price.
            <button type="button" data-rough={rough} onClick={() => void onEdit(it.linkId, "rough", "")}
              title={`A rough estimate, give or take ${rough}%. The client sees it as rough too. Click when it is the real price.`}
              className="inline-flex shrink-0 items-center h-[22px] max-md:h-7 px-2 rounded-[8px] text-[12.5px] pill-yellow font-medium whitespace-nowrap">
              rough, ±{rough}%
            </button>
          ) : <span className="shrink-0 text-[12.5px] text-ink-muted whitespace-nowrap">rough, ±{rough}%</span>)}
          <span className="block min-w-0 flex-1">
          {onEdit
            ? <EditCell {...cell(it, "price")} label="Client price" value={it.clientPrice ? String(Number(it.clientPrice)) : ""} align={side} numeric placeholder="Add">{it.clientPrice ? `${rough ? "≈ " : ""}${formatMoney(it.clientPrice, it.currency)}` : null}</EditCell>
            : <span className="block py-1">{it.clientPrice ? formatMoney(it.clientPrice, it.currency) : <span className="text-ink-muted">Not set</span>}</span>}
          </span>
        </span>
      ),
      // Quantity times the client price (founder, 27 Dec 2026: "the total order column"); worked out, never typed.
      total: it.clientPrice != null ? <>{formatMoney((Number(it.clientPrice) * qty).toFixed(2), it.currency)}</> : <span className="text-ink-muted">–</span>,
      profit: profit != null ? <>{formatMoney(profit.toFixed(2), it.currency)}</> : "",
      linkCheck: mark("link", "the link"),
      link,
      notes: <NotesCell item={it} open={notesFor === it.linkId || cell(it, "notes").active} onOpen={() => (onEdit ? cell(it, "notes").onStart() : setNotesFor(it.linkId))}
        onClose={() => { setNotesFor(null); if (onEdit) setEditing(null); }} onTab={(m) => move(it.linkId, "notes", m)}
        onSave={onEdit ? (v) => onEdit(it.linkId, "notes", v) : null} onQuoteDay={onEdit ? (v) => void onEdit(it.linkId, "quote", v) : null} />,
      // Who places the order (founder, 24 Dec 2026): a click on the pill shows only those; the pencil, or the empty cell, sets it.
      delivery: <DeliveryCell item={it} onSave={onEdit ? (v) => void onEdit(it.linkId, "delivery", v) : null} />,
      orderedBy: (
        <span className="inline-flex items-center gap-1.5">
          {it.orderedBy && WHO_ORDERS[it.orderedBy] && (
            <button type="button" className={`pill ${only.who === it.orderedBy ? "pill-neutral pill-press" : "pill-neutral pill-press"}`} aria-pressed={only.who === it.orderedBy} data-who-pill={it.orderedBy}
              title={only.who === it.orderedBy ? "Show every product again" : `Show only: ${WHO_ORDERS[it.orderedBy]}`} onClick={() => pick("who", it.orderedBy!)}>{WHO_ORDERS[it.orderedBy]}</button>
          )}
          {onEdit && !it.orderedBy && <button type="button" className="border border-strong bg-surface text-[14px] font-medium text-ink-secondary hover:bg-hover" onClick={() => setWhoFor(it.linkId)} data-who-choose>Choose</button>}
          {onEdit && it.orderedBy && (
            <button type="button" aria-label="Change who orders" title="Change who orders" onClick={() => setWhoFor(it.linkId)} data-who-edit
              className="h-6 w-6 shrink-0 grid place-items-center rounded-[6px] text-[12px] text-ink-muted opacity-0 group-hover/cell:opacity-100 focus-visible:opacity-100 hover:bg-hover hover:text-ink"><IconPencil /></button>
          )}
          {onEdit && whoFor === it.linkId && <PickMenu label={`Who orders ${it.title}`} name="who-select" current={it.orderedBy ?? null} options={Object.entries(WHO_ORDERS)}
            onClose={() => setWhoFor(null)} onPick={(v) => { setWhoFor(null); void onEdit(it.linkId, "orderedBy", v); }} />}
          {!onEdit && !it.orderedBy && <span className="text-ink-muted">Not set</span>}
        </span>
      ),
      answer: client?.answer ?? "none",
      // One pill with one of his five statuses (card pick, 24 Dec 2026). A click shows only those; the pencil sets by hand
      // what the client said on the phone or in a meeting. "Waiting for approval" comes by itself when a link is sent.
      client: (
          <span className="relative inline-flex items-center gap-1.5">
            <ClientStatus item={it} on={only.client === clientKey(it)} onPick={phone ? undefined : () => pick("client", clientKey(it))} />
            {onAnswer && (
              <button type="button" aria-label="Set what the client said" title="Set what the client said" onClick={() => setSayFor(it.linkId)} data-client-edit
                className="h-6 w-6 shrink-0 grid place-items-center rounded-[6px] text-[12px] text-ink-muted opacity-0 group-hover/cell:opacity-100 focus-visible:opacity-100 max-md:opacity-100 hover:bg-hover hover:text-ink"><IconPencil /></button>
            )}
            {onAnswer && sayFor === it.linkId && <PickMenu label={`What the client said about ${it.title}`} name="client-set" current={SAID_OF[clientKey(it)] ?? null}
              options={[["never", CLIENT_STATUS.none], ["asked", CLIENT_STATUS.sent], ["yes", CLIENT_STATUS.yes], ["price", CLIENT_STATUS.changes], ["no", CLIENT_STATUS.no]]}
              foot={onShow ? { text: clientKey(it) === "none" ? "Send to client…" : "Send to client again…", run: () => { setSayFor(null); onShow(it.linkId); } } : undefined}
              onClose={() => setSayFor(null)} onPick={(v) => { setSayFor(null); onAnswer(it.linkId, v as ClientAnswer | "asked" | "never"); }} />}
            {mark("client", "what the client said")}
          </span>
      ),
      // Like putting it in the basket (founder, 24 Dec 2026): one click, and the checkout at the foot of the list counts it.
      ready: (() => {
        const on = Boolean(it.standing?.approved), gone = orderKey(it) !== "not_ordered";
        if (gone) return <span className="inline-block text-center text-ink-muted" data-ready="ordered">Already ordered</span>;
        if (!onReady) return on ? <span className="pill pill-approved" data-ready="yes"><span aria-hidden>✓</span>Ready</span> : <span className="text-ink-muted" data-ready="no">Not yet</span>;
        return (
          <button type="button" role="checkbox" aria-checked={on} aria-label={`${it.title} is ready to order`} data-ready={on ? "yes" : "no"} onClick={() => onReady(it.linkId, !on)}
            title={on ? "Ready to order. Click to take it back." : "Click when it is ready to be ordered"}
            className={`inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-full text-[14px] font-medium border ${on ? "bg-[#2F7D4F] border-[#2F7D4F] text-white" : "bg-surface border-strong text-ink-secondary hover:bg-hover hover:text-ink"}`}>
            <span aria-hidden>{on ? "✓" : "+"}</span>{on ? "Ready" : "Mark ready"}
          </button>
        );
      })(),
      order: (
        <span className="relative inline-flex items-center gap-1.5">
          <OrderStatus item={it} on={only.order === orderSeen(it)} onPick={phone ? undefined : () => pick("order", orderSeen(it))} />
          {onOrderStatus && <button type="button" aria-label="Change the order status" title="Change the order status" onClick={() => setOrderFor(it.linkId)} data-order-edit
            className="h-6 w-6 shrink-0 grid place-items-center rounded-[6px] text-[12px] text-ink-muted opacity-0 group-hover/cell:opacity-100 focus-visible:opacity-100 max-md:opacity-100 hover:bg-hover hover:text-ink"><IconPencil /></button>}
          {onOrderStatus && orderFor === it.linkId && <PickMenu label={`Order status of ${it.title}`} name="order-set" current={orderSeen(it)} options={[["none", "–"], ["not_ordered", "Not ordered"], ...(onReady ? [["ready", "Ready to order"] as [string, string]] : []), ["ordered", "Ordered"]]}
            onClose={() => setOrderFor(null)} onPick={(v) => {
              setOrderFor(null);
              const was = orderSeen(it);
              if (v === was) return;
              if (v === "ordered") { onOrderStatus(it.linkId, "ordered"); return; }
              // Founder, 28 Dec 2026: a product that is ready goes back to "–" or "Not ordered" from this menu too.
              if (v === "ready") { if (orderKey(it) !== "not_ordered") onOrderStatus(it.linkId, "not_ordered"); onReady?.(it.linkId, true); return; }
              if (was === "ready") onReady?.(it.linkId, false);
              if (orderKey(it) !== "not_ordered") onOrderStatus(it.linkId, "not_ordered");
              if (onEdit && (v === "not_ordered") !== Boolean(it.notOrderedSaid)) void onEdit(it.linkId, "notOrdered", v === "not_ordered" ? "yes" : "");
            }} />}
        </span>
      ),
      dstatus: (
        <span className="relative inline-flex items-center gap-1.5">
          <DeliveryStatus item={it} on={ticks.dstatus?.includes(deliveryKey(it)) ?? false} onPick={phone ? undefined : () => colMenu.tick("dstatus", deliveryKey(it))} />
          {onOrderStatus && <button type="button" aria-label="Change the delivery status" title="Change the delivery status" onClick={() => setOrderFor(`d:${it.linkId}`)} data-delivery-edit
            className="h-6 w-6 shrink-0 grid place-items-center rounded-[6px] text-[12px] text-ink-muted opacity-0 group-hover/cell:opacity-100 focus-visible:opacity-100 max-md:opacity-100 hover:bg-hover hover:text-ink"><IconPencil /></button>}
          {onOrderStatus && orderFor === `d:${it.linkId}` && <PickMenu label={`Delivery status of ${it.title}`} name="delivery-set" current={deliveryKey(it)} options={[["", "–"], ...DELIVERY_STATES.map((v) => [v, TRACKING_LABEL[v]] as [string, string])]}
            onClose={() => setOrderFor(null)} onPick={(v) => { setOrderFor(null); if (v !== deliveryKey(it)) onOrderStatus(it.linkId, (v || "ordered") as Tracking); }} />}
        </span>
      ),
      type: it.groupName ?? <span className="text-ink-muted">Not set</span>,
      tools: tools && (
        <span className="flex justify-end gap-1">
          {altFor && <AltButton projectId={altFor} linkId={it.linkId} title={it.title} back={`/app/projects/${altFor}/board?view=list`} />}
        </span>
      ),
    };
  };

  // Supplier, client, order and who orders are filtered by a click on their pill in the list, so they have no box here (founder, 24 Dec 2026).
  // What a clicked pill is showing stands in the line above the list as a chip, and a click on the chip shows all again.
  // Soft chips (founder, 28 Dec 2026, his pick of three, after the black ones did "not look the part"): the column's name in grey, the value in dark, an x.
  const soft = (name: string, value: React.ReactNode, off: () => void, attrs: Record<string, string>) => (
    <button type="button" onClick={off} title="Take this filter off" className="group/chip inline-flex h-[30px] items-center gap-[7px] rounded-[9px] bg-[#EFEAE2] pl-3 pr-2 text-[13.5px] hover:bg-[#E6DFD4]" data-chip {...attrs}>
      <span className="text-ink-muted">{name}</span><span className="max-w-[260px] truncate font-semibold text-[#161616]">{value}</span>
      <span className="grid h-5 w-5 place-items-center text-[#4A423B] group-hover/chip:text-[#161616]"><IconClose /></span>
    </button>
  );
  const chip = (key: "client" | "order" | "who" | "quote", name: string, value: string) => soft(name, value, () => pick(key, only[key]), { "data-only": key });
  const filters = (
    <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2" data-list-filters>
      <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-muted" data-group-by={groupBy}>Group
        <span className="inline-flex rounded-[10px] border border-hairline bg-surface p-0.5">
          {(["area", "type", "supplier"] as const).map((g) => (
            <button key={g} type="button" aria-pressed={groupBy === g} onClick={() => groupTo(g)} data-group={g}
              className={`h-7 px-2.5 rounded-[8px] text-[12.5px] ${groupBy === g ? "bg-ink text-surface font-medium" : "text-ink-secondary hover:bg-hover"}`}>{g === "area" ? "Per area" : g === "type" ? "Per type" : "Per supplier"}</button>
          ))}
        </span>
      </span>
      {groups.length > 1 && (
        <button type="button" onClick={foldAll} data-fold-all={allFolded ? "open" : "close"} className="inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-hairline bg-surface pl-2 pr-3 text-[12.5px] font-medium text-ink hover:border-strong">
          <svg aria-hidden width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{allFolded ? <path d="M4.5 6L8 2.5 11.5 6M4.5 10L8 13.5 11.5 10" /> : <path d="M4.5 2.5L8 6l3.5-3.5M4.5 13.5L8 10l3.5 3.5" />}</svg>
          {allFolded ? "Expand all" : "Collapse all"}
        </button>
      )}
      <BarFilter label="Price" title="Show prices" value={only.price} set={(v) => setOnly((o) => ({ ...o, price: v }))} options={Object.entries(PRICE_STATUS)} count={(v) => counts.get(`price\n${v}`) ?? 0} name="price" />
      {hidden.length > 0 && <span className="inline-flex flex-wrap items-center gap-1.5 text-[12px] text-ink-muted" data-hidden-cols>Hidden
        {hidden.map((k) => <button key={k} type="button" className="pill pill-neutral hover:bg-hover [&::before]:hidden" title="Show this column again" onClick={() => hideTo(hidden.filter((x) => x !== k))} data-unhide={k}>{COL_LABEL[k]} <IconClose /></button>)}
      </span>}
      {/* The List's own download (founder, 28 Dec 2026): the products that are ready to order, as an Excel file dated today. */}
      {unsorted.some((it) => it.standing?.approved) && (
        <a href={`/api/projects/${projectId}/agreed?day=${todayHere()}`} data-download-agreed title="The products marked Ready to order, as an Excel file with today's date"
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] border border-hairline bg-surface pl-2.5 pr-3 text-[12.5px] font-medium text-ink hover:border-strong">
          <svg aria-hidden width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M8 2.5v8M4.8 7.5L8 10.7l3.2-3.2M3 13.5h10" /></svg>
          Download agreed products
        </a>
      )}
      <span className="inline-flex shrink-0 gap-0.5 rounded-[12px] border border-hairline bg-surface p-[3px]" role="group" aria-label="Size of the photos" data-photo-size={photo}>
        {(["large", "small", "none"] as const).map((v) => {
          const say = v === "large" ? "Large photos" : v === "small" ? "Small photos" : "No photos";
          return (
            <button key={v} type="button" title={say} aria-label={say} aria-pressed={photo === v} onClick={() => photoTo(v)} data-photo-to={v}
              className={`grid h-8 w-[38px] place-items-center rounded-[9px] ${photo === v ? "bg-[#161616] text-white" : "text-ink-muted hover:text-ink hover:bg-hover"}`}>
              <PhotoMark size={v} />
            </button>
          );
        })}
      </span>
    </div>
  );
  const top = (
    <><div className="mb-3 flex items-center justify-between gap-3">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1.5 min-h-[30px] text-[13px] text-ink-secondary"><span>{narrowed ? <><span className="num">{items.length}</span> of <span className="num">{unsorted.length}</span> products</> : <><span className="num">{items.length}</span> {items.length === 1 ? "product" : "products"}</>}</span>{supplierShown && soft("Supplier", supplierShown, () => setOnlySupplier(null), { "data-supplier-filter": "" })}{areaShown && soft("Area", zones.find((z) => z.id === areaShown)?.name, () => setOnlyArea(null), { "data-area-filter": "" })}{only.client && chip("client", "Client Status", CLIENT_STATUS[only.client as keyof typeof CLIENT_STATUS])}{only.order && chip("order", "Order status", ORDER_SEEN[only.order])}{only.who && chip("who", "Ordered By", WHO_ORDERS[only.who])}{only.quote && chip("quote", "Supplier quotation", QUOTE_STATUS[only.quote as keyof typeof QUOTE_STATUS])}{Object.entries(ticks).flatMap(([k, vs]) => vs.map((v) => <span key={`${k}:${v}`} className="inline-flex">{soft(COL_LABEL[k], colMenu.options(k)?.find(([o]) => o === v)?.[1] ?? v, () => colMenu.tick(k, v), { "data-tick-chip": `${k}:${v}` })}</span>))}{onlyLate && soft("Estimated delivery", "late", () => setOnlyLate(false), { "data-only": "late" })}{only.price && soft("Price", PRICE_STATUS[only.price as keyof typeof PRICE_STATUS], () => setOnly((x) => ({ ...x, price: null })), { "data-only": "price" })}{narrowed && <button type="button" className="ml-1 text-[13px] text-[#161616] underline underline-offset-[3px]" onClick={showAll} data-filter-clear>Show all</button>}{waiting > 0 && <span data-list-waiting className={narrowed ? "ml-3" : undefined}><span className="num">{waiting}</span> more {waiting === 1 ? "waits" : "wait"} on the board outside the areas and {waiting === 1 ? "is" : "are"} not in this list.</span>}</p>
    </div>{!phone && unsorted.length > 0 && filters}</>
  );
  const noAreas = "This list is kept by area. Click an empty spot on the board to make the first area, and its products show here.";
  const empty = zones.length === 0 && waiting === 0 ? noAreas : waiting > 0 ? "No product is in an area yet. On the board, drag the products into an area and they show here." : "Nothing here yet. Drop screenshots, photos or links anywhere on this page, and each one becomes a line.";
  const newLine = (zone: Frame, last: boolean) => onAddRow && (
    <form onSubmit={(e) => { e.preventDefault(); void addRow(); }} className="flex items-center gap-3">
      <span aria-hidden className={`h-8 shrink-0 grid place-items-center text-ink-muted text-[16px] ${photo === "none" ? "w-5" : photo === "small" ? "w-[56px]" : "w-[148px]"}`}>+</span>
      <input value={addingIn === zone.id ? adding : ""} onFocus={() => { if (addingIn !== zone.id) { setAddingIn(zone.id); setAdding(""); } }} onChange={(e) => { setAddingIn(zone.id); setAdding(e.target.value); }}
        disabled={addBusy} maxLength={2000} aria-label={`New line in ${zone.name}: type a name or paste a link`} enterKeyHint="done" data-add-row-in={zone.id}
        placeholder={phone ? "Type a name or paste a link" : "Type a name or paste a link, then press Enter"} className="h-8 max-md:h-11 flex-1 min-w-0 max-w-[520px] px-2 -mx-2 rounded-[8px] bg-transparent text-[13px] placeholder:text-ink-muted hover:bg-hover focus:bg-surface focus:outline-none focus:ring-1 focus:ring-[var(--border-strong)]" data-add-row-input />
      {addBusy && addingIn === zone.id && <span className="text-[12px] text-ink-muted">Adding…</span>}
      {SHEET_IMPORT && last && onPickSheet && !phone && !addBusy && <button type="button" className="text-[12px] text-ink-muted hover:text-ink underline underline-offset-4 whitespace-nowrap" onClick={onPickSheet} data-pick-sheet>or bring in an Excel sheet</button>}
    </form>
  );
  const totalText = <>Total{unpriced > 0 && <>. <span className="num">{unpriced}</span> {unpriced === 1 ? "product has" : "products have"} no price yet and {unpriced === 1 ? "is" : "are"} left out</>}</>;

  if (phone) {
    const label = "text-[12px] text-ink-muted pt-1.5";
    return (
      <div className="h-full overflow-y-auto" data-list="cards">
        <div className="px-3 pt-4 pb-28">
          {top}
          {suppliers.length > 0 && <datalist id="list-suppliers">{suppliers.map((n) => <option key={n} value={n} />)}</datalist>}
          {(zones.length === 0 || (items.length === 0 && waiting > 0)) && <p className="rounded-[16px] bg-surface border border-hairline px-4 py-6 mb-2.5 text-[13px] text-ink-secondary" data-list-empty>{empty}</p>}
          <ul className="space-y-2.5">
            {groups.map(({ zone, home, rows }, gi) => (
              <Fragment key={zone.id}>
              <li className="pt-3 first:pt-0 px-1 font-name text-[19px]" data-list-area={zone.id}>{zone.name} <span className="font-sans text-[12px] text-ink-muted num">{rows.length}</span></li>
              {rows.map((it) => {
              const c = cellsOf(it);
              return (
                <li key={it.linkId} data-link={it.linkId} data-chosen={selected.has(it.linkId) || undefined}
                  className={`rounded-[16px] border shadow-card p-3 text-[13px] ${selected.has(it.linkId) ? "bg-hover border-strong" : "bg-surface border-hairline"}`}>
                  <div className="flex items-start gap-2.5">
                    <div className="min-w-0 flex-1">{c.product}</div>
                    {c.choose && <span className="pt-1.5">{c.choose}</span>}
                  </div>
                  <dl className="mt-2 grid grid-cols-[76px_minmax(0,1fr)] gap-x-3 gap-y-0.5">
                    <dt className={label}>Client</dt><dd className="py-0.5" data-client-answer={c.answer}>{c.client}</dd>
                    <dt className={label}>Area</dt><dd className="relative" data-areas>{c.area}{c.areaCheck}</dd>
                    <dt className={label}>Retail price</dt><dd className="num">{c.shop}</dd>
                    {more && seeCost && <><dt className={label}>Supplier price</dt><dd className="num" data-cost>{c.cost}</dd></>}
                    <dt className={label}>Client price</dt><dd className="num" data-client-price>{c.price}</dd>
                    <dt className={label}>Link</dt><dd data-source>{c.link}{c.linkCheck}</dd>
                    <dt className={label}>Notes</dt><dd className="leading-snug" data-notes>{c.notes}</dd>
                    {more && <><dt className={label}>Quantity</dt><dd className="num" data-quantity>{c.quantity}</dd></>}
                    {more && <><dt className={label}>Supplier</dt><dd data-supplier>{c.supplier}</dd><dt className={label}>Supplier quotation</dt><dd className="py-1">{c.quote}</dd></>}
                    {more && seeCost && c.profit && <><dt className={label}>Profit</dt><dd className="num py-1.5" data-profit>{c.profit}</dd></>}
                    {more && <><dt className={label}>Price status</dt><dd className="py-1"><PriceStatus item={it} /></dd><dt className={label}>Ordered By</dt><dd className="py-1">{c.orderedBy}</dd><dt className={label}>Order status</dt><dd className="py-1">{c.order}</dd><dt className={label}>Proceed to Checkout</dt><dd className="py-1">{c.ready}</dd></>}
                  </dl>
                  {c.tools && <div className="mt-1">{c.tools}</div>}
                </li>
              );
            })}
              {onAddRow && home && <li className="rounded-[16px] bg-surface border border-hairline p-3" data-add-row>{newLine(home, gi === groups.length - 1)}</li>}
              </Fragment>
            ))}
          </ul>
          {items.length > 0 && oneCurrency && (
            <p className="mt-3 flex justify-between gap-3 px-1 text-[13px]" data-list-totals>
              <span className="text-ink-secondary">{totalText}</span>
              <span className="num font-medium" data-total="price">{formatMoney(totalPrice.toFixed(2), oneCurrency)}</span>
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    // Only the lines scroll, so the headings stay on top and the side scroll stays in reach (founder, 24 Dec 2026).
    <div className="h-full" data-list="table">
      <div className={`${more ? "max-w-none" : "max-w-[1240px]"} mx-auto h-full flex flex-col px-8 pt-6 pb-4`}>
        {top}
        {suppliers.length > 0 && <datalist id="list-suppliers">{suppliers.map((n) => <option key={n} value={n} />)}</datalist>}
        <div className="rounded-[20px] bg-surface border border-hairline shadow-card min-h-0 overflow-auto overscroll-x-contain" data-list-scroll>
          <table className="list-table w-full text-[15px]" data-photo={photo} data-stick-choose={onToggle ? "" : undefined}>
            <thead className="text-left text-[14px] text-ink bg-subtle">
              <tr>
                {onToggle && (
                  <th data-stick="choose" className={`pl-4 py-2.5 w-8 ${FROZEN}`}>
                    <input type="checkbox" className="h-4 w-4 accent-[var(--ink-primary)] align-middle" checked={allChosen} disabled={!items.length} aria-label="Choose every product" data-choose-all="list"
                      onChange={() => onChooseMany?.(items.map((it) => it.linkId))} />
                  </th>
                )}
                <ColHead k="product" className={th} widths={widths} onWidth={setWidth}>Product</ColHead>
                <ColHead k="area" className={th} widths={widths} onWidth={setWidth} menu={colMenu}>Area</ColHead>
                {more && <ColHead k="supplier" className={th} widths={widths} onWidth={setWidth} menu={colMenu}>Supplier</ColHead>}
                {more && <ColHead k="quantity" className={th} widths={widths} onWidth={setWidth} menu={colMenu}>Quantity</ColHead>}
                <ColHead k="shop" className={th} right widths={widths} onWidth={setWidth} menu={colMenu}>Retail price</ColHead>
                {more && <ColHead k="quote" className={th} widths={widths} onWidth={setWidth} menu={colMenu}>Supplier quotation</ColHead>}
                {more && seeCost && <ColHead k="cost" className={th} right widths={widths} onWidth={setWidth} menu={colMenu}>Supplier price</ColHead>}
                <ColHead k="price" className={th} right widths={widths} onWidth={setWidth} menu={colMenu}>Client price</ColHead>
                <ColHead k="total" className={th} right widths={widths} onWidth={setWidth} menu={colMenu}>Total</ColHead>
                {more && seeCost && <ColHead k="profit" className={th} right widths={widths} onWidth={setWidth} menu={colMenu}>Profit</ColHead>}
                <ColHead k="client" className={th} widths={widths} onWidth={setWidth} menu={colMenu}>Client Status</ColHead>
                {more && <><ColHead k="orderedby" className={th} widths={widths} onWidth={setWidth} menu={colMenu}>Ordered By</ColHead><ColHead k="ostatus" className={th} widths={widths} onWidth={setWidth} menu={colMenu}>Order status</ColHead><ColHead k="dstatus" className={th} widths={widths} onWidth={setWidth} menu={colMenu}>Delivery Status</ColHead><ColHead k="delivery" className={th} widths={widths} onWidth={setWidth} menu={colMenu}>Estimated delivery</ColHead></>}
                <ColHead k="notes" className={th} widths={widths} onWidth={setWidth} menu={colMenu}>Notes for this project</ColHead>
                {tools && <th className={`px-4 py-2.5 ${FROZEN}`}><span className="sr-only">Actions</span></th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {(zones.length === 0 || (items.length === 0 && waiting > 0)) && <tr><td colSpan={cols} className="px-4 py-8 text-ink-secondary" data-list-empty>{empty}</td></tr>}
              {narrowed && items.length === 0 && <tr><td colSpan={cols} className="px-4 py-8 text-ink-secondary" data-list-none>
                <span className="sticky left-4 inline-flex items-center gap-3">No product matches what is ticked above. <button type="button" className="btn btn-primary" onClick={showAll} data-list-none-all>Show all products</button></span>
              </td></tr>}
              {groups.map(({ zone, home, rows }, gi) => (
                <Fragment key={zone.id}>
                <tr className="bg-subtle/60" data-list-area={zone.id} data-zone={zone.id}>
                  <td colSpan={cols} className="px-4 pt-5 pb-3">
                    <button type="button" className="group/area sticky left-4 inline-flex items-baseline gap-3 text-left" aria-expanded={!folded.has(zone.id)} onClick={() => fold(zone.id)} data-area-fold={zone.id}
                      title={folded.has(zone.id) ? "Show these products" : "Fold these away"}>
                      <span aria-hidden className={`self-center h-8 w-8 shrink-0 grid place-items-center rounded-full border border-hairline bg-surface text-ink group-hover/area:border-strong transition-transform ${folded.has(zone.id) ? "-rotate-90" : ""}`}>
                        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 6l4.5 4.5L12.5 6" /></svg>
                      </span>
                      <span className="font-name text-[32px] leading-none group-hover/area:underline underline-offset-8 decoration-[var(--border-strong)] decoration-1">{zone.name}</span>
                      <span className="text-[12px] text-ink-muted num">{rows.length}</span>
                    </button>
                  </td>
                </tr>
                {!folded.has(zone.id) && rows.map((it) => {
                const c = cellsOf(it);
                return (
                  <tr key={it.linkId} data-zone={zone.id} data-link={it.linkId} data-chosen={selected.has(it.linkId) || undefined} className="group/row align-middle hover:bg-hover/60">
                    {onToggle && <td data-stick="choose" className="pl-4 py-3.5">{c.choose}</td>}
                    <td data-stick="product" className="px-3 py-2.5 min-w-[424px] max-w-[424px]" style={wide("product")}>{c.product}</td>
                    {show("area") && <td className="group/cell px-3 py-2.5 min-w-[130px]" data-areas data-mid style={wide("area")}><div className="relative flex items-center gap-1.5">{c.area}{c.areaCheck}</div></td>}
                    {more && show("supplier") && <td className="group/cell px-3 py-2.5 min-w-[120px]" data-supplier data-mid style={wide("supplier")}>{c.supplier}</td>}
                    {more && show("quantity") && <td className="group/cell px-3 py-2.5 text-right num w-[90px]" data-quantity data-mid style={wide("quantity")}>{c.quantity}</td>}
                    {show("shop") && <td className="group/cell px-3 py-2.5 text-right num min-w-[100px] text-ink-secondary" data-shop-price style={wide("shop")}>{c.shop}</td>}
                    {more && show("quote") && <td className="group/cell px-3 py-2.5 whitespace-nowrap" data-quote data-mid style={wide("quote")}>{c.quote}</td>}
                    {more && seeCost && show("cost") && <td className="group/cell px-3 py-2.5 text-right num min-w-[120px]" data-cost style={wide("cost")}>{c.cost}</td>}
                    {show("price") && <td className="group/cell px-3 py-2.5 text-right num min-w-[120px]" data-client-price style={wide("price")}>{c.price}</td>}
                    {show("total") && <td className="group/cell px-3 py-3.5 text-right num whitespace-nowrap font-medium" data-line-total style={wide("total")}>{c.total}</td>}
                    {more && seeCost && show("profit") && <td className="group/cell px-3 py-3.5 text-right num whitespace-nowrap" data-profit style={wide("profit")}>{c.profit}</td>}
                    {show("client") && <td className="group/cell px-3 py-2.5 whitespace-nowrap" data-client-answer={c.answer} data-mid style={wide("client")}>{c.client}</td>}
                    {more && show("orderedby") && <td className="group/cell px-3 py-3 whitespace-nowrap" data-mid style={wide("orderedby")} data-ordered-by={it.orderedBy ?? ""}>{c.orderedBy}</td>}
                    {more && show("ostatus") && <td className="group/cell px-3 py-3 whitespace-nowrap" data-mid style={wide("ostatus")}>{c.order}</td>}
                    {more && show("dstatus") && <td className="group/cell px-3 py-3 whitespace-nowrap" data-mid style={wide("dstatus")}>{c.dstatus}</td>}
                    {more && show("delivery") && <td className="group/cell px-3 py-3 whitespace-nowrap num" style={wide("delivery")} data-delivery>{c.delivery}</td>}
                    {show("notes") && <td className="group/cell px-3 py-2.5 w-full min-w-[620px] max-w-0" data-notes style={wide("notes")}>{c.notes}</td>}
                    {tools && <td className="px-3 py-2.5">{c.tools}</td>}
                  </tr>
                );
              })}
                {onAddRow && home && !folded.has(zone.id) && <tr data-add-row data-zone={zone.id}><td colSpan={cols} className="px-4 py-1">{newLine(home, gi === groups.length - 1)}</td></tr>}
                </Fragment>
              ))}
            </tbody>
            {items.length > 0 && oneCurrency && (
              <tfoot className="border-t border-strong text-[15px]" data-list-totals>
                <tr>
                  <td colSpan={(onToggle ? 1 : 0) + 3 + (more ? 3 : 0) - ["area", "shop"].filter((k) => !show(k)).length - (more ? ["quantity", "supplier", "quote"].filter((k) => !show(k)).length : 0)} className="px-4 py-3 text-ink-secondary">{totalText}</td>
                  {more && seeCost && show("cost") && <td className="px-3 py-3 text-right num" data-total="cost">{formatMoney(totalCost.toFixed(2), oneCurrency)}</td>}
                  {show("price") && <td className="px-3 py-3 text-right num font-medium" data-total={show("total") ? undefined : "price"}>{show("total") ? "" : formatMoney(totalPrice.toFixed(2), oneCurrency)}</td>}
                  {show("total") && <td className="px-3 py-3 text-right num font-medium" data-total="price">{formatMoney(totalPrice.toFixed(2), oneCurrency)}</td>}
                  {more && seeCost && show("profit") && <td className="px-3 py-3 text-right num" data-total="profit">{formatMoney(totalProfit.toFixed(2), oneCurrency)}</td>}
                  {(() => { const n = 2 + (more ? 4 : 0) + (tools ? 1 : 0) - ["client", "notes"].filter((k) => !show(k)).length - (more ? ["orderedby", "ostatus", "delivery", "dstatus"].filter((k) => !show(k)).length : 0); return n > 0 ? <td colSpan={n} /> : null; })()}
                </tr>
              </tfoot>
            )}
          </table>
          {/* Room under the last line for the bar of ticked products. */}
          {selected.size > 0 && <div aria-hidden className="h-[84px]" />}
        </div>
      </div>
    </div>
  );
}
