"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { LocalTime } from "@/components/local-time";
import { forCaps } from "@/lib/caps";
import { StudioFooter as Footer, StudioMark, type Studio } from "@/components/studio-mark";
import { brandColor } from "@/lib/brand";
import { ANSWER_TAP, CLIENT_ANSWERS, type ClientAnswer } from "@/lib/item-steps";
import type { ClientComment, ClientItem } from "@/lib/presentations";
import { sharePath } from "@/lib/share-key";
import { addNote, decide, sendChoices, type ClientFail } from "./actions";

/**
 * The page a studio's client opens (design references 01 and 04): the studio's mark top right, one large card
 * per piece with its photo, letter-spaced serif name and client price, and one answer per piece in the words
 * clients use (founder, 22 Dec 2026): let's get this, I like it but the price, something similar but cheaper, or no.
 * Answers save as the client goes (the studio is told each time); "Send my choices" closes the link for good.
 */

/** What the client has said about one piece; "none" until they tap. */
type Said = ClientAnswer | "none";
const saidOf = (i: Pick<ClientItem, "decision" | "remark">): Said => (i.decision === "approved" ? "yes" : i.decision === "rejected" ? "no" : i.remark ?? "none");
const wire = (s: Said) => ({ decision: s === "yes" ? "approved" as const : s === "no" ? "rejected" as const : "pending" as const, remark: s === "price" || s === "cheaper" ? s : null });
/** The words on the photo once an answer is given. */
const SAID_PILL: Record<ClientAnswer, [string, string]> = {
  yes: ["Let\u2019s get this", "pill-green"], price: ["Unsure about the price", "pill-yellow"], cheaper: ["Find something cheaper", "pill-yellow"], no: ["Not this one", "pill-red"],
};
const SAID_ON: Record<ClientAnswer, string> = {
  yes: "bg-[var(--pill-green-ink)]", price: "bg-[var(--pill-yellow-ink)]", cheaper: "bg-[var(--pill-yellow-ink)]", no: "bg-[var(--pill-red-ink)]",
};

const NAME_KEY = "presents:client-name";
const OFFLINE: ClientFail = { ok: false, error: "That didn't save. Check your connection and try again." };

function price(amount: string, currency: string) {
  const n = Number(amount);
  const whole = Number.isInteger(n);
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency, minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(n);
  } catch {
    return `${n.toFixed(whole ? 0 : 2)} ${currency}`;
  }
}

const qtyText = (q: string) => String(Number(q));
const total = (amount: string, q: string) => (Math.round(Number(amount) * 100 * Number(q)) / 100).toFixed(2);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function groupsOf(items: ClientItem[], key: (i: ClientItem) => string | null, other: string) {
  const out = new Map<string, ClientItem[]>();
  for (const i of items) {
    const k = key(i) ?? other;
    out.set(k, [...(out.get(k) ?? []), i]);
  }
  const rest = out.get(other);
  if (rest && out.size > 1) { out.delete(other); out.set(other, rest); }
  return [...out.entries()];
}

