import "server-only";
import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import type { ParsedPage } from "./parse";
import { CHECK_FIELDS, type CheckField } from "./fields";

/**
 * Paste-on-demand AI extraction (spec 4.2 step 3, 7.4). The model fills a product card from one
 * page or one screenshot and flags, per field, whether a person should check it. The contract is
 * { extracted, needsHumanCheck } with plain booleans: no confidence scores anywhere.
 */

const PRIMARY_MODEL = process.env.AI_CAPTURE_MODEL || "anthropic/claude-sonnet-5.5";
/**
 * While the team's AI Gateway account is on the free tier, the gateway refuses most models with a
 * 403. This model is served on the free tier, has vision and structured output, and keeps capture
 * working until credit is added; after that the primary model answers again without any change.
 */
const FALLBACK_MODEL = process.env.AI_CAPTURE_FALLBACK_MODEL || "google/gemini-2.5-flash";
const RESTRICTED_PAUSE_MS = 10 * 60_000;
let primaryRestrictedUntil = 0;

function isRestricted(e: unknown) {
  const err = e as { statusCode?: number; message?: string; cause?: unknown } | null;
  return err?.statusCode === 403 && /free tier|RestrictedModels/i.test(`${err.message ?? ""} ${String(err.cause ?? "")}`);
}

/** Tries the primary model, and the fallback when the gateway refuses the primary on the free tier. */
async function withModel<T>(call: (model: string) => Promise<T>): Promise<T> {
  if (Date.now() < primaryRestrictedUntil || PRIMARY_MODEL === FALLBACK_MODEL) return call(FALLBACK_MODEL);
  try {
    return await call(PRIMARY_MODEL);
  } catch (e) {
    if (!isRestricted(e)) throw e;
    primaryRestrictedUntil = Date.now() + RESTRICTED_PAUSE_MS;
    return call(FALLBACK_MODEL);
  }
}

export type ExtractResult = { extraction: Extraction; model: string };

const RULES = `Use only what the page states. Never invent dimensions, materials, codes or prices; when a value is missing, give null. Set needsHumanCheck true for a field when it is missing, when the page offers several options and you had to pick one (for example several sizes or finishes with different prices), when you converted or inferred it, or when the page contradicts itself. Set it false only when the page states the value plainly.

Field rules:
- title: the product's name as sold, without the shop name. Keep the maker's model name. Normal capitalisation.
- brand: the maker or designer label, not the shop, unless the shop is the maker. Normal capitalisation, even when the page shows it in capitals.
- skuCode: the maker's or shop's product code for this variant.
- description: two or three plain sentences in the page's language about what the product is and how it is made. No prices, delivery or shop information, no marketing superlatives.
- dimensionsText: overall size written as "W 82 x D 78 x H 74 cm" (width, depth, height) in the page's units. Add other useful measures after a semicolon (seat height, diameter, cable length). Round items: "Ø 50 x H 30 cm".
- materialsText: main materials, comma separated.
- finishSpecText: the colour, finish or fabric of the variant shown or selected.
- publicPrice: retail price of that variant as a plain number (1.234,50 becomes 1234.5). If on sale, the current selling price. null when no price is shown.
- currency: ISO 4217 code of that price.
- selectionGroupSlug: the one group from the list that fits best.
- styleTags: up to six short lowercase words for style or material character.
- sellerName: the shop or website selling it.`;

const PAGE_SYSTEM = `You read one product page from a furniture, lighting or interiors shop and fill in a product card for an interior design studio's library. ${RULES}
- imageIndexes: indexes from the IMAGES list that show this exact product, best cover image first, at most eight. Leave out logos, icons, badges, other products, and room photos where the product is hard to see.`;

const SCREENSHOT_SYSTEM = `You read one screenshot of a product page from a furniture, lighting or interiors shop and fill in a product card for an interior design studio's library. Text that is cut off or unreadable counts as missing. ${RULES}
- imageIndexes: always an empty list.`;

function schemaFor(groupSlugs: [string, ...string[]]) {
  const text = (d: string) => z.string().nullable().describe(d);
  return z.object({
    extracted: z.object({
      title: z.string().describe("Product name as sold"),
      brand: text("Maker or designer label"),
      skuCode: text("Product code of this variant"),
      description: text("Two or three plain sentences"),
      dimensionsText: text('For example "W 82 x D 78 x H 74 cm; seat height 38 cm"'),
      materialsText: text("Main materials, comma separated"),
      finishSpecText: text("Colour, finish or fabric of this variant"),
      publicPrice: z.number().nullable().describe("Retail price of this variant as a plain number"),
      currency: text("ISO 4217 code, for example EUR"),
      selectionGroupSlug: z.enum(groupSlugs),
      styleTags: z.array(z.string()).describe("Up to six short lowercase words"),
      imageIndexes: z.array(z.number().int()).describe("Indexes into IMAGES, best cover first, at most eight"),
      sellerName: text("Shop or website selling it"),
    }),
    needsHumanCheck: z.object(Object.fromEntries(CHECK_FIELDS.map((f) => [f, z.boolean()])) as Record<CheckField, z.ZodBoolean>),
  });
}

