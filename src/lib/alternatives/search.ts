import "server-only";
import { readFile } from "node:fs/promises";
import { gateway, generateText, isStepCount, Output, type ToolSet } from "ai";
import { and, desc, eq, inArray, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { mockAiOn, patiently, rateLimitWaitMs, withModel } from "../ai-models";
import { extractFromPage } from "../capture/extract";
import { fetchPage } from "../capture/fetch";
import { CHECK_FIELDS, type CheckField } from "../capture/fields";
import { parsePage, type ParsedPage } from "../capture/parse";
import { LIVE_LINK } from "../project-archive";
import { MAX_CANDIDATES, type CandidateDraft, type Criteria, type PriceBand, type TierKey, type TrayJson } from "./types";

/**
 * Spec 4.4 / 7.4 Find Alternatives, run in the background after the designer asks for it.
 * Tier 1 first: the studio's own library, then its suppliers' websites. Tier 2: the open web. At most three
 * proposals in all (OD-20); a tier-1 proposal always takes a place before an open-web one. The two web searches
 * run side by side in one AI request, and the open-web results only fill the places tier 1 leaves. A search costs
 * at most two AI requests (the library pick and the web search), because the free AI plan allows only a few a
 * minute: the proposed pages are read without the AI here, and the AI reads the one the designer accepts.
 * Nothing becomes a product card here: the proposals wait in the review tray until the designer accepts one.
 */

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];
type Card = typeof schema.productCards.$inferSelect;
type Link = typeof schema.projectLinks.$inferSelect;