export function ClientView(props: {
  token: string; studio: Studio; description: string; date: string; expiresAt: string; items: ClientItem[]; comments: ClientComment[];
}) {
  const { token, studio, items } = props;
  const [decisions, setDecisions] = useState<Record<string, Said>>(() => Object.fromEntries(items.map((i) => [i.id, saidOf(i)])));
  const [notes, setNotes] = useState(props.comments);
  const [inflight, setInflight] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"open" | "confirm" | "sending" | "sent">("open");
  const [name, setName] = useState<string | null>(null);
  const hasAreas = items.some((i) => i.zoneNames.length > 0);
  const [by, setBy] = useState<"area" | "category">(hasAreas ? "area" : "category");

  // Answers for one piece go to the server one after another, so the last tap always wins.
  const saved = useRef<Record<string, Said>>({ ...decisions });
  const queue = useRef<Record<string, Promise<void>>>({});
  const seq = useRef<Record<string, number>>({});

  const closed = () => window.location.replace(`${sharePath(token)}/closed`);

  function answer(id: string, choice: ClientAnswer) {
    if (phase !== "open" && phase !== "confirm") return;
    const next: Said = decisions[id] === choice ? "none" : choice;
    setDecisions((s) => ({ ...s, [id]: next }));
    const mine = (seq.current[id] = (seq.current[id] ?? 0) + 1);
    setInflight((n) => n + 1);
    queue.current[id] = (queue.current[id] ?? Promise.resolve()).then(async () => {
      const r = await decide({ token, itemId: id, ...wire(next) }).catch(() => OFFLINE);
      if (r.ok) { saved.current[id] = next; return; }
      if (r.closed) return closed();
      if (seq.current[id] === mine) setDecisions((s) => ({ ...s, [id]: saved.current[id] }));
      setError(r.error);
    }).finally(() => setInflight((n) => n - 1));
  }

  async function send() {
    setPhase("sending");
    setError(null);
    await Promise.all(Object.values(queue.current));
    const r = await sendChoices({ token }).catch(() => OFFLINE);
    if (r.ok) { setPhase("sent"); window.scrollTo({ top: 0 }); return; }
    if (r.closed) return closed();
    setPhase("confirm");
    setError(r.error);
  }

  const rememberName = (v: string) => { setName(v); try { localStorage.setItem(NAME_KEY, v); } catch {} };
  const loadName = () => { if (name === null) { try { setName(localStorage.getItem(NAME_KEY) ?? ""); } catch { setName(""); } } };

  const values = Object.values(decisions);
  const said = (k: Said) => values.filter((d) => d === k).length;
  const answered = items.length - said("none");
  const summary = [
    said("yes") ? `said yes to ${plural(said("yes"), "piece", "pieces")}` : null,
    said("price") ? `liked ${said("price")} but were unsure about the price` : null,
    said("cheaper") ? `asked for something cheaper in place of ${said("cheaper")}` : null,
    said("no") ? `said no to ${said("no")}` : null,
  ].filter(Boolean) as string[];
  const band = brandColor(studio.color);
  const brandStyle = band ? ({ "--brand": band } as React.CSSProperties) : undefined;
  const btn = band ? "btn-primary btn-brand" : "btn-primary";

  if (phase === "sent") {
    return (
      <main className="min-h-dvh flex flex-col" style={brandStyle}>
        {band && <div className="h-[3px]" style={{ background: band }} />}
        <div className="flex-1 mx-auto w-full max-w-[640px] px-6 py-16 sm:py-24 text-center" data-sent>
          <StudioMark studio={studio} />
          <h1 className="mt-14 font-display text-[44px] leading-[1.05]">Thank you</h1>
          <p className="mt-5 text-[16px] leading-relaxed text-ink-secondary">
            {answered === 0
              ? <>Your presentation is back with {studio.name}. You left every piece without an answer, so the studio will be in touch to talk them through.</>
              : <>Your choices are with {studio.name}. You {summary.length > 1 ? `${summary.slice(0, -1).join(", ")} and ${summary[summary.length - 1]}` : summary[0]}
                {items.length - answered > 0 ? `, and left ${items.length - answered} without an answer` : ""}. The studio will be in touch about the next steps.</>}
          </p>
          <p className="mt-3 text-[14px] text-ink-muted">This link is now closed, so your answers stay exactly as you sent them.</p>
        </div>
        <Footer studio={studio} />
      </main>
    );
  }

  const groups = by === "area"
    ? groupsOf(items, (i) => i.zoneNames[0] ?? null, "Other pieces")
    : groupsOf(items, (i) => i.groupName || null, "Other pieces");
  const canSwitch = hasAreas && items.length > 1 && groupsOf(items, (i) => i.groupName || null, "").length > 1;
  const locked = phase === "sending";

  return (
    <main className="min-h-dvh pb-40 touch-lg" style={brandStyle}>
      {band && <div className="h-[3px]" style={{ background: band }} />}
      <header className="mx-auto max-w-[1180px] px-5 sm:px-10 pt-8 sm:pt-12 flex justify-center">
        <StudioMark studio={studio} />
      </header>

      <section className="mx-auto max-w-[760px] px-5 sm:px-10 pt-10 sm:pt-14 text-center">
        <p className="eyebrow">Prepared for you · <LocalTime iso={`${props.date}T12:00:00Z`} withTime={false} /></p>
        <h1 className="mt-4 font-display text-[36px] sm:text-[48px] leading-[1.06]">{props.description}</h1>
        <p className="mt-5 mx-auto max-w-[560px] text-[15px] sm:text-[16px] leading-relaxed text-ink-secondary">
          Tell us what you think of each piece with one tap, and add a note wherever you have a thought. The studio sees every answer as you give it.
          When you are done, send your choices and the presentation closes.
        </p>
        <p className="mt-4 text-[13px] text-ink-muted">
          {plural(items.length, "piece", "pieces")} · this link is open until <LocalTime iso={props.expiresAt} />
        </p>
        {canSwitch && (
          <div className="mt-8 inline-flex rounded-full border border-strong bg-surface p-1 text-[15px] sm:text-[13px]" role="group" aria-label="Group the pieces">
            {(["area", "category"] as const).map((k) => (
              <button key={k} type="button" aria-pressed={by === k} onClick={() => setBy(k)}
                className={`h-12 sm:h-8 px-5 sm:px-4 rounded-full transition-colors ${by === k ? "bg-ink text-white" : "text-ink-secondary hover:text-ink"}`}>
                {k === "area" ? "By area" : "By category"}
              </button>
            ))}
          </div>
        )}
      </section>

      {groups.map(([group, list]) => (
        <section key={group} className="mx-auto max-w-[1180px] px-4 sm:px-10 pt-14 sm:pt-20" data-group={group}>
          <div className="flex items-center gap-4 sm:gap-6">
            <span className="h-px flex-1 bg-[var(--border-strong)]" />
            <h2 className="font-display uppercase tracking-[0.22em] text-[19px] sm:text-[22px] text-center">{forCaps(group)}</h2>
            <span className="h-px flex-1 bg-[var(--border-strong)]" />
          </div>
          <p className="mt-2 text-center text-[12px] text-ink-muted">{plural(list.length, "piece", "pieces")}</p>
          <div className={`mt-8 sm:mt-10 grid gap-6 sm:gap-8 ${list.length > 1 ? "lg:grid-cols-2" : "max-w-[620px] mx-auto"}`}>
            {list.map((item) => (
              <PieceCard key={item.id} first={item.id === items[0]?.id} btn={btn} item={item} decision={decisions[item.id]} locked={locked} by={by}
                notes={notes.filter((n) => n.itemId === item.id)} onAnswer={answer} name={name} onLoadName={loadName}
                onNote={(body, noteId) => {
                  const author = (name ?? "").trim();
                  // Saved while it is typed; "Send my choices" waits for a note still on its way.
                  const run = (queue.current[`note:${item.id}`] ?? Promise.resolve()).then(async () => {
                    const r = await addNote({ token, itemId: item.id, body, author, noteId: noteId ?? undefined }).catch(() => OFFLINE);
                    if (r.ok) { rememberName(author); setNotes((s) => (s.some((x) => x.id === r.comment.id) ? s.map((x) => (x.id === r.comment.id ? r.comment : x)) : [...s, r.comment])); return r.comment.id; }
                    if (r.closed) closed();
                    setError(r.error);
                    return null;
                  });
                  queue.current[`note:${item.id}`] = run.then(() => undefined);
                  return run;
                }}
                onName={setName}
              />
            ))}
          </div>
        </section>
      ))}

      <Footer studio={studio} />

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-hairline bg-[rgba(252,250,246,0.95)] backdrop-blur" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
        {error && (
          <div role="alert" className="mx-auto max-w-[1180px] px-4 sm:px-10 pt-3">
            <button type="button" onClick={() => setError(null)} className="notice w-full text-left">{error} <span className="opacity-70">(close)</span></button>
          </div>
        )}
        {(phase === "confirm" || phase === "sending") && (
          <div className="mx-auto max-w-[1180px] px-4 sm:px-10 pt-4" data-confirm>
            <div className="rounded-[18px] border border-strong bg-surface shadow-card p-4 sm:p-5">
              <p className="font-display text-[22px] leading-tight">Send your choices to {studio.name}?</p>
              <p className="mt-2 text-[14px] leading-relaxed text-ink-secondary">
                The link closes once you send them, so the answers can&apos;t be changed afterwards.
                {items.length - answered > 0 && <> {plural(items.length - answered, "piece has", "pieces have")} no answer yet.</>}
              </p>
              <div className="mt-4 flex flex-wrap gap-2.5">
                <button type="button" className={btn} onClick={send} disabled={locked} data-send-now>{locked ? "Sending…" : "Send now"}</button>
                <button type="button" className="btn-quiet" onClick={() => setPhase("open")} disabled={locked}>Not yet</button>
              </div>
            </div>
          </div>
        )}
        <div className="mx-auto max-w-[1180px] px-4 sm:px-10 py-3 flex items-center gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-[14px] num" data-progress><span className="font-medium">{answered}</span> of {items.length} answered</p>
            <div className="mt-1.5 h-1 rounded-full bg-subtle overflow-hidden">
              <div className="h-full rounded-full bg-ink transition-[width] duration-300" style={{ width: `${items.length ? (answered / items.length) * 100 : 0}%` }} />
            </div>
          </div>
          <span className="hidden sm:inline text-[12px] text-ink-muted" aria-live="polite">{inflight > 0 ? "Saving…" : "Every answer is saved"}</span>
          <button type="button" className={`${btn} shrink-0`} disabled={phase !== "open"} onClick={() => setPhase("confirm")} data-send>Send my choices</button>
        </div>
      </div>
    </main>
  );
}

