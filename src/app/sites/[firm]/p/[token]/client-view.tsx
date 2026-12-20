"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { LocalTime } from "@/components/local-time";
import { brandColor } from "@/lib/brand";
import type { ClientComment, ClientItem } from "@/lib/presentations";
import { addNote, decide, sendChoices, type ClientFail } from "./actions";

/**
 * The page a studio's client opens (design references 01 and 04): the studio's mark top right, one large card
 * per piece with its photo, letter-spaced serif name and client price, and plain Approve and Decline buttons.
 * Answers save as the client goes (the studio is told each time); "Send my choices" closes the link for good.
 */

type Decision = ClientItem["decision"];
export type Studio = {
  name: string; logoUrl: string | null; color: string | null;
  phone: string | null; email: string | null; website: string | null; address: string | null;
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

function StudioMark({ studio, small = false }: { studio: Studio; small?: boolean }) {
  if (studio.logoUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={studio.logoUrl} alt={studio.name} data-studio-logo className={`${small ? "h-9" : "h-11 sm:h-14"} w-auto max-w-[240px] object-contain`} />;
  }
  return <span data-studio-logo className={`font-display uppercase ${small ? "text-[17px]" : "text-[19px] sm:text-[22px]"} tracking-[0.3em] leading-none`}>{studio.name}</span>;
}

export function ClientView(props: {
  token: string; studio: Studio; description: string; date: string; expiresAt: string; items: ClientItem[]; comments: ClientComment[];
}) {
  const { token, studio, items } = props;
  const [decisions, setDecisions] = useState<Record<string, Decision>>(() => Object.fromEntries(items.map((i) => [i.id, i.decision])));
  const [notes, setNotes] = useState(props.comments);
  const [inflight, setInflight] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"open" | "confirm" | "sending" | "sent">("open");
  const [name, setName] = useState<string | null>(null);
  const hasAreas = items.some((i) => i.zoneNames.length > 0);
  const [by, setBy] = useState<"area" | "category">(hasAreas ? "area" : "category");

  // Answers for one piece go to the server one after another, so the last tap always wins.
  const saved = useRef<Record<string, Decision>>({ ...decisions });
  const queue = useRef<Record<string, Promise<void>>>({});
  const seq = useRef<Record<string, number>>({});

  const closed = () => window.location.replace(`/p/${token}/closed`);

  function answer(id: string, choice: "approved" | "rejected") {
    if (phase !== "open" && phase !== "confirm") return;
    const next: Decision = decisions[id] === choice ? "pending" : choice;
    setDecisions((s) => ({ ...s, [id]: next }));
    const mine = (seq.current[id] = (seq.current[id] ?? 0) + 1);
    setInflight((n) => n + 1);
    queue.current[id] = (queue.current[id] ?? Promise.resolve()).then(async () => {
      const r = await decide({ token, itemId: id, decision: next }).catch(() => OFFLINE);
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
  const approved = values.filter((d) => d === "approved").length;
  const declined = values.filter((d) => d === "rejected").length;
  const answered = approved + declined;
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
              : <>Your choices are with {studio.name}. You approved {plural(approved, "piece", "pieces")} and declined {declined}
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
    <main className="min-h-dvh pb-40" style={brandStyle}>
      {band && <div className="h-[3px]" style={{ background: band }} />}
      <header className="mx-auto max-w-[1180px] px-5 sm:px-10 pt-6 sm:pt-10 flex justify-end">
        <StudioMark studio={studio} />
      </header>

      <section className="mx-auto max-w-[760px] px-5 sm:px-10 pt-10 sm:pt-14 text-center">
        <p className="eyebrow">Prepared for you · <LocalTime iso={`${props.date}T12:00:00Z`} withTime={false} /></p>
        <h1 className="mt-4 font-display text-[36px] sm:text-[48px] leading-[1.06]">{props.description}</h1>
        <p className="mt-5 text-[15px] sm:text-[16px] leading-relaxed text-ink-secondary">
          Approve or decline each piece, and leave a note wherever you have a thought. The studio sees every answer as you give it.
          When you have decided, send your choices and the presentation closes.
        </p>
        <p className="mt-4 text-[13px] text-ink-muted">
          {plural(items.length, "piece", "pieces")} · this link is open until <LocalTime iso={props.expiresAt} />
        </p>
        {canSwitch && (
          <div className="mt-8 inline-flex rounded-full border border-strong bg-surface p-1 text-[13px]" role="group" aria-label="Group the pieces">
            {(["area", "category"] as const).map((k) => (
              <button key={k} type="button" aria-pressed={by === k} onClick={() => setBy(k)}
                className={`h-8 px-4 rounded-full transition-colors ${by === k ? "bg-ink text-white" : "text-ink-secondary hover:text-ink"}`}>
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
            <h2 className="font-display uppercase tracking-[0.22em] text-[19px] sm:text-[22px] text-center">{group}</h2>
            <span className="h-px flex-1 bg-[var(--border-strong)]" />
          </div>
          <p className="mt-2 text-center text-[12px] text-ink-muted">{plural(list.length, "piece", "pieces")}</p>
          <div className={`mt-8 sm:mt-10 grid gap-6 sm:gap-8 ${list.length > 1 ? "lg:grid-cols-2" : "max-w-[620px] mx-auto"}`}>
            {list.map((item) => (
              <PieceCard key={item.id} first={item.id === items[0]?.id} btn={btn} item={item} decision={decisions[item.id]} locked={locked} by={by}
                notes={notes.filter((n) => n.itemId === item.id)} onAnswer={answer} name={name} onLoadName={loadName}
                onNote={async (body) => {
                  const author = (name ?? "").trim();
                  const r = await addNote({ token, itemId: item.id, body, author }).catch(() => OFFLINE);
                  if (r.ok) { rememberName(author); setNotes((s) => [...s, r.comment]); return true; }
                  if (r.closed) closed();
                  setError(r.error);
                  return false;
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
  first: boolean; btn: string; item: ClientItem; decision: Decision; locked: boolean; by: "area" | "category"; notes: ClientComment[];
  onAnswer: (id: string, d: "approved" | "rejected") => void; onNote: (body: string) => Promise<boolean>;
  name: string | null; onName: (v: string) => void; onLoadName: () => void;
}) {
  const photos = [item.imageUrl, ...item.gallery].filter((u, i, a): u is string => Boolean(u) && a.indexOf(u) === i);
  const [shown, setShown] = useState(0);
  const facts = ([["Dimensions", item.dimensions], ["Materials", item.materials], ["Finish", item.finish]] as const).filter(([, v]) => v);
  const q = Number(item.quantity);
  const also = by === "area" ? item.zoneNames.slice(1) : item.zoneNames;
  return (
    <article className="rounded-[28px] bg-surface border border-hairline shadow-card p-3 sm:p-4 flex flex-col" data-piece={item.id} data-decision={decision}>
      <div className="relative aspect-[4/3] rounded-[18px] bg-matte overflow-hidden">
        {photos.length ? (
          <Image src={photos[shown]} alt={item.title} fill sizes="(max-width: 1024px) 100vw, 560px" className="object-contain p-6 sm:p-8 mix-blend-multiply" priority={first && shown === 0} />
        ) : (
          <span className="absolute inset-0 grid place-items-center font-display italic text-[18px] text-ink-muted">Photo to follow</span>
        )}
        {decision !== "pending" && (
          <span className={`absolute left-3 top-3 pill ${decision === "approved" ? "pill-green" : "pill-red"}`}>{decision === "approved" ? "Approved" : "Declined"}</span>
        )}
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
        {item.groupName && <p className="eyebrow">{item.groupName}</p>}
        <h3 className="mt-2 font-display uppercase tracking-[0.1em] text-[23px] sm:text-[27px] leading-[1.18]" data-piece-title>{item.title}</h3>
        {item.brand && <p className="mt-1.5 text-[13px] text-ink-secondary">by {item.brand}</p>}
        {also.length > 0 && <p className="mt-1 text-[12px] text-ink-muted">{by === "area" ? "Also for" : "For"} {also.join(", ")}</p>}
        <p className="mt-6 text-[11px] tracking-[0.22em] uppercase text-ink-secondary">Client price</p>
        {item.clientPrice != null ? (
          <>
            <p className="mt-1.5 font-display text-[30px] sm:text-[34px] leading-none num" data-price>{price(item.clientPrice, item.currency)}</p>
            {q !== 1 && <p className="mt-2 text-[13px] text-ink-secondary num">Each, for {qtyText(item.quantity)}: {price(total(item.clientPrice, item.quantity), item.currency)} in total</p>}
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
        <div className="grid grid-cols-2 gap-2.5">
          {(["approved", "rejected"] as const).map((d) => {
            const on = decision === d;
            const tone = d === "approved" ? "bg-[var(--pill-green-ink)]" : "bg-[var(--pill-red-ink)]";
            return (
              <button key={d} type="button" disabled={locked} aria-pressed={on} onClick={() => onAnswer(item.id, d)}
                aria-label={`${d === "approved" ? "Approve" : "Decline"} ${item.title}`} data-answer={d}
                className={`h-12 rounded-[14px] border text-[15px] font-medium transition-colors disabled:opacity-50 ${on ? `${tone} border-transparent text-white` : "bg-surface border-strong text-ink hover:bg-hover"}`}>
                {d === "approved" ? (on ? "Approved" : "Approve") : (on ? "Declined" : "Decline")}
              </button>
            );
          })}
        </div>
        <p className="mt-2 h-4 text-center text-[12px] text-ink-muted">{decision !== "pending" ? "Tap it again to take your answer back." : ""}</p>
        <Notes btn={btn} notes={notes} onNote={onNote} name={name} onName={onName} onLoadName={onLoadName} locked={locked} />
      </div>
    </article>
  );
}

function Notes({ btn, notes, onNote, name, onName, onLoadName, locked }: {
  btn: string; notes: ClientComment[]; onNote: (body: string) => Promise<boolean>; name: string | null; onName: (v: string) => void; onLoadName: () => void; locked: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="mt-3 pb-3" data-notes>
      {notes.length > 0 && (
        <ul className="mb-3 space-y-2.5">
          {notes.map((n) => (
            <li key={n.id} className="rounded-[14px] bg-subtle px-3.5 py-2.5 text-left text-[14px]" data-note>
              <p className="text-[12px] text-ink-muted">{n.author} · <LocalTime iso={n.createdAt} /></p>
              <p className="mt-1 whitespace-pre-line leading-relaxed">{n.body}</p>
            </li>
          ))}
        </ul>
      )}
      {open ? (
        <form className="space-y-2.5 text-left" onSubmit={async (e) => {
          e.preventDefault();
          if (!body.trim() || busy) return;
          setBusy(true);
          const ok = await onNote(body.trim());
          setBusy(false);
          if (ok) { setBody(""); setOpen(false); }
        }}>
          <textarea className="input min-h-[96px] text-[15px]" value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000}
            placeholder="A question or a thought for the studio" aria-label="Your note" autoFocus disabled={busy || locked} />
          <input className="input text-[15px]" value={name ?? ""} onChange={(e) => onName(e.target.value)} maxLength={80}
            placeholder="Your name (optional)" aria-label="Your name" disabled={busy || locked} />
          <div className="flex gap-2">
            <button type="submit" className={btn} disabled={!body.trim() || busy || locked}>{busy ? "Sending…" : "Send note"}</button>
            <button type="button" className="btn-quiet" onClick={() => { setOpen(false); setBody(""); }} disabled={busy}>Cancel</button>
          </div>
        </form>
      ) : (
        <button type="button" className="w-full h-10 rounded-[12px] text-[14px] text-ink-secondary hover:text-ink hover:bg-hover disabled:opacity-50"
          onClick={() => { onLoadName(); setOpen(true); }} disabled={locked} data-add-note>
          {notes.length ? "Add another note" : "Leave a note"}
        </button>
      )}
    </div>
  );
}

function Footer({ studio }: { studio: Studio }) {
  const web = studio.website ? (/^https?:\/\//i.test(studio.website) ? studio.website : `https://${studio.website}`) : null;
  const webLabel = studio.website?.replace(/^https?:\/\//i, "").replace(/\/$/, "");
  return (
    <footer className="mx-auto max-w-[1180px] px-5 sm:px-10 pt-24 pb-10 text-center" data-studio-footer>
      <div className="mx-auto h-px max-w-[220px] bg-[var(--border-strong)]" />
      <div className="mt-10 flex justify-center"><StudioMark studio={studio} small /></div>
      <div className="mt-5 space-y-1.5 text-[14px] text-ink-secondary">
        {studio.address && <p className="whitespace-pre-line">{studio.address}</p>}
        <p className="flex flex-wrap justify-center gap-x-5 gap-y-1.5">
          {studio.phone && <a className="hover:text-ink num" href={`tel:${studio.phone.replace(/[^\d+]/g, "")}`}>{studio.phone}</a>}
          {studio.email && <a className="hover:text-ink" href={`mailto:${studio.email}`}>{studio.email}</a>}
          {web && <a className="hover:text-ink" href={web} target="_blank" rel="noopener noreferrer">{webLabel}</a>}
        </p>
      </div>
      <p className="mt-10 text-[11px] tracking-[0.16em] uppercase text-ink-muted">Presented with presents.design</p>
    </footer>
  );
}
