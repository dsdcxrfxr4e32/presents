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

/**
 * How long the AI Gateway asks to wait before the next request to a model, when it refused one because the
 * model's request limit was reached (on the free tier, 5 requests a minute per model). Null for any other error.
 * The AI SDK's own retries give up within seconds, so the refusal arrives wrapped in its retry error.
 */
export function rateLimitWaitMs(e: unknown): number | null {
  const seen = new Set<unknown>();
  const walk = (x: unknown): number | null => {
    if (!x || typeof x !== "object" || seen.has(x) || seen.size > 20) return null;
    seen.add(x);
    const err = x as { name?: unknown; statusCode?: unknown; type?: unknown; message?: unknown; lastError?: unknown; errors?: unknown; cause?: unknown };
    if (err.statusCode === 429 || err.type === "rate_limit_exceeded" || err.name === "GatewayRateLimitError") {
      const after = /retry after (\d+(?:\.\d+)?)\s*s/i.exec(typeof err.message === "string" ? err.message : "");
      return Math.min(Math.max(after ? Number(after[1]) * 1000 : 60_000, 1_000), 120_000);
    }
    for (const next of [err.lastError, ...(Array.isArray(err.errors) ? [...err.errors].reverse() : []), err.cause]) {
      const wait = walk(next);
      if (wait != null) return wait;
    }
    return null;
  };
  return walk(e);
}

/**
 * For AI steps that run in the background: when the gateway says the request limit is reached, waits as long as
 * it asks (up to maxWaitMs) and tries once more. Any other error, or a second refusal, goes to the caller.
 * Steps a person is waiting on in the browser don't use this; they report the refusal at once.
 */
export async function patiently<T>(call: () => Promise<T>, opts: { maxWaitMs?: number; onWait?: (ms: number) => Promise<unknown> | void } = {}): Promise<T> {
  try {
    return await call();
  } catch (e) {
    const wait = rateLimitWaitMs(e);
    if (wait == null || wait > (opts.maxWaitMs ?? 65_000)) throw e;
    await opts.onWait?.(wait);
    await new Promise((done) => setTimeout(done, wait + 1_000));
    return call();
  }
}

/** Local development only (CAPTURE_MOCK_AI=1, never on Vercel): the AI steps answer from a stand-in model. */
export const mockAiOn = () => process.env.VERCEL !== "1" && process.env.CAPTURE_MOCK_AI === "1";
