"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { downscale } from "@/lib/images-client";
import { FIELDS, FIELD_LABEL, lineKey, linesOf, mapSheet, type Field, type Line, type Mapping } from "@/lib/sheet-map";
import { readSheetFile, SheetError, type Workbook } from "@/lib/sheet-read";
import { importLine, prepareImport } from "./import-actions";

/**
 * A studio's own sheet, dropped as it is (founder, 22 Dec 2026). The app reads it, says in one screen what it
 * found and which column goes where, and on one press the lines become the project's list. Anything it could not
 * read with certainty comes in anyway and is marked to check.
 */

const MAX_LINES = 1000;
const AT_ONCE = 4;
const plural = (n: number, one = "product", more = "products") => `${n} ${n === 1 ? one : more}`;

type Outcome = { added: number; already: number; failed: number[]; toCheck: number; stopped: boolean; note?: string };

/** The area for lines whose sheet names no room. */
const NO_ROOM = "From the sheet";

export function ImportDialog({ projectId, file, can, onClose, onDone }: {
  projectId: string; file: File;
  /** May she see supplier prices: without it a cost column is left out. */
  can: { seeCost: boolean };
  onClose: () => void;
  /** Called once lines have come in, so the board can show them. */
  onDone: (added: number) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [book, setBook] = useState<Workbook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const [maps, setMaps] = useState<Mapping[]>([]);
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const stop = useRef(false);

  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  useEffect(() => {
    let live = true;
    readSheetFile(file).then((b) => {
      if (!live) return;
      const all = b.sheets.map(mapSheet);
      // Open on the sheet with the most products, which is the project's list in a workbook with side sheets.
      const counts = b.sheets.map((s, i) => linesOf(s, all[i]).lines.length);
      setMaps(all); setAt(counts.indexOf(Math.max(...counts))); setBook(b);
    }).catch((e) => { if (live) setError(e instanceof SheetError ? e.message : "This file couldn't be read. Save it as Excel (.xlsx) or CSV and drop it again."); });
    return () => { live = false; };
  }, [file]);

  const sheet = book?.sheets[at] ?? null;
  const mapping = maps[at] ?? null;
  const read = useMemo(() => (sheet && mapping ? linesOf(sheet, mapping) : null), [sheet, mapping]);
  const lines = useMemo(() => (read ? read.lines.map((l) => (can.seeCost ? l : { ...l, cost: null, check: l.check.filter((c) => c !== "cost") })) : []), [read, can.seeCost]);
  const taking = lines.slice(0, MAX_LINES);
  const hasName = Boolean(mapping?.columns.some((c) => c.field === "name"));
  const withPicture = sheet ? taking.filter((l) => sheet.pictures.has(l.row - 1)).length : 0;
  const busy = progress !== null && outcome === null;

  const setField = (index: number, field: Field | null) => setMaps((old) => old.map((m, i) => (i !== at ? m : {
    ...m, columns: m.columns.map((c) => (c.index === index ? { ...c, field, guessed: false } : field && c.field === field ? { ...c, field: null, guessed: false } : c)),
  })));

  const close = () => { if (busy) return; onClose(); };

  async function bringIn() {
    if (!book || !sheet || !taking.length || busy) return;
    stop.current = false;
    setProgress({ done: 0, of: taking.length });
    const names = (pick: (l: Line) => string | null) => [...new Set(taking.map(pick).filter((x): x is string => Boolean(x)))];
    const tally = new Map<string, number>();
    // The list is kept by area (founder, 23 Dec 2026), so a line whose sheet names no room goes into an area of its own.
    const areaOf = (l: Line) => l.area || NO_ROOM;
    for (const l of taking) tally.set(areaOf(l), (tally.get(areaOf(l)) ?? 0) + 1);
    const plan = await prepareImport({ projectId, areas: [...tally].slice(0, 80).map(([name, count]) => ({ name, count })), suppliers: names((l) => l.supplier).slice(0, 400) })
      .catch(() => ({ ok: false as const, error: "That couldn't be started. Check your connection and try again." }));
    if (!plan.ok) { setProgress(null); setError(plan.error); return; }
    const have = new Set(plan.have);
    const out: Outcome = { added: 0, already: 0, failed: [], toCheck: 0, stopped: false, note: plan.note };
    let next = 0, done = 0;
    const one = async (line: Line, index: number) => {
      if (have.has(lineKey(line.name, line.link))) { out.already++; return; }
      const form = new FormData();
      form.set("projectId", projectId);
      form.set("at", String(plan.at + index));
      const { row, ...rest } = line;
      const area = areaOf(line);
      form.set("line", JSON.stringify(rest));
      const zoneId = plan.areas[area.replace(/\s+/g, " ").trim().toLowerCase()];
      if (zoneId) form.set("zoneId", zoneId);
      const path = sheet.pictures.get(row - 1);
      if (path) {
        try {
          const blob = await book.picture(path);
          if (blob) form.set("photo", new File([await downscale(blob, 1600, 1600, 0.85)], "photo.jpg", { type: "image/jpeg" }));
        } catch { /* a picture that can't be read is left out; the line still comes in */ }
      }
      let r = await importLine(form).catch(() => null);
      if (!r || !r.ok) r = await importLine(form).catch(() => null);
      if (r?.ok) { out.added++; if (line.check.length) out.toCheck++; }
      else out.failed.push(row);
    };
    const worker = async () => {
      while (next < taking.length && !stop.current) {
        const index = next++;
        await one(taking[index], index);
        setProgress({ done: ++done, of: taking.length });
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    out.stopped = stop.current && done < taking.length;
    out.failed.sort((a, b) => a - b);
    setOutcome(out);
    if (out.added) onDone(out.added);
  }

  const shown = sheet && mapping ? sheet.rows.slice(mapping.headerRow + 1).filter((r) => r.filter((c) => c.text).length > 1).slice(0, 5) : [];
  const options = FIELDS.filter((f) => f !== "cost" || can.seeCost);

  return (
    <dialog ref={ref} aria-label="Bring in a sheet" data-no-gesture data-import onClose={close} onCancel={(e) => { if (busy) e.preventDefault(); else close(); }}
      className="m-auto outline-none rounded-[20px] bg-surface text-ink border border-hairline shadow-lift p-0 backdrop:bg-black/30 w-[min(980px,calc(100vw/var(--ui,1)-2rem))] max-h-[calc(100vh/var(--ui,1)-2rem)]">
      <div className="p-6">
        {outcome ? (
          <div data-import-done>
            <h2 className="font-display text-[22px] leading-tight">{outcome.added ? `${plural(outcome.added)} ${outcome.added === 1 ? "is" : "are"} in the list` : "Nothing new came in"}</h2>
            <ul className="mt-3 space-y-1.5 text-[14px] text-ink-secondary">
              {outcome.toCheck > 0 && <li data-import-tocheck><span className="pill pill-yellow mr-2">Check</span>{plural(outcome.toCheck)} {outcome.toCheck === 1 ? "has" : "have"} something the sheet didn&apos;t say clearly. Each is marked in the list.</li>}
              {outcome.already > 0 && <li data-import-already>{plural(outcome.already, "line was", "lines were")} on the list already, so {outcome.already === 1 ? "it was" : "they were"} left as {outcome.already === 1 ? "it is" : "they are"}.</li>}
              {outcome.failed.length > 0 && <li data-import-failed className="text-[var(--pill-red-ink)]">{plural(outcome.failed.length, "line", "lines")} couldn&apos;t be brought in: {outcome.failed.length <= 12 ? `row ${outcome.failed.join(", ")}` : `rows ${outcome.failed.slice(0, 12).join(", ")} and ${outcome.failed.length - 12} more`}. Drop the sheet again to try just those.</li>}
              {outcome.stopped && <li>You stopped it before the end. Drop the sheet again to bring in the rest.</li>}
              {outcome.note && <li>{outcome.note}</li>}
            </ul>
            <div className="mt-5 flex justify-end"><button type="button" className="btn-primary" data-import-close onClick={onClose}>Open the list</button></div>
          </div>
        ) : error ? (
          <div data-import-error>
            <h2 className="font-display text-[22px] leading-tight">That sheet couldn&apos;t be read</h2>
            <p className="mt-2 text-[14px] text-ink-secondary" role="alert">{error}</p>
            <div className="mt-5 flex justify-end"><button type="button" className="btn-primary" onClick={onClose}>Close</button></div>
          </div>
        ) : !book || !sheet || !mapping || !read ? (
          <p className="text-[14px] text-ink-secondary" data-import-reading>Reading {file.name}…</p>
        ) : (
          <div data-import-review>
            <h2 className="font-display text-[22px] leading-tight">Bring in {file.name}</h2>
            <p className="mt-1 text-[13px] text-ink-secondary" data-import-found>
              {!mapping.columns.length || (hasName && !lines.length)
                ? <>This sheet has no products to bring in.</>
                : hasName
                ? <><span className="num">{lines.length}</span> {lines.length === 1 ? "product" : "products"} found{book.sheets.length > 1 ? <> on the sheet &ldquo;{sheet.name}&rdquo;</> : null}. Each becomes a line of this project&apos;s list.</>
                : <>Choose which column holds the product&apos;s name, and the rest follows.</>}
              {read.areasFromSections && <> Areas are read from the section lines, such as &ldquo;{lines.find((l) => l.area)?.area}&rdquo;.</>}
              {withPicture > 0 && <> <span className="num">{withPicture}</span> come with their picture.</>}
              {lines.length > MAX_LINES && <> The first <span className="num">{MAX_LINES}</span> come in now.</>}
            </p>
            {book.sheets.length > 1 && (
              <div className="mt-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Sheets in this file">
                {book.sheets.map((s, i) => (
                  <button key={s.name + i} type="button" role="tab" aria-selected={i === at} disabled={busy} onClick={() => setAt(i)} data-import-sheet={s.name}
                    className={`h-8 px-3 rounded-full text-[13px] border ${i === at ? "bg-ink text-white border-transparent" : "border-hairline text-ink-secondary hover:text-ink hover:bg-hover"}`}>{s.name}</button>
                ))}
              </div>
            )}
            <p className="mt-4 text-[12px] text-ink-muted">This is what each column of your sheet becomes. Change any that is wrong; a column you leave out stays in your file.</p>
            <div className="mt-2 overflow-auto rounded-[12px] border border-hairline max-h-[calc(46vh/var(--ui,1))]">
              <table className="text-[13px] border-collapse" data-import-columns>
                <thead className="bg-subtle sticky top-0 z-10">
                  <tr>
                    {mapping.columns.map((c) => (
                      <th key={c.index} className="px-3 pt-2.5 pb-2 text-left font-normal align-top min-w-[136px] border-r border-hairline last:border-r-0" data-import-column={c.index}>
                        <select className="input h-8 text-[13px] w-full" value={c.field ?? ""} disabled={busy} aria-label={`What "${c.heading}" becomes`} data-import-field
                          onChange={(e) => setField(c.index, (e.target.value || null) as Field | null)}>
                          <option value="">Leave out</option>
                          {options.map((f) => <option key={f} value={f}>{FIELD_LABEL[f]}</option>)}
                        </select>
                        <span className="mt-1.5 flex items-center gap-1.5 text-[12px] text-ink-muted">
                          <span className="truncate max-w-[180px]" title={c.heading}>{c.heading}</span>
                          {c.guessed && <span className="pill pill-yellow" data-import-guessed title="The sheet's heading didn't say, so this was read from what the column holds.">Check</span>}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r, i) => (
                    <tr key={i} className="border-t border-hairline">
                      {mapping.columns.map((c) => (
                        <td key={c.index} className={`px-3 py-1.5 align-top border-r border-hairline last:border-r-0 ${c.field ? "" : "text-ink-muted"}`}>
                          <span className="block max-w-[240px] truncate" title={r[c.index]?.text}>{r[c.index]?.text}</span>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {read.skipped > 0 && <p className="mt-2 text-[12px] text-ink-muted num" data-import-skipped>{plural(read.skipped, "line is", "lines are")} left out: totals, headings, and lines with no name.</p>}
            {progress && (
              <div className="mt-4" data-import-progress>
                <p className="text-[13px] num">Bringing in {progress.done} of {progress.of}…</p>
                <div className="mt-1.5 h-1 rounded-full bg-subtle overflow-hidden"><div className="h-full rounded-full bg-ink transition-[width] duration-200" style={{ width: `${(progress.done / progress.of) * 100}%` }} /></div>
              </div>
            )}
            <div className="mt-5 flex items-center justify-end gap-2">
              {busy
                ? <button type="button" className="btn-quiet" onClick={() => { stop.current = true; }} data-import-stop>Stop</button>
                : <button type="button" className="btn-quiet" onClick={close}>Cancel</button>}
              <button type="button" className="btn-primary" disabled={busy || !hasName || !taking.length} onClick={() => void bringIn()} data-import-go>
                {busy ? "Bringing them in…" : `Bring in ${plural(taking.length)}`}
              </button>
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}
