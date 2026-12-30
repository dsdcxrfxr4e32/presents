"use client";

import Link from "next/link";
import { IconClose } from "@/components/icons";
import { useActionState, useMemo, useRef, useState } from "react";
import type { CaptureDraft, SaveState } from "@/lib/capture/types";
import { FIELD_LABEL, type CheckField } from "@/lib/capture/fields";
import { FORMULAS, FORMULA_LABEL, clientPrice, formatMoney, parseMoney, type Formula } from "@/lib/money";
import { downscale } from "@/lib/images-client";
import { CropDialog } from "./crop-dialog";

export type Option = { id: string; name: string };
export type ProjectOption = { id: string; code: string; name: string; areas: Option[] };
export type CardFormValues = CaptureDraft & {
  tradePrice: string;
  formula: Formula;
  formulaValue: string;
  customClientPrice: string;
  designerComments: string;
};

type Photo = { key: string; kind: "url" | "keep" | "upload"; src: string; file?: File; /** What a crop was cut from, so cropping again starts from the whole picture. */ whole?: string };

const MAX_PHOTOS = 8;
const MAX_UPLOAD_BYTES = 3_400_000;
const VALUE_LABEL: Record<Formula, string> = {
  trade_plus_pct: "Markup %", trade_plus_fixed: "Amount added", public_minus_pct: "Discount %", custom: "",
};

let photoSeq = 0;
const photo = (kind: Photo["kind"], src: string, file?: File): Photo => ({ key: `p${++photoSeq}`, kind, src, file });
const hostOf = (u: string | null) => { try { return u ? new URL(u).hostname.replace(/^www\./, "") : null; } catch { return null; } };
const safeMoney = (v: string) => { try { return parseMoney(v); } catch { return null; } };

/**
 * The product card form, used to review a captured card before it is saved and to edit a saved
 * card. Fields the card filler wasn't sure about carry a Check mark until they are edited or
 * confirmed (spec 3.3.6). Photos are copied to the studio's storage when the card is saved.
 */
