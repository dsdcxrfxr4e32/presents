import "server-only";
import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import { mockAiOn, withModel } from "../ai-models";

/**
 * Names and sorts pictures dropped on a board. One request looks at up to PICTURES_PER_REQUEST small pictures and
 * gives each a plain name and a group, so a pile of saved photos costs a handful of AI requests instead of one each.
 * The name says only what can be seen; nothing about maker, size or price is guessed.
 */
export const PICTURES_PER_REQUEST = 8;

export type NamedPicture = { title: string | null; groupSlug: string | null };

/** What a file name gives us before anyone has looked at the picture. Camera and download names say nothing. */
export const UNNAMED = "Unnamed product";
export function titleFromFileName(name: string): string {
  const base = name.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[_\-+.]+/g, " ").replace(/\s+/g, " ").trim();
  const noise = /^(img|image|dsc|dscn|pxl|photo|picture|screenshot|screen shot|whatsapp image|download|unnamed|untitled|scan|file|pasted image)\b/i;
  const letters = base.replace(/[^\p{L}]/gu, "");
  if (!base || noise.test(base) || letters.length < 3 || /^[0-9a-f\s]{12,}$/i.test(base)) return UNNAMED;
  return (base.charAt(0).toUpperCase() + base.slice(1)).slice(0, 200);
}

/** The name a product page's own address gives, as "Pia Armchair" from ".../collection-products/pia-armchair/". Null when it says nothing. */
export function titleFromLink(url: string): string | null {
  let last = "";
  try { last = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() ?? ""); } catch { return null; }
  const words = titleFromFileName(last.replace(/\.(html?|php|aspx?)$/i, "").replace(/[-_]?\b\d{5,}\b/g, ""));
  // A page called "product" or "item" has told us nothing about what it sells.
  if (words === UNNAMED || /^(products?|items?|index|details?|view|show|page|shop|store|default|home|catalogu?e?)$/i.test(words)) return null;
  return words.split(" ").map((w) => (/^\p{Ll}/u.test(w) ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(" ");
}

const SYSTEM = `You look at product photos an interior designer has saved while researching a project: furniture, lighting, textiles, rugs, art, objects, bathroom and kitchen fittings, building materials. The photos come in order. For each one give:
- title: a short plain name for what the photo shows, at most six words, in English, such as "Curved boucle sofa", "Brass wall light", "Travertine side table", "Terrazzo floor tile". Say the kind of product and its most visible trait. Never name a brand, designer or model unless it is printed in the photo. When the photo shows a whole room and no single product stands out, name the main piece.
- groupSlug: the one group from the list that fits best. Use "unsorted" only when nothing fits.
Answer for every photo, in the same order.`;

export async function namePictures(images: { data: Uint8Array; mediaType: string }[], groupSlugs: [string, ...string[]]): Promise<{ named: NamedPicture[]; model: string }> {
  const schema = z.object({
    pictures: z.array(z.object({
      index: z.number().int().describe("Position of the photo, starting at 0"),
      title: z.string(),
      groupSlug: z.enum(groupSlugs),
    })),
  });
  const run = async (model: LanguageModel) => {
    const res = await generateText({
      model,
      system: SYSTEM,
      messages: [{
        role: "user",
        content: [
          { type: "text", text: `GROUPS: ${groupSlugs.join(", ")}\n\n${images.length} photos follow, numbered 0 to ${images.length - 1}.` },
          ...images.map((im) => ({ type: "file" as const, mediaType: im.mediaType, data: im.data })),
        ],
      }],
      output: Output.object({ schema }),
      abortSignal: AbortSignal.timeout(90_000),
    });
    const named: NamedPicture[] = images.map(() => ({ title: null, groupSlug: null }));
    for (const p of res.output.pictures) {
      if (p.index >= 0 && p.index < named.length) named[p.index] = { title: p.title.trim().slice(0, 120) || null, groupSlug: p.groupSlug };
    }
    return { named, model: res.finalStep.response.modelId };
  };
  if (mockAiOn()) {
    const { MockLanguageModelV4 } = await import("ai/test");
    const answer = { pictures: images.map((_, index) => ({ index, title: `Named picture ${index + 1}`, groupSlug: groupSlugs[0] })) };
    return run(new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: JSON.stringify(answer) }],
        finishReason: { unified: "stop", raw: undefined },
        usage: { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } },
        warnings: [],
      }),
    }));
  }
  return withModel(run);
}