const num = (v: string | null | undefined) => (v == null || v === "" ? null : Number(v));
const round2 = (v: number) => Math.round(v * 100) / 100;
const clean = (v: string | null | undefined, max: number) => {
  const t = (v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  return t || null;
};

export function hostOf(u: string | null | undefined): string | null {
  try { return u ? new URL(u).hostname.replace(/^www\./, "").toLowerCase() : null; } catch { return null; }
}

/** One key per page, whatever the address's query string or trailing slash. */
export function pageKey(u: string | null | undefined): string | null {
  try {
    if (!u) return null;
    const x = new URL(u);
    return `${x.hostname.replace(/^www\./, "").toLowerCase()}${decodeURIComponent(x.pathname).replace(/\/+$/, "").toLowerCase()}`;
  } catch { return null; }
}

const words = (v: string | null | undefined) =>
  new Set((v ?? "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9α-ω]+/).filter((w) => w.length >= 3));

/** The same model under a slightly different name, as shops tend to write it. */
export function sameProduct(a: { title: string; brand: string | null }, b: { title: string; brand: string | null }) {
  const x = words(a.title), y = words(b.title);
  if (!x.size || !y.size) return false;
  const shared = [...x].filter((w) => y.has(w)).length;
  const brandsAgree = !a.brand || !b.brand || words(a.brand).size === 0 || [...words(a.brand)].some((w) => words(b.brand).has(w) || y.has(w));
  return brandsAgree && shared / Math.min(x.size, y.size) >= 0.75 && shared / Math.max(x.size, y.size) >= 0.5;
}

/* ---------- criteria (spec 4.4 step 2) ---------- */

/** Read from the product as it stands in this project: its group, materials, style words, size, finish and price band. */
export function criteriaFor(link: Link, card: Card, groupName: string): Criteria {
  const band = (basis: PriceBand["basis"], amount: number | null): PriceBand | null =>
    amount != null && Number.isFinite(amount) && amount > 0
      ? { basis, amount, currency: link.currency, min: round2(amount * 0.75), max: round2(amount * 1.25) }
      : null;
  return {
    title: link.snapshotTitle,
    brand: link.snapshotBrand,
    groupId: card.selectionGroupId,
    groupName,
    description: clean(link.snapshotDescription, 600),
    materials: clean(link.snapshotMaterialsText, 300),
    styleTags: card.styleTags.slice(0, 12),
    dimensions: clean(link.snapshotDimensionsText, 200),
    finish: clean(link.snapshotFinishSpecText, 200),
    price: band("public", num(link.snapshotPublicPrice)) ?? band("trade", num(link.snapshotTradePrice)),
    sourceUrl: card.sourceUrl,
  };
}

const fmt = (v: number, currency: string) => `${v.toLocaleString("en-GB", { maximumFractionDigits: 2 })} ${currency}`;

function originalBlock(c: Criteria) {
  const price = c.price
    ? `${fmt(c.price.amount, c.price.currency)} ${c.price.basis === "public" ? "retail" : "trade"} (aim for ${fmt(c.price.min, c.price.currency)} to ${fmt(c.price.max, c.price.currency)})`
    : "not known";
  return [
    `Name: ${c.title}`,
    `Brand: ${c.brand ?? "not known"}`,
    `Kind of product: ${c.groupName}`,
    `Materials: ${c.materials ?? "not known"}`,
    `Style: ${c.styleTags.join(", ") || "not known"}`,
    `Size: ${c.dimensions ?? "not known"}`,
    `Finish: ${c.finish ?? "not known"}`,
    `Price: ${price}`,
    c.description ? `Description: ${c.description}` : null,
  ].filter(Boolean).join("\n");
}

/* ---------- tier 1: the studio's own library ---------- */

export type PoolCard = Pick<Card,
  "id" | "title" | "brand" | "skuCode" | "description" | "materialsText" | "styleTags" | "dimensionsText" | "finishSpecText" |
  "publicPrice" | "tradePrice" | "currency" | "primaryImageBlobUrl" | "galleryImageBlobUrls" | "supplierId" | "sourceUrl" | "aiNeedsCheckFields">;

function bandPrice(band: PriceBand | null, r: PoolCard) {
  if (!band || r.currency !== band.currency) return null;
  return band.basis === "public" ? num(r.publicPrice) : num(r.tradePrice);
}

/** Active library products of the same group, most alike first; ones clearly outside the price band are left out. */
async function libraryPool(tx: Tx, c: Criteria, excludeIds: string[], avoid: { title: string; brand: string | null }[]): Promise<PoolCard[]> {
  const P = schema.productCards;
  const text = [c.title, c.materials].filter(Boolean).join(" ");
  const tags = c.styleTags.map((t) => t.toLowerCase());
  const tagArr = tags.length ? sql`ARRAY[${sql.join(tags.map((t) => sql`${t}`), sql`, `)}]::text[]` : sql`ARRAY[]::text[]`;
  const likeness = sql`similarity(coalesce(${P.title}, '') || ' ' || coalesce(${P.materialsText}, ''), ${text})
    + 0.25 * cardinality(array(select unnest(${P.styleTags}) intersect select unnest(${tagArr})))`;
  const rows = await tx.select({
    id: P.id, title: P.title, brand: P.brand, skuCode: P.skuCode, description: P.description, materialsText: P.materialsText,
    styleTags: P.styleTags, dimensionsText: P.dimensionsText, finishSpecText: P.finishSpecText, publicPrice: P.publicPrice,
    tradePrice: P.tradePrice, currency: P.currency, primaryImageBlobUrl: P.primaryImageBlobUrl, galleryImageBlobUrls: P.galleryImageBlobUrls,
    supplierId: P.supplierId, sourceUrl: P.sourceUrl, aiNeedsCheckFields: P.aiNeedsCheckFields,
  }).from(P).where(and(
    eq(P.status, "active"), eq(P.selectionGroupId, c.groupId),
    excludeIds.length ? notInArray(P.id, excludeIds) : undefined,
  )).orderBy(desc(likeness), desc(P.createdAt)).limit(40);
  return rows.filter((r) => {
    const v = bandPrice(c.price, r);
    return v == null || (v >= c.price!.min && v <= c.price!.max);
  }).filter((r) => !sameProduct(r, c) && !avoid.some((x) => sameProduct(r, x))).slice(0, 12);
}

const LIBRARY_SYSTEM = `You help an interior design studio replace one product in a project with another product from the studio's own library. You get the original product and a numbered list of library products of the same kind.
Pick only products that could genuinely take the original's place in the same spot: the same kind of piece (a lounge chair for a lounge chair, a pendant for a pendant), similar in size and character, and close in price when prices are known. Picking none is fine. Never pick the original product itself.
For each pick, write one plain sentence for the designer naming the concrete similarities (kind, material, shape, size, price). No marketing words.`;

const LibraryPicks = z.object({
  picks: z.array(z.object({
    number: z.number().int().describe("The library product's number from the list"),
    rationale: z.string().describe("One plain sentence: why it could take the original's place"),
  })),
});

function libraryLine(r: PoolCard, i: number) {
  const price = num(r.publicPrice) != null ? `${fmt(num(r.publicPrice)!, r.currency)} retail` : num(r.tradePrice) != null ? `${fmt(num(r.tradePrice)!, r.currency)} trade` : "price not set";
  return `[${i + 1}] ${r.title}${r.brand ? ` by ${r.brand}` : ""}; materials: ${r.materialsText ?? "not set"}; style: ${r.styleTags.join(", ") || "not set"}; size: ${r.dimensionsText ?? "not set"}; finish: ${r.finishSpecText ?? "not set"}; ${price}`;
}

/** Local tests only: the stand-in keeps the database's order and explains the pick from what the two share. */
function mockLibraryRationale(c: Criteria, r: PoolCard) {
  const shared = r.styleTags.filter((t) => c.styleTags.includes(t));
  const v = bandPrice(c.price, r);
  return `The same kind of piece${shared.length ? `, also ${shared.slice(0, 3).join(", ")}` : ""}${v != null ? ", within the price band" : ""}.`;
}

async function pickFromLibrary(c: Criteria, pool: PoolCard[], max: number) {
  if (!pool.length || max <= 0) return [];
  if (mockAiOn()) {
    mockRateLimit(await mockData());
    return pool.slice(0, max).map((card) => ({ card, rationale: mockLibraryRationale(c, card) }));
  }
  const res = await withModel((model) => generateText({
    model,
    system: LIBRARY_SYSTEM,
    prompt: `ORIGINAL\n${originalBlock(c)}\n\nLIBRARY PRODUCTS\n${pool.map(libraryLine).join("\n")}\n\nPick at most ${max}, best first.`,
    output: Output.object({ schema: LibraryPicks }),
    abortSignal: AbortSignal.timeout(60_000),
  }));
  const out: { card: PoolCard; rationale: string }[] = [];
  for (const p of res.output.picks) {
    const card = pool[p.number - 1];
    if (!card || out.some((o) => o.card.id === card.id)) continue;
    out.push({ card, rationale: clean(p.rationale, 300) ?? "" });
    if (out.length >= max) break;
  }
  return out;
}

export function libraryDraft(r: PoolCard, rationale: string): CandidateDraft {
  const checks: Partial<Record<CheckField, boolean>> = {};
  const COL: Record<string, CheckField> = {
    title: "title", brand: "brand", sku_code: "skuCode", description: "description", dimensions_text: "dimensionsText",
    materials_text: "materialsText", finish_spec_text: "finishSpecText", public_price: "publicPrice", currency: "currency",
  };
  for (const [col, on] of Object.entries(r.aiNeedsCheckFields ?? {})) if (on && COL[col]) checks[COL[col]] = true;
  return {
    origin: "library", libraryCardId: r.id, title: r.title, brand: r.brand, skuCode: r.skuCode, description: r.description,
    dimensionsText: r.dimensionsText, materialsText: r.materialsText, finishSpecText: r.finishSpecText, styleTags: r.styleTags,
    publicPrice: r.publicPrice, currency: r.currency,
    images: [r.primaryImageBlobUrl, ...r.galleryImageBlobUrls].filter((u): u is string => !!u).slice(0, 8),
    sourceUrl: r.sourceUrl, sellerName: null, rationale, needsHumanCheck: checks, aiModel: null,
  };
}

/* ---------- tier 1 (suppliers' websites) and tier 2 (open web): one AI request for both ---------- */

/** Not shops: never worth a search, never a source of a product page. */
const NOT_SHOPS = ["pinterest.com", "instagram.com", "facebook.com", "youtube.com", "tiktok.com", "reddit.com", "x.com", "twitter.com", "linkedin.com"];

const WebPicks = z.object({
  picks: z.array(z.object({
    url: z.string().describe("The product page's address, copied exactly from the search results"),
    title: z.string().describe("The product's name as sold, without the shop's name"),
    brand: z.string().nullable().describe("The maker or designer label, if the results state it"),
    publicPrice: z.number().nullable().describe("Retail price as a plain number, only if the results state it"),
    currency: z.string().nullable().describe("ISO 4217 code of that price"),
    dimensionsText: z.string().nullable().describe("Overall size, if the results state it"),
    materialsText: z.string().nullable().describe("Main materials, if the results state them"),
    rationale: z.string().describe("One plain sentence for the designer: why it could take the original's place"),
  })),
});
export type WebPick = z.infer<typeof WebPicks>["picks"][number];

function webSystem(withSuppliers: boolean) {
  const tools = withSuppliers
    ? `two search tools: supplier_search, which searches only the websites of the studio's own suppliers, and web_search, which searches makers' and design shops' websites. Call each of them exactly once, both in the same turn,`
    : `the web_search tool, which searches makers' and design shops' websites. Call it exactly once,`;
  return `You find alternatives for one product in an interior design project. You have ${tools} giving only "objective" and "search_queries" (two or three short keyword queries). Describe in the objective the kind of product, its materials, character, size and price range, and that only pages of one single product count.
Then choose from the results only pages that sell or present one single product (never category pages, search results, blog posts, inspiration boards or marketplace listings) that could take the original's place in the same spot: the same kind of piece, similar size, materials and character, and a price near the target when the results show one.${withSuppliers ? " List the good pages supplier_search found before those web_search found." : ""}
Never choose the original product itself (the same maker and model) from any shop, and never two pages of the same model. Use only facts the results state; when a fact is not shown, give null. Copy each url exactly as it appears in the results. Write each rationale as one plain sentence naming concrete similarities. Choosing fewer than asked, or none, is fine.`;
}

type SearchOpts = { domains: string[]; max: number; exclude: Set<string> };
/** The pages chosen from both searches, and what each search reported when it failed instead of returning results. */
export type SearchOutcome = { picks: WebPick[]; supplierError: string | null; webError: string | null };

/** Keeps only real, new product pages: ones the search returned, not shown before, and not the original under another name. */
function keepPicks(c: Criteria, picks: WebPick[], opts: SearchOpts, returned: Set<string> | null) {
  const out: WebPick[] = [];
  for (const p of picks) {
    const key = pageKey(p.url);
    const host = hostOf(p.url);
    if (!key || !host || !/^https?:$/.test(new URL(p.url).protocol)) continue;
    if (returned && !returned.has(key)) continue;
    if (opts.exclude.has(key) || NOT_SHOPS.some((d) => host === d || host.endsWith(`.${d}`))) continue;
    if (sameProduct(p, c) || out.some((o) => pageKey(o.url) === key || sameProduct(o, p))) continue;
    out.push({ ...p, title: clean(p.title, 200) ?? "Untitled product", rationale: clean(p.rationale, 300) ?? "" });
  }
  return out.slice(0, 12);
}

/* Local tests only (never on Vercel): the results come from a file the test writes, so each run is predictable. */
async function mockData(): Promise<Record<string, unknown>> {
  const file = process.env.ALTERNATIVES_MOCK_FILE;
  return file ? (JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>) : {};
}

const mockRefusals = new Map<string, number>();
/** The stand-in refuses the first few AI requests the way the gateway does when the request limit is reached. */
function mockRateLimit(data: Record<string, unknown>) {
  const limit = data.limit as { token?: string; times?: number; retryAfter?: number } | undefined;
  if (!limit?.token) return;
  const used = mockRefusals.get(limit.token) ?? 0;
  if (used >= (limit.times ?? 1)) return;
  mockRefusals.set(limit.token, used + 1);
  throw Object.assign(
    new Error(`Rate limit exceeded for the stand-in model: limit of 5 requests per minute reached. Retry after ${limit.retryAfter ?? 1}s.`),
    { name: "GatewayRateLimitError", statusCode: 429, type: "rate_limit_exceeded" },
  );
}

async function mockSearch(c: Criteria, opts: SearchOpts): Promise<SearchOutcome> {
  const data = await mockData();
  mockRateLimit(data);
  const sup = opts.domains.length ? data.suppliers : [];
  const web = data.web;
  if (sup === "fail" || web === "fail") throw new Error("stand-in search failure");
  const list = (v: unknown) => (Array.isArray(v) ? (v as WebPick[]) : []);
  return {
    picks: keepPicks(c, [...list(sup), ...list(web)], opts, null),
    supplierError: sup === "busy" ? "rate_limit_exceeded" : null,
    webError: web === "busy" ? "rate_limit_exceeded" : null,
  };
}

/**
 * Both web searches in one AI request: the free AI plan allows only a few requests a minute, so the model runs
 * the supplier search and the open-web search side by side and chooses from both result lists at once.
 */
export async function searchBoth(c: Criteria, opts: SearchOpts): Promise<SearchOutcome> {
  if (opts.max <= 0) return { picks: [], supplierError: null, webError: null };
  if (mockAiOn()) return mockSearch(c, opts);
  // `fast` set here in the tool's configuration is what makes the search free through January 2027 (AI Gateway docs).
  const search = (sourcePolicy: { includeDomains: string[] } | { excludeDomains: string[] }) =>
    gateway.tools.parallelSearch({ mode: "fast", maxResults: 10, maxCharsTotal: 16_000, sourcePolicy });
  const withSuppliers = opts.domains.length > 0;
  const tools: ToolSet = { web_search: search({ excludeDomains: NOT_SHOPS }) };
  if (withSuppliers) tools.supplier_search = search({ includeDomains: opts.domains.slice(0, 200) });
  const skip = [...opts.exclude].slice(0, 20);
  const prompt = [
    `ORIGINAL\n${originalBlock(c)}`,
    skip.length ? `Do not choose these pages, the designer has seen them:\n${skip.join("\n")}` : null,
    `Choose at most ${opts.max + 3}, best first.`,
  ].filter(Boolean).join("\n\n");
  const res = await withModel((model) => generateText({
    model,
    system: webSystem(withSuppliers),
    prompt,
    tools,
    stopWhen: isStepCount(3),
    output: Output.object({ schema: WebPicks }),
    abortSignal: AbortSignal.timeout(90_000),
  }));
  // Only addresses a search really returned, never one the model wrote itself.
  const returned = new Set<string>();
  const found: Record<string, number> = {};
  const errors: Record<string, string> = {};
  for (const step of res.steps) {
    for (const r of step.toolResults) {
      const out = r.output as { results?: { url: string }[]; error?: unknown };
      if (Array.isArray(out?.results)) {
        for (const x of out.results) { const k = pageKey(x.url); if (k) returned.add(k); }
        found[r.toolName] = (found[r.toolName] ?? 0) + out.results.length;
      } else if (out?.error) {
        errors[r.toolName] = (typeof out.error === "string" ? out.error : JSON.stringify(out.error)).slice(0, 200);
      }
    }
  }
  return {
    picks: keepPicks(c, res.output.picks, opts, returned),
    supplierError: withSuppliers && !found.supplier_search ? errors.supplier_search ?? null : null,
    webError: !found.web_search ? errors.web_search ?? null : null,
  };
}

/** Opens a proposed page the way a pasted link is read (spec 4.2): one plain fetch, nothing kept but what is parsed. */
async function openPage(url: string): Promise<ParsedPage | null> {
  try {
    const { html, finalUrl } = await fetchPage(url);
    const page = parsePage(html, finalUrl);
    return page.jsonLd.length === 0 && page.text.length < 300 ? null : page;
  } catch {
    return null;
  }
}

/**
 * A proposal from the search results alone. The values the results gave (brand, price, size, materials) are marked
 * for a check, because nobody has read them on the shop's own page; a value nobody gave stays blank.
 */
function draftFromPick(p: WebPick, supplierHost: boolean): CandidateDraft {
  const draft: CandidateDraft = {
    origin: supplierHost ? "supplier_site" : "web", libraryCardId: null,
    title: p.title, brand: clean(p.brand, 120), skuCode: null, description: null,
    dimensionsText: clean(p.dimensionsText, 300), materialsText: clean(p.materialsText, 500), finishSpecText: null, styleTags: [],
    publicPrice: p.publicPrice != null && Number.isFinite(p.publicPrice) && p.publicPrice > 0 ? p.publicPrice.toFixed(2) : null,
    currency: /^[A-Za-z]{3}$/.test(p.currency ?? "") ? p.currency!.toUpperCase() : null,
    images: [], sourceUrl: p.url, sellerName: hostOf(p.url), rationale: p.rationale, needsHumanCheck: {}, aiModel: null,
  };
  for (const f of ["brand", "publicPrice", "dimensionsText", "materialsText"] as const) if (draft[f]) draft.needsHumanCheck[f] = true;
  return draft;
}

type LD = Record<string, unknown>;
const pageName = (page: ParsedPage) => clean(ldText(((page.jsonLd[0] ?? {}) as LD).name), 200);
const ldList = (v: unknown): LD[] => (Array.isArray(v) ? v : v && typeof v === "object" ? [v] : []).filter((x): x is LD => !!x && typeof x === "object");
const ldText = (v: unknown): string | null => (typeof v === "string" ? v : typeof v === "number" ? String(v) : null);
const ldName = (v: unknown): string | null => (Array.isArray(v) ? ldName(v[0]) : v && typeof v === "object" ? ldText((v as LD).name) : ldText(v));
const plainText = (v: string) => v.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#0?39;|&rsquo;/g, "'");

/** A price as pages write it: 890, "890.00", "1,234.50" or "1.234,50". */
function priceOf(v: unknown): number | null {
  const s = (typeof v === "number" ? String(v) : typeof v === "string" ? v : "").replace(/[\s\u00a0€$£]/g, "");
  let n: number | null = null;
  if (/^\d+(\.\d+)?$/.test(s)) n = Number(s);
  else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) n = Number(s.replace(/,/g, ""));
  else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) n = Number(s.replace(/\./g, "").replace(",", "."));
  else if (/^\d+,\d{1,2}$/.test(s)) n = Number(s.replace(",", "."));
  return n != null && Number.isFinite(n) && n > 0 ? n : null;
}

/** The selling price in a product's structured data, from its offers or its first variant's. */
function offerOf(node: LD): { price: number | null; currency: string | null } {
  for (const o of [...ldList(node.offers), ...ldList(node.hasVariant).flatMap((v) => ldList(v.offers))]) {
    const spec = ldList(o.priceSpecification)[0];
    const price = priceOf(o.price) ?? priceOf(o.lowPrice) ?? priceOf(spec?.price);
    if (price != null) return { price, currency: ldText(o.priceCurrency) ?? ldText(spec?.priceCurrency) };
  }
  return { price: null, currency: null };
}

/**
 * A proposal from the shop's page, read without the AI so a search costs one AI request: the page's structured
 * product data, its price tags and its photos. What the page states needs no check; the rest stays as the search
 * results gave it. The full reading of the page happens on Accept (readProposal).
 */
function draftFromPageData(p: WebPick, page: ParsedPage, supplierHost: boolean): CandidateDraft {
  const d = draftFromPick(p, supplierHost);
  const node = (page.jsonLd[0] ?? {}) as LD;
  // The search's name for the product reads better (shops often add their own name to it); the page's own name wins
  // when the two have nothing in common, as then the search mixed up its results.
  const name = pageName(page);
  if (name && ![...words(name)].some((w) => words(d.title).has(w))) d.title = name;
  const brand = clean(ldName(node.brand) ?? ldName(node.manufacturer), 120);
  if (brand) { d.brand = brand; delete d.needsHumanCheck.brand; }
  d.skuCode = clean(ldText(node.sku) ?? ldText(node.mpn), 80);
  d.description = clean(plainText(ldText(node.description) ?? ""), 1200);
  const offer = offerOf(node);
  const metaPrice = priceOf(page.meta["product:price:amount"] ?? page.meta["og:price:amount"]);
  const price = offer.price ?? metaPrice;
  const currency = offer.price != null ? offer.currency : page.meta["product:price:currency"] ?? page.meta["og:price:currency"] ?? null;
  if (price != null) {
    d.publicPrice = price.toFixed(2);
    if (currency && /^[A-Za-z]{3}$/.test(currency)) d.currency = currency.toUpperCase();
    delete d.needsHumanCheck.publicPrice;
  }
  d.images = page.images.slice(0, 4).map((i) => i.url);
  d.sellerName = clean(page.meta["og:site_name"], 120) ?? d.sellerName;
  d.sourceUrl = page.url;
  return d;
}

/**
 * Spec 4.2 step 3, on Accept: reads the proposed page with the same extractor as a pasted link, so the new card is
 * as complete as any other. Where the page gives the AI nothing, the search's value stays, marked for a check.
 * Read is false when the page or the AI can't be reached; the card then holds what the search found.
 */
export async function readProposal(d: CandidateDraft, groupSlug: string): Promise<{ draft: CandidateDraft; read: boolean }> {
  if (d.origin === "library" || !d.sourceUrl) return { draft: d, read: true };
  const page = await openPage(d.sourceUrl);
  if (!page) return { draft: d, read: false };
  try {
    const { extraction, model } = await extractFromPage(page, [groupSlug]);
    const e = extraction.extracted;
    const checks: Partial<Record<CheckField, boolean>> = {};
    for (const f of CHECK_FIELDS) if (f !== "selectionGroup" && extraction.needsHumanCheck[f]) checks[f] = true;
    const keep = <T,>(field: CheckField, fromPage: T | null, fromSearch: T | null): T | null => {
      if (fromPage != null) return fromPage;
      if (fromSearch != null) checks[field] = true;
      return fromSearch;
    };
    const price = e.publicPrice != null && Number.isFinite(e.publicPrice) && e.publicPrice > 0 ? e.publicPrice.toFixed(2) : null;
    const picked = [...new Set(e.imageIndexes.filter((i) => Number.isInteger(i) && i >= 0 && i < page.images.length).map((i) => page.images[i].url))];
    return {
      read: true,
      draft: {
        ...d,
        title: clean(e.title, 200) ?? d.title,
        brand: keep("brand", clean(e.brand, 120), d.brand),
        skuCode: keep("skuCode", clean(e.skuCode, 80), d.skuCode),
        description: keep("description", clean(e.description, 4000), d.description),
        dimensionsText: keep("dimensionsText", clean(e.dimensionsText, 300), d.dimensionsText),
        materialsText: keep("materialsText", clean(e.materialsText, 500), d.materialsText),
        finishSpecText: keep("finishSpecText", clean(e.finishSpecText, 300), d.finishSpecText),
        styleTags: e.styleTags.map((t) => t.toLowerCase().trim()).filter(Boolean).slice(0, 6),
        publicPrice: keep("publicPrice", price, d.publicPrice),
        currency: keep("currency", /^[A-Za-z]{3}$/.test(e.currency ?? "") ? e.currency!.toUpperCase() : null, d.currency),
        images: picked.length ? picked.slice(0, 8) : d.images,
        sourceUrl: page.url,
        sellerName: clean(e.sellerName, 120) ?? d.sellerName,
        needsHumanCheck: checks,
        aiModel: model.slice(0, 80),
      },
    };
  } catch (e) {
    console.error("alternatives: reading the accepted page failed", hostOf(d.sourceUrl), e instanceof Error ? e.message : e);
    return { draft: d, read: false };
  }
}

/* ---------- the run ---------- */

type Named = { title: string; brand: string | null };
type Ctx = {
  json: TrayJson;
  groupSlug: string;
  excludeCards: string[];
  excludePages: Set<string>;
  /** Products already live in the project, never proposed again under another shop's address. */
  inProject: Named[];
  suppliers: { id: string; host: string }[];
};

async function loadContext(tx: Tx, trayId: string): Promise<Ctx | null> {
  const [t] = await tx.select().from(schema.aiAlternativeTrays).where(eq(schema.aiAlternativeTrays.id, trayId)).limit(1);
  if (!t || t.status !== "searching") return null;
  const json = t.searchCriteriaJson as unknown as TrayJson;
  const [g] = await tx.select({ slug: schema.selectionGroups.slug }).from(schema.selectionGroups)
    .where(eq(schema.selectionGroups.id, json.criteria.groupId)).limit(1);
  // Never propose what this project already holds, nor anything shown before for this same product.
  const inProject = await tx.select({
    cardId: schema.projectLinks.productCardId, copiedFrom: schema.productCards.sourceCardId, url: schema.productCards.sourceUrl,
    title: schema.productCards.title, brand: schema.productCards.brand,
  })
    .from(schema.projectLinks).innerJoin(schema.productCards, eq(schema.productCards.id, schema.projectLinks.productCardId))
    .where(and(eq(schema.projectLinks.projectId, t.projectId), inArray(schema.projectLinks.linkStatus, [...LIVE_LINK])));
  const earlier = await tx.select({ payload: schema.aiAlternativeCandidates.candidatePayload })
    .from(schema.aiAlternativeCandidates).innerJoin(schema.aiAlternativeTrays, eq(schema.aiAlternativeTrays.id, schema.aiAlternativeCandidates.trayId))
    .where(eq(schema.aiAlternativeTrays.sourceProjectLinkId, t.sourceProjectLinkId));
  const shown = earlier.map((e) => e.payload as unknown as CandidateDraft);
  const suppliers = await tx.select({ id: schema.suppliers.id, url: schema.suppliers.websiteUrl }).from(schema.suppliers)
    .where(and(isNull(schema.suppliers.deletedAt), isNotNull(schema.suppliers.websiteUrl)));
  const hosts: { id: string; host: string }[] = [];
  for (const s of suppliers) {
    const host = hostOf(s.url);
    if (host && !hosts.some((h) => h.host === host) && !NOT_SHOPS.some((d) => host === d || host.endsWith(`.${d}`))) hosts.push({ id: s.id, host });
  }
  const pages = [json.criteria.sourceUrl, ...inProject.map((r) => r.url), ...shown.map((p) => p.sourceUrl)].map(pageKey).filter((k): k is string => !!k);
  return {
    json,
    groupSlug: g?.slug ?? "other",
    excludeCards: [...new Set([
      t.sourceCardId, ...inProject.map((r) => r.cardId), ...inProject.map((r) => r.copiedFrom).filter((v): v is string => !!v),
      ...shown.map((p) => p.libraryCardId).filter((v): v is string => !!v),
    ])],
    excludePages: new Set(pages),
    inProject: inProject.map(({ title, brand }) => ({ title, brand })),
    suppliers: hosts,
  };
}

const supplierFor = (ctx: Ctx, url: string | null) => {
  const host = hostOf(url);
  return host ? ctx.suppliers.find((s) => host === s.host || host.endsWith(`.${s.host}`)) ?? null : null;
};

async function addCandidates(firmId: string, trayId: string, rows: { draft: CandidateDraft; supplierId: string | null }[]) {
  if (!rows.length) return;
  await withTenantContext(firmId, (tx) => tx.insert(schema.aiAlternativeCandidates).values(rows.map(({ draft, supplierId }) => ({
    // Ids in arrival order, so the tray lists tier 1 before the open web.
    id: uuidv7(), trayId, firmId, decision: "pending",
    sourceTier: draft.origin === "web" ? "open_web" : "firm_supplier_master",
    matchedSupplierId: supplierId,
    candidatePayload: draft as unknown as Record<string, unknown>,
  }))));
}

const BUSY_NOW = "the AI is busy just now";
const waitNote = (ms: number) => `the AI is busy, trying again in ${ms >= 45_000 ? "a minute" : "a moment"}`;

/** Runs one tray's search to the end. Safe to call once per tray; a tray that is no longer searching is left alone. */
export async function runTray(firmId: string, trayId: string): Promise<void> {
  const ctx = await withTenantContext(firmId, (tx) => loadContext(tx, trayId));
  if (!ctx) return;
  const { json } = ctx;
  const c = json.criteria;
  const T = schema.aiAlternativeTrays;
  // The progress is always written; the final state only while the tray is still searching, so a tray the
  // designer closed in the meantime stays closed.
  const save = (status?: "ready" | "failed") => withTenantContext(firmId, async (tx) => {
    await tx.update(T).set({ searchCriteriaJson: json as unknown as Record<string, unknown> }).where(eq(T.id, trayId));
    if (status) await tx.update(T).set({ status }).where(and(eq(T.id, trayId), eq(T.status, "searching")));
  });
  // The free AI plan allows a few requests a minute: when the gateway says wait, the tray says so and the step waits.
  const pause = (tiers: TierKey[]) => (ms: number) => {
    for (const k of tiers) json.run[k] = { state: "looking", found: 0, note: waitNote(ms) };
    return save();
  };
  let count = 0;
  const proposed: Named[] = [];

  try {
    // Tier 1, first part: products the studio already keeps in its library.
    json.run.library = { state: "looking", found: 0 };
    await save();
    try {
      const pool = await withTenantContext(firmId, (tx) => libraryPool(tx, c, ctx.excludeCards, ctx.inProject));
      const picks = await patiently(() => pickFromLibrary(c, pool, MAX_CANDIDATES), { onWait: pause(["library"]) });
      await addCandidates(firmId, trayId, picks.map((p) => ({ draft: libraryDraft(p.card, p.rationale), supplierId: p.card.supplierId })));
      count += picks.length;
      // The web searches must not offer these same products again from a shop's page.
      for (const p of picks) {
        proposed.push({ title: p.card.title, brand: p.card.brand });
        const key = pageKey(p.card.sourceUrl);
        if (key) ctx.excludePages.add(key);
      }
      json.run.library = { state: "done", found: picks.length };
    } catch (e) {
      console.error("alternatives: library search failed", e instanceof Error ? e.message : e);
      json.run.library = { state: "failed", found: 0, note: rateLimitWaitMs(e) != null ? BUSY_NOW : undefined };
    }

    const remaining = MAX_CANDIDATES - count;
    if (remaining <= 0) {
      json.run.suppliers = { state: "skipped", found: 0 };
      json.run.web = { state: "skipped", found: 0 };
    } else {
      // Tier 1, second part (the suppliers' websites) and tier 2 (the open web), in one AI request.
      const domains = ctx.suppliers.map((s) => s.host);
      const tiers: TierKey[] = domains.length ? ["suppliers", "web"] : ["web"];
      json.run.suppliers = domains.length ? { state: "looking", found: 0 } : { state: "skipped", found: 0, note: "none of your suppliers has a website saved" };
      json.run.web = { state: "looking", found: 0 };
      await save();
      let outcome: SearchOutcome | null = null;
      try {
        outcome = await patiently(() => searchBoth(c, { domains, max: remaining, exclude: ctx.excludePages }), { onWait: pause(tiers) });
      } catch (e) {
        console.error("alternatives: web search failed", e instanceof Error ? e.message : e);
        const note = rateLimitWaitMs(e) != null ? BUSY_NOW : undefined;
        for (const k of tiers) json.run[k] = { state: "failed", found: 0, note };
      }

      if (outcome) {
        // A page on one of the studio's suppliers' sites counts as tier 1, whichever search found it.
        const unique: WebPick[] = [];
        for (const p of outcome.picks) {
          if (ctx.excludePages.has(pageKey(p.url) ?? "") || [...ctx.inProject, ...proposed].some((x) => sameProduct(x, p))) continue;
          if (!unique.some((u) => pageKey(u.url) === pageKey(p.url) || sameProduct(u, p))) unique.push(p);
        }
        const tierOf = (p: WebPick) => (supplierFor(ctx, p.url) ? 0 : 1);
        const ranked = unique.map((p, i) => ({ p, i })).sort((a, b) => tierOf(a.p) - tierOf(b.p) || a.i - b.i).map((x) => x.p);

        // Open a few more pages than needed: a shop that refuses to be read only drops back behind one that can be,
        // and one priced well outside the band behind one within it. The pages are read without the AI here; the AI
        // reads the one the designer accepts.
        const tried = ranked.slice(0, remaining + 2);
        const pages = await Promise.all(tried.map((p) => openPage(p.url)));
        const read = tried.map((p, i) => {
          const supplier = supplierFor(ctx, p.url);
          const page = pages[i];
          return { i, page, supplier, draft: page ? draftFromPageData(p, page, !!supplier) : draftFromPick(p, !!supplier), tier: tierOf(p) };
        });
        const outsideBand = (d: CandidateDraft) => {
          const v = num(d.publicPrice);
          return c.price?.basis === "public" && v != null && d.currency === c.price.currency && (v < c.price.min || v > c.price.max);
        };
        read.sort((a, b) => a.tier - b.tier || Number(!a.page) - Number(!b.page) || Number(outsideBand(a.draft)) - Number(outsideBand(b.draft)) || a.i - b.i);
        const drafts: { draft: CandidateDraft; supplierId: string | null }[] = [];
        for (const { page, supplier, draft } of read) {
          if (drafts.length >= remaining) break;
          // The page's own name can show it is the original, or a product already proposed, under another title.
          const names = [draft, ...(page && pageName(page) ? [{ title: pageName(page)!, brand: draft.brand }] : [])];
          const seen = [c, ...ctx.inProject, ...proposed, ...drafts.map((x) => x.draft)];
          if (page && names.some((n) => seen.some((x) => sameProduct(x, n)))) continue;
          if (drafts.some((x) => pageKey(x.draft.sourceUrl) === pageKey(draft.sourceUrl)) || ctx.excludePages.has(pageKey(draft.sourceUrl) ?? "")) continue;
          drafts.push({ draft, supplierId: supplier?.id ?? null });
        }
        await addCandidates(firmId, trayId, drafts);
        count += drafts.length;
        const busyOr = (error: string) => (/rate|limit|busy|capacity|429|too many/i.test(error) ? "the web search is busy just now" : undefined);
        if (domains.length) {
          json.run.suppliers = outcome.supplierError
            ? { state: "failed", found: 0, note: busyOr(outcome.supplierError) }
            : { state: "done", found: drafts.filter((d) => d.draft.origin === "supplier_site").length };
        }
        if (outcome.webError) {
          json.run.web = { state: "failed", found: 0, note: busyOr(outcome.webError) };
        } else {
          const used = drafts.filter((d) => d.draft.origin === "web").length;
          const cut = used === 0 && unique.some((p) => !supplierFor(ctx, p.url));
          json.run.web = { state: "done", found: used, note: cut ? "your own sources filled the places" : undefined };
        }
      }
    }

    const anyFailed = [json.run.library, json.run.suppliers, json.run.web].some((t) => t.state === "failed");
    json.run.finishedAt = new Date().toISOString();
    await save(count === 0 && anyFailed ? "failed" : "ready");
  } catch (e) {
    console.error("alternatives: the search stopped", e);
    json.run.finishedAt = new Date().toISOString();
    await save(count ? "ready" : "failed").catch(() => undefined);
  }
}