export function CardForm(props: {
  mode: "create" | "edit";
  action: (prev: SaveState, form: FormData) => Promise<SaveState>;
  initial: CardFormValues;
  cardId?: string;
  /** The project this product was opened from; on save, that project's lines of it follow the card. */
  from?: string;
  at?: string;
  existingPhotos?: string[];
  groups: Option[];
  suppliers: Option[];
  projects?: ProjectOption[];
  defaultProjectId?: string | null;
  canPickAreas?: boolean;
  aiSource?: "page" | "screenshot" | null;
  cancelHref: string;
  onStartOver?: () => void;
}) {
  const { initial } = props;
  const [state, formAction, pending] = useActionState(props.action, undefined);
  const [checks, setChecks] = useState<Partial<Record<CheckField, boolean>>>(initial.needsCheck);
  const [photos, setPhotos] = useState<Photo[]>(() =>
    props.existingPhotos?.length ? props.existingPhotos.map((u) => photo("keep", u)) : initial.selectedImages.map((u) => photo("url", u)));
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [cropping, setCropping] = useState<Photo | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const photoBox = useRef<HTMLDivElement>(null);
  const [boxReady, setBoxReady] = useState(false);

  const initialSupplier = initial.supplier?.id ?? (initial.supplier ? "new" : "");
  const [supplierChoice, setSupplierChoice] = useState(initialSupplier);
  const [formula, setFormula] = useState<Formula>(initial.formula);
  const [prices, setPrices] = useState({
    publicPrice: initial.publicPrice, tradePrice: initial.tradePrice, formulaValue: initial.formulaValue,
    customClientPrice: initial.customClientPrice, currency: initial.currency,
  });
  const [projectId, setProjectId] = useState(props.defaultProjectId ?? "");
  const project = props.projects?.find((p) => p.id === projectId) ?? null;

  const openChecks = (Object.keys(checks) as CheckField[]).filter((f) => checks[f]);
  const clear = (f: CheckField) => setChecks((c) => (c[f] ? { ...c, [f]: false } : c));
  const extras = initial.imageCandidates.filter((u) => !photos.some((p) => p.src === u || p.whole === u));
  const computed = useMemo(() => clientPrice(formula, prices.formulaValue.replace(",", ".") || null,
    safeMoney(prices.tradePrice), safeMoney(prices.publicPrice), safeMoney(prices.customClientPrice)), [formula, prices]);
  const currency = /^[A-Za-z]{3}$/.test(prices.currency) ? prices.currency.toUpperCase() : initial.currency;

  function addPhoto(p: Photo) {
    setPhotos((list) => (list.length >= MAX_PHOTOS ? list : [...list, p]));
  }
  function makeCover(key: string) {
    setPhotos((list) => { const p = list.find((x) => x.key === key); return p ? [p, ...list.filter((x) => x.key !== key)] : list; });
  }
  function removePhoto(key: string) {
    setPhotos((list) => list.filter((x) => x.key !== key));
  }
  /** The crop takes the photo's place; the photo it was cut from goes with it until the card is saved. */
  function onCropped(p: Photo, blob: Blob) {
    const file = new File([blob], "crop.jpg", { type: "image/jpeg" });
    setPhotoError(null);
    setPhotos((list) => list.map((x) => (x.key === p.key ? { ...x, kind: "upload", src: URL.createObjectURL(blob), file, whole: p.whole ?? p.src } : x)));
    setCropping(null);
  }
  async function onFiles(files: FileList | File[] | null) {
    if (!files?.length) return;
    setPhotoError(null);
    setPreparing(true);
    try {
      for (const f of Array.from(files).slice(0, MAX_PHOTOS)) {
        if (!f.type.startsWith("image/")) continue;
        const blob = await downscale(f, 1800, 1800, 0.84);
        const file = new File([blob], `${f.name.replace(/\.[^.]+$/, "") || "photo"}.jpg`, { type: "image/jpeg" });
        addPhoto(photo("upload", URL.createObjectURL(blob), file));
      }
    } catch {
      setPhotoError("One of those photos couldn't be read. Try a JPEG or PNG.");
    } finally {
      setPreparing(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  function submit(fd: FormData) {
    fd.delete("photo");
    const order: string[] = [];
    let u = 0;
    let bytes = 0;
    for (const p of photos) {
      if (p.kind === "upload" && p.file) {
        bytes += p.file.size;
        fd.append("photo", p.file);
        order.push(`upload:${u++}`);
      } else order.push(`${p.kind}:${p.src}`);
    }
    if (bytes > MAX_UPLOAD_BYTES) {
      setPhotoError("These photos are too large to send together. Remove one or two now and add them after saving.");
      return;
    }
    fd.set("imageOrder", JSON.stringify(order));
    fd.set("needsCheck", JSON.stringify(Object.fromEntries(openChecks.map((f) => [f, true]))));
    formAction(fd);
  }

  const checkProps = (f: CheckField) => ({ check: !!checks[f], onConfirm: () => clear(f) });
  const source = hostOf(initial.sourceUrl);

  return (
    <>
    {cropping && <CropDialog key={cropping.key} src={cropping.whole ?? cropping.src} onClose={() => setCropping(null)} onDone={(b) => onCropped(cropping, b)} />}
    <form action={submit} className="w-full max-w-[560px] space-y-4" data-card-form>
      <input type="hidden" name="cardId" value={props.cardId ?? ""} />
      <input type="hidden" name="from" value={props.from ?? ""} />
      <input type="hidden" name="at" value={props.at ?? ""} />
      <input type="hidden" name="aiExtracted" value={initial.aiExtracted ? "1" : "0"} />
      <input type="hidden" name="aiModel" value={initial.aiModel} />
      <input type="hidden" name="aiSource" value={props.aiSource ?? ""} />

      {/* Photos */}
      <section className="space-y-3">
        <div className="rounded-[18px] bg-surface border border-hairline shadow-card p-2">
          {/* A click in the box makes it ready for a paste (founder, 24 Dec 2026): a screenshot just taken goes in with ⌘V. A picture can be dropped on it too. */}
          <div ref={photoBox} tabIndex={0} data-photo-box data-ready={boxReady || undefined} aria-label={photos[0] ? "Photos. Paste or drop a picture to add one." : "No photo yet. Click here, then paste a screenshot."}
            className={`relative aspect-[2/1] rounded-[12px] bg-matte overflow-hidden outline-none ${photos[0] ? "" : "cursor-pointer"} ${boxReady ? "ring-2 ring-[var(--ink-secondary)]" : ""}`}
            onFocus={() => setBoxReady(true)} onBlur={() => setBoxReady(false)}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
              if (!files.length) return;
              e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopImmediatePropagation();
              void onFiles(files);
            }}
            onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
            onDrop={(e) => {
              const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith("image/"));
              if (!files.length) return;
              e.preventDefault(); e.stopPropagation();
              void onFiles(files);
            }}>
            {photos[0] ? (
              <PhotoImg src={photos[0].src} broken={broken.has(photos[0].src)} onBroken={() => setBroken((b) => new Set(b).add(photos[0].src))} className="object-contain p-4" />
            ) : (
              <span className="absolute inset-0 grid place-content-center gap-1.5 text-center px-6">
                <span className="font-display italic text-[17px] text-ink-muted">{preparing ? "Adding it…" : boxReady ? "Paste your screenshot now" : "No photo yet"}</span>
                <span className="text-xs text-ink-muted" data-photo-hint>{boxReady ? "Press ⌘V, or Ctrl+V on Windows. You can also drop a picture here." : "Click here, then paste a screenshot."}</span>
              </span>
            )}
            {photos[0] && <span className="absolute left-3 top-3 pill pill-neutral">Cover</span>}
          </div>
          {photos.length > 1 && (
            <ul className="mt-2 grid grid-cols-4 gap-2">
              {photos.slice(1).map((p) => (
                <li key={p.key} className="group relative aspect-square rounded-[12px] bg-matte overflow-hidden">
                  <PhotoImg src={p.src} broken={broken.has(p.src)} onBroken={() => setBroken((b) => new Set(b).add(p.src))} className="object-contain p-2" />
                  <div className="absolute inset-x-1 bottom-1 flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    <button type="button" onClick={() => makeCover(p.key)} className="flex-1 rounded-md bg-surface/95 text-[11px] py-1 border border-hairline">Cover</button>
                    <button type="button" onClick={() => setCropping(p)} className="flex-1 rounded-md bg-surface/95 text-[11px] py-1 border border-hairline">Crop</button>
                    <button type="button" onClick={() => removePhoto(p.key)} aria-label="Remove photo" className="rounded-md bg-surface/95 text-[11px] px-2 py-1 border border-hairline"><IconClose /></button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" className="btn-quiet" onClick={() => fileInput.current?.click()} disabled={preparing || photos.length >= MAX_PHOTOS}>
              {preparing ? "Preparing…" : "Upload photos"}
            </button>
            {photos[0] && (
              <button type="button" className="btn-quiet" onClick={() => setCropping(photos[0])} data-crop-cover>Crop</button>
            )}
            {photos[0] && (
              <button type="button" className="btn-quiet" onClick={() => removePhoto(photos[0].key)}>Remove cover</button>
            )}
            <span className="text-xs text-ink-muted num">{photos.length} of {MAX_PHOTOS}</span>
            <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => onFiles(e.target.files)} />
          </div>
        </div>
        {photoError && <p className="notice">{photoError}</p>}
        {extras.length > 0 && photos.length < MAX_PHOTOS && (
          <div>
            <p className="field-label">More photos from the page. Click one to add it.</p>
            <ul className="grid grid-cols-5 gap-2">
              {extras.slice(0, 20).map((u) => (
                <li key={u}>
                  <button type="button" onClick={() => addPhoto(photo("url", u))} className="relative block w-full aspect-square rounded-[10px] bg-matte overflow-hidden border border-hairline hover:border-strong" aria-label="Add this photo">
                    <PhotoImg src={u} broken={broken.has(u)} onBroken={() => setBroken((b) => new Set(b).add(u))} className="object-contain p-1.5" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Details */}
      <div className="space-y-4 min-w-0">
        {(source || openChecks.length > 0) && (
          <div className="rounded-[12px] border border-hairline bg-subtle px-3 py-2.5 text-[13px] space-y-2">
            {source && (
              <p className="text-ink-secondary">
                {props.aiSource === "screenshot" ? "Read from your screenshot" : props.mode === "create" && !props.aiSource ? "The link goes to" : "Read from"}{" "}
                {initial.sourceUrl && <a href={initial.sourceUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">{source}</a>}.
              </p>
            )}
            {openChecks.length > 0 && (
              <div className="flex flex-wrap items-center gap-3">
                <p className="flex-1 min-w-[220px]">
                  <span className="pill pill-yellow mr-2">Check</span>
                  {openChecks.length === 1
                    ? `Please check the ${FIELD_LABEL[openChecks[0]].toLowerCase()}.`
                    : `Please check: ${openChecks.map((f) => FIELD_LABEL[f].toLowerCase()).join(", ")}.`}
                </p>
                <button type="button" className="btn-quiet" onClick={() => setChecks({})}>{openChecks.length === 1 ? "It looks right" : "They all look right"}</button>
              </div>
            )}
          </div>
        )}

        <div className="rounded-[18px] bg-surface border border-hairline shadow-card divide-y divide-[var(--border-hairline)]">
        <Section title="Product">
          <Field label="Name" {...checkProps("title")}>
            <input name="title" required maxLength={200} defaultValue={initial.title} className="input font-display !text-[17px]" onChange={() => clear("title")} />
          </Field>
          <div className="space-y-2">
            <Field label="Brand" {...checkProps("brand")}>
              <input name="brand" maxLength={120} defaultValue={initial.brand} className="input" onChange={() => clear("brand")} />
            </Field>
            <Field label="Product code" {...checkProps("skuCode")}>
              <input name="skuCode" maxLength={80} defaultValue={initial.skuCode} className="input font-mono text-[13px]" onChange={() => clear("skuCode")} />
            </Field>
          </div>
          {/* The product's page at the shop, typed or pasted by hand (founder, 24 Dec 2026). Only the studio sees it. */}
          <Field label="Web address">
            <input name="sourceUrl" inputMode="url" maxLength={2000} defaultValue={initial.sourceUrl ?? ""} placeholder="The product's page at the shop" className="input" data-source-url />
          </Field>
          <div className="space-y-2">
            <Field label="Group" {...checkProps("selectionGroup")}>
              <select name="selectionGroupId" required defaultValue={initial.selectionGroupId} className="input" onChange={() => clear("selectionGroup")}>
                {!initial.selectionGroupId && <option value="" disabled>Choose a group</option>}
                {props.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </Field>
            <Field label="Style words">
              <input name="styleTags" maxLength={400} placeholder="modern, oak, low" defaultValue={initial.styleTags} className="input" />
            </Field>
          </div>
          <Field label="Description" {...checkProps("description")}>
            <textarea name="description" rows={3} maxLength={4000} defaultValue={initial.description} className="input" onChange={() => clear("description")} />
          </Field>
        </Section>

        <Section title="Supplier" note="Clients never see this.">
          <Field label="Supplier">
            <select name="supplierId" value={supplierChoice} onChange={(e) => setSupplierChoice(e.target.value)} className="input">
              <option value="">No supplier yet</option>
              {props.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              <option value="new">New supplier…</option>
            </select>
          </Field>
          {supplierChoice === "new" && (
            <div className="space-y-2">
              <Field label="Supplier name">
                <input name="newSupplierName" required maxLength={120} defaultValue={initial.supplier?.id ? "" : initial.supplier?.name ?? ""} className="input" />
              </Field>
              <Field label="Website">
                <input name="newSupplierWebsite" type="url" maxLength={300} defaultValue={initial.supplier?.id ? "" : initial.supplier?.website ?? ""} className="input" placeholder="https://" />
              </Field>
            </div>
          )}
        </Section>

        <Section title="Specification">
          <Field label="Dimensions" {...checkProps("dimensionsText")}>
            <input name="dimensionsText" maxLength={300} placeholder="W 82 x D 78 x H 74 cm" defaultValue={initial.dimensionsText} className="input num" onChange={() => clear("dimensionsText")} />
          </Field>
          <Field label="Materials" {...checkProps("materialsText")}>
            <input name="materialsText" maxLength={500} defaultValue={initial.materialsText} className="input" onChange={() => clear("materialsText")} />
          </Field>
          <Field label="Finish or colour" {...checkProps("finishSpecText")}>
            <input name="finishSpecText" maxLength={300} defaultValue={initial.finishSpecText} className="input" onChange={() => clear("finishSpecText")} />
          </Field>
        </Section>

        <Section title="Pricing" note="Clients see only the client price.">
          <div className="space-y-2">
            <Field label="Retail price" {...checkProps("publicPrice")}>
              <input name="publicPrice" inputMode="decimal" defaultValue={initial.publicPrice} className="input num"
                onChange={(e) => { clear("publicPrice"); setPrices((p) => ({ ...p, publicPrice: e.target.value })); }} />
            </Field>
            <Field label="Supplier price">
              <input name="tradePrice" inputMode="decimal" defaultValue={initial.tradePrice} className="input num"
                onChange={(e) => setPrices((p) => ({ ...p, tradePrice: e.target.value }))} />
            </Field>
            <Field label="Currency" {...checkProps("currency")}>
              <input name="currency" required maxLength={3} defaultValue={initial.currency} className="input num uppercase"
                onChange={(e) => { clear("currency"); setPrices((p) => ({ ...p, currency: e.target.value })); }} />
            </Field>
          </div>
          <div className="space-y-2">
            <Field label="Client price">
              <select name="formula" value={formula} onChange={(e) => setFormula(e.target.value as Formula)} className="input">
                {FORMULAS.map((f) => <option key={f} value={f}>{FORMULA_LABEL[f]}</option>)}
              </select>
            </Field>
            {formula === "custom" ? (
              <Field label="Client price">
                <input name="customClientPrice" inputMode="decimal" defaultValue={initial.customClientPrice} className="input num"
                  onChange={(e) => setPrices((p) => ({ ...p, customClientPrice: e.target.value }))} />
              </Field>
            ) : (
              <Field label={VALUE_LABEL[formula]}>
                <input name="formulaValue" inputMode="decimal" defaultValue={initial.formulaValue} className="input num"
                  onChange={(e) => setPrices((p) => ({ ...p, formulaValue: e.target.value }))} />
              </Field>
            )}
          </div>
          <p className="text-sm">
            <span className="text-ink-muted">The client will see </span>
            {computed ? <span className="num font-medium">{formatMoney(computed, currency)}</span> : <span className="text-ink-muted">no price yet. {formula === "public_minus_pct" ? "Add the retail price and a discount." : formula === "custom" ? "Type the client price." : "Add the supplier price and how much to add."}</span>}
          </p>
        </Section>

        <Section title="Notes for your team" note="Clients never see this.">
          <textarea name="designerComments" rows={3} maxLength={4000} defaultValue={initial.designerComments} className="input" placeholder="Lead times, sample requests, anything the team should know" />
        </Section>

        {props.mode === "create" && props.projects && props.projects.length > 0 && (
          <Section title="Add to a project" note="Optional. You can also add it from the product page later.">
            <div className="space-y-2">
              <Field label="Project">
                <select name="projectId" value={projectId} onChange={(e) => setProjectId(e.target.value)} className="input">
                  <option value="">Don&apos;t add to a project yet</option>
                  {props.projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
                </select>
              </Field>
              {project && (
                <Field label="Quantity">
                  <input name="quantity" inputMode="decimal" defaultValue="1" className="input num" />
                </Field>
              )}
            </div>
            {project && props.canPickAreas && (
              project.areas.length > 0 ? (
                <fieldset>
                  <legend className="field-label">Areas</legend>
                  <div className="flex flex-wrap gap-2">
                    {project.areas.map((a) => (
                      <label key={a.id} className="inline-flex items-center gap-2 rounded-full border border-strong bg-surface px-3 py-1.5 text-sm cursor-pointer has-[:checked]:bg-ink has-[:checked]:text-ink-inverse has-[:checked]:border-ink">
                        <input type="checkbox" name="zoneId" value={a.id} className="sr-only" />
                        {a.name}
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : (
                <p className="text-sm text-ink-muted">This project has no areas yet. The product will sit in the project until you place it.</p>
              )
            )}
          </Section>
        )}

        </div>

        <div className="sticky bottom-0 z-10 -mx-1 px-1 py-3 bg-canvas border-t border-hairline">
          {state?.error && <p className="notice mb-3" role="alert">{state.error}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className="btn-primary" disabled={pending || preparing}>
              {pending ? "Saving…" : props.mode === "edit" ? "Save changes" : project ? "Save and add to project" : "Save to library"}
            </button>
            {props.onStartOver ? (
              <button type="button" className="btn-quiet" onClick={props.onStartOver} disabled={pending}>Start over</button>
            ) : (
              <Link replace href={props.cancelHref} className="btn-quiet">Cancel</Link>
            )}
            {pending && photos.some((p) => p.kind !== "keep") && <span className="text-xs text-ink-muted">Copying the photos into your studio&apos;s storage…</span>}
          </div>
        </div>
      </div>
    </form>
    </>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="p-4 space-y-2">
      <div className="flex items-baseline justify-between gap-3 pb-0.5">
        <h2 className="section-title !text-[18px]">{title}</h2>
        {note && <p className="text-[12px] text-ink-muted">{note}</p>}
      </div>
      {children}
    </section>
  );
}

/** One line of the form (founder, 24 Dec 2026: narrow and tall, never wide open fields): its name on the left, the field on the right. */
function Field({ label, check, onConfirm, children }: { label: string; check?: boolean; onConfirm?: () => void; children: React.ReactNode }) {
  return (
    <div className={`grid grid-cols-[112px_minmax(0,1fr)] gap-x-3 items-start [&_.input:not(textarea)]:h-9 ${check ? "rounded-[10px] -mx-2 px-2 py-1.5 bg-[var(--pill-yellow-bg)]/40" : ""}`}>
      <span className="text-[13px] text-ink-secondary pt-2">{label}</span>
      <div className="min-w-0">
        {children}
        {check && (
          <div className="mt-1.5 flex items-center gap-2">
            <span className="pill pill-yellow !h-5 !text-[11px]">Check</span>
            {onConfirm && <button type="button" onClick={onConfirm} className="text-[11px] text-ink-secondary underline underline-offset-2 hover:text-ink">Looks right</button>}
          </div>
        )}
      </div>
    </div>
  );
}

function PhotoImg({ src, broken, onBroken, className }: { src: string; broken: boolean; onBroken: () => void; className: string }) {
  if (broken) return <span className="absolute inset-0 grid place-items-center text-[11px] text-ink-muted text-center px-2">Can&apos;t preview this photo</span>;
  // Shop photos are previewed straight from the shop and copied to storage on save.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" referrerPolicy="no-referrer" loading="lazy" onError={onBroken} className={`absolute inset-0 h-full w-full mix-blend-multiply ${className}`} />;
}
