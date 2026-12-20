import * as cheerio from "cheerio";

/**
 * Turns a fetched product page into the compact evidence the extractor reads (spec 7.4):
 * JSON-LD Product data, OpenGraph and product meta tags, readable text, and candidate images.
 * The raw HTML is dropped by the caller right after this runs; nothing here is stored.
 */

export type PageImage = { url: string; alt: string };
export type ParsedPage = {
  url: string;
  title: string;
  meta: Record<string, string>;
  jsonLd: unknown[];
  text: string;
  images: PageImage[];
};

const TEXT_LIMIT = 30_000;
const IMAGE_LIMIT = 40;
const PRODUCT_TYPES = new Set(["Product", "ProductGroup", "IndividualProduct", "ProductModel"]);
const SKIP_IMAGE = /(logo|icon|sprite|placeholder|loader|spinner|payment|badge|flag|avatar|favicon|pixel|tracking|blank|spacer|klarna|paypal|visa|mastercard|trustpilot|rating|star)/i;
const SIZE_PARAMS = ["w", "h", "width", "height", "q", "quality", "fit", "crop", "auto", "fm", "format", "dpr", "v"];

function absolute(raw: string | undefined | null, base: string): string | null {
  if (!raw) return null;
  const s = raw.trim().replace(/\{width\}/g, "1600").replace(/\{height\}/g, "1600");
  if (!s || s.startsWith("data:") || s.startsWith("blob:")) return null;
  try {
    const u = new URL(s, base);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}

/** Picks the widest candidate from a srcset attribute. */
function largestFromSrcset(srcset: string | undefined): string | undefined {
  if (!srcset) return undefined;
  let best: { url: string; w: number } | undefined;
  for (const part of srcset.split(/,\s+(?=\S)/)) {
    const [url, desc] = part.trim().split(/\s+/);
    if (!url) continue;
    const w = desc?.endsWith("w") ? parseInt(desc, 10) : desc?.endsWith("x") ? parseFloat(desc) * 1000 : 1;
    if (!best || w > best.w) best = { url, w };
  }
  return best?.url;
}

function dedupeKey(url: string): string {
  const u = new URL(url);
  for (const p of SIZE_PARAMS) u.searchParams.delete(p);
  // Shopify-style size suffixes: chair_800x.jpg, chair_1600x1600.jpg and chair_grande.jpg are the same photo.
  const path = u.pathname.replace(/_(\d+x\d*|\d*x\d+|pico|icon|thumb|small|compact|medium|large|grande|original|master)(@\dx)?(?=\.\w+$)/, "");
  return `${u.host}${path}?${u.searchParams.toString()}`;
}

function flattenJsonLd(node: unknown, out: unknown[]) {
  if (Array.isArray(node)) { node.forEach((n) => flattenJsonLd(n, out)); return; }
  if (!node || typeof node !== "object") return;
  const o = node as Record<string, unknown>;
  if (o["@graph"]) flattenJsonLd(o["@graph"], out);
  const type = o["@type"];
  const types = Array.isArray(type) ? type : [type];
  if (types.some((t) => typeof t === "string" && PRODUCT_TYPES.has(t))) out.push(o);
}

function jsonLdImages(node: unknown, out: string[]) {
  if (!node) return;
  if (typeof node === "string") { out.push(node); return; }
  if (Array.isArray(node)) { node.forEach((n) => jsonLdImages(n, out)); return; }
  if (typeof node === "object") {
    const o = node as Record<string, unknown>;
    if (typeof o.url === "string") out.push(o.url);
    else if (typeof o.contentUrl === "string") out.push(o.contentUrl);
  }
}

/** Words in a file name that identify one product: SKU-like tokens of five or more letters or digits. */
function fileTokens(url: string): string[] {
  const name = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "").replace(/\.\w+$/, "");
  return name.split(/[^A-Za-z0-9]+/).filter((t) => t.length >= 5 && /\d/.test(t));
}