export type Extraction = z.infer<ReturnType<typeof schemaFor>>;

function pagePrompt(page: ParsedPage, groupSlugs: string[]) {
  const jsonLd = JSON.stringify(page.jsonLd).slice(0, 12_000);
  const images = page.images.map((im, i) => `[${i}] ${im.url}${im.alt ? ` (alt: ${im.alt})` : ""}`).join("\n");
  return [
    `SELECTION GROUPS: ${groupSlugs.join(", ")}`,
    `URL: ${page.url}`,
    `TITLE TAG: ${page.title}`,
    `META: ${JSON.stringify(page.meta)}`,
    `JSON-LD: ${jsonLd || "none"}`,
    `IMAGES:\n${images || "none"}`,
    `PAGE TEXT:\n${page.text}`,
  ].join("\n\n");
}

/** Local development only (CAPTURE_MOCK_AI=1, never on Vercel): answers from the page's own JSON-LD. */
async function devMockModel(page: ParsedPage | null, groupSlugs: string[]): Promise<LanguageModel | null> {
  if (process.env.VERCEL === "1" || process.env.CAPTURE_MOCK_AI !== "1") return null;
  const { MockLanguageModelV4 } = await import("ai/test");
  const p = (page?.jsonLd[0] ?? {}) as Record<string, unknown>;
  const offers = (Array.isArray(p.offers) ? p.offers[0] : p.offers) as Record<string, unknown> | undefined;
  const brand = p.brand as { name?: string } | string | undefined;
  const answer: Extraction = {
    extracted: {
      title: String(p.name ?? page?.meta["og:title"] ?? "Untitled product"),
      brand: typeof brand === "string" ? brand : brand?.name ?? null,
      skuCode: typeof p.sku === "string" ? p.sku : null,
      description: typeof p.description === "string" ? p.description : null,
      dimensionsText: null, materialsText: null, finishSpecText: null,
      publicPrice: offers?.price ? Number(offers.price) : null,
      currency: typeof offers?.priceCurrency === "string" ? offers.priceCurrency : null,
      selectionGroupSlug: groupSlugs[0], styleTags: ["test"],
      imageIndexes: page ? page.images.map((_, i) => i).slice(0, 3) : [],
      sellerName: page?.meta["og:site_name"] ?? null,
    },
    needsHumanCheck: { ...Object.fromEntries(CHECK_FIELDS.map((f) => [f, false])), dimensionsText: true, materialsText: true } as Record<CheckField, boolean>,
  };
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: JSON.stringify(answer) }],
      finishReason: { unified: "stop", raw: undefined },
      usage: { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } },
      warnings: [],
    }),
  });
}

export async function extractFromPage(page: ParsedPage, groupSlugs: [string, ...string[]]): Promise<ExtractResult> {
  const mock = await devMockModel(page, groupSlugs);
  const run = async (model: LanguageModel) => {
    const res = await generateText({
      model,
      system: PAGE_SYSTEM,
      prompt: pagePrompt(page, groupSlugs),
      output: Output.object({ schema: schemaFor(groupSlugs) }),
      abortSignal: AbortSignal.timeout(90_000),
    });
    return { extraction: res.output, model: res.finalStep.response.modelId };
  };
  return mock ? run(mock) : withModel(run);
}

export async function extractFromScreenshot(image: Uint8Array, mediaType: string, groupSlugs: [string, ...string[]]): Promise<ExtractResult> {
  const mock = await devMockModel(null, groupSlugs);
  const run = async (model: LanguageModel) => {
    const res = await generateText({
      model,
      system: SCREENSHOT_SYSTEM,
      messages: [{
        role: "user",
        content: [
          { type: "text", text: `SELECTION GROUPS: ${groupSlugs.join(", ")}\n\nFill in the card from this screenshot.` },
          { type: "file", mediaType, data: image },
        ],
      }],
      output: Output.object({ schema: schemaFor(groupSlugs) }),
      abortSignal: AbortSignal.timeout(90_000),
    });
    return { extraction: res.output, model: res.finalStep.response.modelId };
  };
  return mock ? run(mock) : withModel(run);
}
