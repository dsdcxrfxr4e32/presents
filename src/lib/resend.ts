import "server-only";

/** Resend's API. Local tests only: a stand-in on this machine (RESEND_API_URL), never on Vercel. */
export function resendApiBase(): string {
  const local = process.env.VERCEL !== "1" ? process.env.RESEND_API_URL : undefined;
  return local && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(local) ? local : "https://api.resend.com";
}