function PieceCard({ first, btn, item, decision, locked, by, notes, onAnswer, onNote, name, onName, onLoadName }: {
  first: boolean; btn: string; item: ClientItem; decision: Said; locked: boolean; by: "area" | "category"; notes: ClientComment[];
  onAnswer: (id: string, d: ClientAnswer) => void; onNote: (body: string, noteId: string | null) => Promise<string | null>;
  name: string | null; onName: (v: string) => void; onLoadName: () => void;
}) {
  const photos = [item.imageUrl, ...item.gallery].filter((u, i, a): u is string => Boolean(u) && a.indexOf(u) === i);
  const [shown, setShown] = useState(0);
  const facts = ([["Dimensions", item.dimensions], ["Materials", item.materials], ["Finish", item.finish]] as const).filter(([, v]) => v);
  const q = Number(item.quantity);
  const also = by === "area" ? item.zoneNames.slice(1) : item.zoneNames;
  return (
    <article className="rounded-[28px] bg-surface border border-hairline shadow-card p-3 sm:p-4 flex flex-col" data-piece={item.id} data-decision={wire(decision).decision} data-said={decision}>
      <div className="relative aspect-[4/3] rounded-[18px] bg-matte overflow-hidden">
        {photos.length ? (
          <Image src={photos[shown]} alt={item.title} fill sizes="(max-width: 1024px) 100vw, 560px" className="object-contain p-6 sm:p-8 mix-blend-multiply" priority={first && shown === 0} />
        ) : (
          <span className="absolute inset-0 grid place-items-center font-display italic text-[18px] text-ink-muted">Photo to follow</span>
        )}
        {decision !== "none" && <span className={`absolute left-3 top-3 pill ${SAID_PILL[decision][1]}`} data-said-pill>{SAID_PILL[decision][0]}</span>}
      </div>
      {photos.length > 1 && (
        <div className="mt-2.5 flex gap-2 overflow-x-auto pb-1" aria-label="More photos">
          {photos.map((src, i) => (
            <button key={src} type="button" onClick={() => setShown(i)} aria-label={`Photo ${i + 1} of ${photos.length}`} aria-pressed={shown === i}
              className={`relative h-14 w-14 shrink-0 rounded-[10px] bg-matte overflow-hidden border ${shown === i ? "border-ink" : "border-hairline"}`}>
              <Image src={src} alt="" fill sizes="56px" className="object-contain p-1 mix-blend-multiply" />
            </button>
          ))}
        </div>
      )}

      <div className="px-2 sm:px-5 pt-6 text-center">
        {item.groupName && <p className="eyebrow">{forCaps(item.groupName)}</p>}
        <h3 className="mt-2 font-display text-[24px] sm:text-[26px] leading-[1.2]" data-piece-title>{item.title}</h3>
        {item.brand && <p className="mt-1.5 text-[13px] text-ink-secondary">by {item.brand}</p>}
        {item.alternativeTo && <p className="mt-1 text-[12px] text-ink-muted" data-alternative-to>An alternative to {item.alternativeTo}</p>}
        {also.length > 0 && <p className="mt-1 text-[12px] text-ink-muted">{by === "area" ? "Also for" : "For"} {also.join(", ")}</p>}
        <p className="mt-6 text-[12px] tracking-[0.2em] uppercase text-ink-secondary" data-price-kind={item.clientPrice != null && item.roughPct ? "rough" : "price"}>{item.clientPrice != null && item.roughPct ? "Rough estimate" : "Client price"}</p>
        {item.clientPrice != null ? (
          <>
            <p className="mt-1.5 font-display text-[30px] sm:text-[34px] leading-none num" data-price>{price(item.clientPrice, item.currency)}</p>
            {item.roughPct && <p className="mt-2 text-[13px] text-ink-secondary num" data-rough>About this much, give or take {Number(item.roughPct)}%. The final price follows.</p>}
            {q !== 1 && <p className="mt-2 text-[13px] text-ink-secondary num">Each, for {qtyText(item.quantity)}: {item.roughPct ? "about " : ""}{price(total(item.clientPrice, item.quantity), item.currency)} in total</p>}
          </>
        ) : (
          <>
            <p className="mt-2 font-display italic text-[22px] text-ink-secondary" data-price>Price on request</p>
            {q !== 1 && <p className="mt-1 text-[13px] text-ink-secondary num">Quantity {qtyText(item.quantity)}</p>}
          </>
        )}
      </div>

      {(facts.length > 0 || item.description) && (
        <div className="mx-2 sm:mx-5 mt-6 pt-4 border-t border-hairline text-[14px]">
          {facts.length > 0 && (
            <dl className="space-y-2">
              {facts.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[96px_1fr] gap-3 text-left">
                  <dt className="text-ink-muted">{k}</dt><dd className="text-ink-secondary whitespace-pre-line">{v}</dd>
                </div>
              ))}
            </dl>
          )}
          {item.description && (
            <details className="mt-3 group/d">
              <summary className="cursor-pointer text-[13px] text-ink-secondary hover:text-ink list-none">
                <span className="underline decoration-[var(--border-strong)] underline-offset-4">About this piece</span>
              </summary>
              <p className="mt-2 text-left text-ink-secondary leading-relaxed whitespace-pre-line">{item.description}</p>
            </details>
          )}
        </div>
      )}

      <div className="mt-auto px-2 sm:px-5 pt-6">
        <div className="grid grid-cols-2 gap-2.5" role="group" aria-label={`What do you think of ${item.title}?`} data-answers>
          {/* Two answers and a note (founder, 24 Dec 2026): a ready-made "cheaper" button is one everyone would press. An older remark still shows where it was given. */}
          {CLIENT_ANSWERS.filter((d) => d === "yes" || d === "no" || d === decision).map((d) => {
            const on = decision === d;
            return (
              <button key={d} type="button" disabled={locked} aria-pressed={on} onClick={() => onAnswer(item.id, d)}
                data-answer={d === "yes" ? "approved" : d === "no" ? "rejected" : d}
                className={`min-h-[52px] px-2 py-2 rounded-[14px] border text-[14px] sm:text-[15px] leading-tight font-medium transition-colors disabled:opacity-50 ${on ? `${SAID_ON[d]} border-transparent text-white` : "bg-surface border-strong text-ink hover:bg-hover"}`}>
                {ANSWER_TAP[d]}
              </button>
            );
          })}
        </div>
        <p className="mt-2 h-4 text-center text-[12px] text-ink-muted">{decision === "no" ? "Add a note below to say why, if you like." : decision !== "none" ? "Tap it again to take your answer back." : ""}</p>
        <Notes btn={btn} notes={notes} onNote={onNote} name={name} onName={onName} onLoadName={onLoadName} locked={locked} />
      </div>
    </article>
  );
}