export function parsePage(html: string, pageUrl: string): ParsedPage {
  // scriptingEnabled: false parses <noscript> fallbacks as markup, which is where many lazy galleries keep their photos.
  const $ = cheerio.load(html, { scriptingEnabled: false });

  const meta: Record<string, string> = {};
  $("meta[property], meta[name]").each((_, el) => {
    const key = ($(el).attr("property") ?? $(el).attr("name") ?? "").toLowerCase();
    const value = ($(el).attr("content") ?? "").trim();
    if (value && /^(og:|product:|twitter:(title|description|image|label|data))|^description$|^keywords$/.test(key) && !(key in meta)) {
      meta[key] = value.slice(0, 600);
    }
  });

  const jsonLd: unknown[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try { flattenJsonLd(JSON.parse($(el).text()), jsonLd); } catch { /* broken JSON-LD is common; skip it */ }
  });

  const seen = new Set<string>();
  const images: PageImage[] = [];
  const addImage = (raw: string | undefined | null, alt = "") => {
    if (images.length >= IMAGE_LIMIT) return;
    const url = absolute(raw, pageUrl);
    if (!url || /\.svg(\?|$)/i.test(url) || SKIP_IMAGE.test(new URL(url).pathname)) return;
    const key = dedupeKey(url);
    if (seen.has(key)) return;
    seen.add(key);
    images.push({ url, alt: alt.replace(/\s+/g, " ").trim().slice(0, 140) });
  };

  for (const node of jsonLd) {
    const urls: string[] = [];
    const o = node as Record<string, unknown>;
    jsonLdImages(o.image, urls);
    if (Array.isArray(o.hasVariant)) o.hasVariant.forEach((v) => jsonLdImages((v as Record<string, unknown>)?.image, urls));
    urls.forEach((u) => addImage(u, typeof o.name === "string" ? o.name : ""));
  }
  addImage(meta["og:image"] ?? meta["og:image:secure_url"], meta["og:title"] ?? "");
  addImage(meta["twitter:image"], meta["twitter:title"] ?? "");
  addImage($('link[rel="image_src"]').attr("href"));

  $("img, picture source").each((_, el) => {
    const $el = $(el);
    const alt = $el.attr("alt") ?? $el.closest("picture").find("img").attr("alt") ?? "";
    const width = parseInt($el.attr("width") ?? "", 10);
    if (width && width < 120) return;
    const src = largestFromSrcset($el.attr("data-srcset")) ?? largestFromSrcset($el.attr("srcset"))
      ?? $el.attr("data-zoom-image") ?? $el.attr("data-large_image") ?? $el.attr("data-src")
      ?? $el.attr("data-lazy-src") ?? $el.attr("data-original") ?? $el.attr("src");
    addImage(src, alt);
  });
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href") ?? "";
    if (/\.(jpe?g|png|webp|avif)(\?|$)/i.test(href)) addImage(href, $(el).attr("title") ?? "");
  });

  // Galleries rendered by JavaScript still mention their photo URLs somewhere in the HTML. Pick up the ones that
  // share a SKU-like token with the product's own photos, so the extractor sees the whole gallery.
  const tokens = new Set<string>();
  for (const node of jsonLd) {
    const sku = (node as Record<string, unknown>).sku;
    if (typeof sku === "string" && sku.length >= 4) tokens.add(sku);
  }
  images.slice(0, 2).forEach((im) => fileTokens(im.url).forEach((t) => tokens.add(t)));
  if (tokens.size) {
    const found = html.replace(/\\\//g, "/").match(/(?:https?:)?\/\/[^"'\s()<>\\]+?\.(?:jpe?g|png|webp|avif)(?:\?[^"'\s()<>\\]*)?/gi) ?? [];
    for (const raw of found) {
      const name = raw.split("?")[0].split("/").pop() ?? "";
      if ([...tokens].some((t) => name.includes(t))) addImage(raw.replace(/&amp;/g, "&"));
    }
  }

  const title = ($("title").first().text() || meta["og:title"] || "").replace(/\s+/g, " ").trim().slice(0, 300);

  $("script, style, noscript, svg, iframe, template, nav, footer, [role=navigation], [aria-hidden=true]").remove();
  $("br").replaceWith("\n");
  $("p, div, li, tr, h1, h2, h3, h4, h5, h6, dt, dd, section, article, table, ul, ol, option, label, summary").append("\n");
  $("td, th").append(" | ");
  const main = $("main").first();
  const root = main.length && main.text().trim().length > 400 ? main : $("body");
  const text = root.text()
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n[\s|]*/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim()
    .slice(0, TEXT_LIMIT);

  return { url: pageUrl, title, meta, jsonLd, text, images };
}
