import "server-only";

/**
 * The models every AI step uses (product capture, quote reading). Spec 7.4: Vercel AI SDK through the AI Gateway.
 * While the team's AI Gateway account is on the free tier, the gateway refuses most models with a 403. The fallback
 * is served on the free tier, reads images and PDFs and returns structured output, so the AI steps keep working until
 * credit is added; after that the primary model answers again without any change here.
 */
const PRIMARY_MODEL = process.env.AI_CAPTURE_MODEL || "anthropic/claude-sonnet-5.5";
const FALLBACK_MODEL = process.env.AI_CAPTURE_FALLBACK_MODEL || "google/gemini-2.5-flash";
const RESTRICTED_PAUSE_MS = 10 * 60_000;
let primaryRestrictedUntil = 0;

function isRestricted(e: unknown) {
  const err = e as { statusCode?: number; message?: string; cause?: unknown } | null;
  return err?.statusCode === 403 && /free tier|RestrictedModels/i.test(`${err.message ?? ""} ${String(err.cause ?? "")}`);
}

/** Tries the primary model, and the fallback when the gateway refuses the primary on the free tier. */
export async function withModel<T>(call: (model: string) => Promise<T>): Promise<T> {
  if (Date.now() < primaryRestrictedUntil || PRIMARY_MODEL === FALLBACK_MODEL) return call(FALLBACK_MODEL);
  try {
    return await call(PRIMARY_MODEL);
  } catch (e) {
    if (!isRestricted(e)) throw e;
    primaryRestrictedUntil = Date.now() + RESTRICTED_PAUSE_MS;
    return call(FALLBACK_MODEL);
  }
}

/** Local development only (CAPTURE_MOCK_AI=1, never on Vercel): the AI steps answer from a stand-in model. */
export const mockAiOn = () => process.env.VERCEL !== "1" && process.env.CAPTURE_MOCK_AI === "1";