function Notes({ btn, notes, onNote, name, onName, onLoadName, locked }: {
  btn: string; notes: ClientComment[]; onNote: (body: string, noteId: string | null) => Promise<string | null>; name: string | null; onName: (v: string) => void; onLoadName: () => void; locked: boolean;
}) {
  // Founder, 28 Dec 2026 ("Save the note as they type"): there is no button to send a note. What is typed is saved a
  // moment after the last key and when the field is left, and "Done" only puts the field away.
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const draft = useRef<string | null>(null);
  const last = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const save = async (text: string) => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const next = text.trim();
    if (!next || next === last.current) return;
    last.current = next;
    setState("saving");
    const id = await onNote(next, draft.current);
    if (id) { draft.current = id; setState("saved"); } else { last.current = ""; setState("failed"); }
  };
  const typed = (text: string) => {
    setBody(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(text), 900);
  };
  const done = () => { void save(body); setOpen(false); setBody(""); draft.current = null; last.current = ""; setState("idle"); };
  const shown = open && draft.current ? notes.filter((n) => n.id !== draft.current) : notes;
  void btn;
  return (
    <div className="mt-3 pb-3" data-notes>
      {shown.length > 0 && (
        <ul className="mb-3 space-y-2.5">
          {shown.map((n) => (
            <li key={n.id} className="rounded-[14px] bg-subtle px-3.5 py-2.5 text-left text-[14px]" data-note>
              <p className="text-[12px] text-ink-muted">{n.author} · <LocalTime iso={n.createdAt} /></p>
              <p className="mt-1 whitespace-pre-line leading-relaxed">{n.body}</p>
            </li>
          ))}
        </ul>
      )}
      {open ? (
        <div className="space-y-2.5 text-left" data-note-form>
          <textarea className="input min-h-[96px] text-[15px]" value={body} onChange={(e) => typed(e.target.value)} onBlur={() => void save(body)} maxLength={2000}
            placeholder="A question or a thought for the studio" aria-label="Your note" autoFocus disabled={locked} />
          <input className="input text-[15px]" value={name ?? ""} onChange={(e) => onName(e.target.value)} maxLength={80}
            placeholder="Your name (optional)" aria-label="Your name" disabled={locked} onBlur={() => { if (draft.current) { last.current = ""; void save(body); } }} />
          <div className="flex items-center gap-3">
            <button type="button" className="h-12 sm:h-10 rounded-[12px] border border-strong px-5 text-[15px] sm:text-[14px] text-ink hover:bg-hover" onClick={done} data-note-done>Done</button>
            <p className="text-[13px] text-ink-muted" role="status" data-note-state={state}>
              {state === "saving" ? "Saving…" : state === "saved" ? "Saved. The studio can read it." : state === "failed" ? "Not saved yet. Check your connection." : "Saved as you type."}
            </p>
          </div>
        </div>
      ) : (
        <button type="button" className="w-full h-12 sm:h-10 rounded-[12px] border border-strong text-[15px] sm:text-[14px] text-ink hover:bg-hover disabled:opacity-50"
          onClick={() => { onLoadName(); setOpen(true); }} disabled={locked} data-add-note>
          {notes.length ? "Add another note" : "Leave a note"}
        </button>
      )}
    </div>
  );
}
