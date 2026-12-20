import "server-only";

/**
 * Transactional email through Resend's HTTP API (spec 7.5).
 * Without RESEND_API_KEY, outside production the message is printed to the server log instead,
 * so sign-in can be tested locally; in production a missing key throws, so the caller can tell the person.
 */
export async function sendEmail(msg: { to: string; subject: string; text: string; html?: string; fromName?: string; replyTo?: string | null }) {
  const key = process.env.RESEND_API_KEY;
  const base = process.env.EMAIL_FROM ?? "presents.design <noreply@presents.design>";
  // A studio's own mail goes out as "{Studio} via presents.design" from our address; answers go to the studio.
  const address = base.match(/<([^>]+)>/)?.[1] ?? base.trim();
  const name = msg.fromName?.replace(/[\r\n"<>\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  const from = name ? `"${name} via presents.design" <${address}>` : base;
  if (!key) {
    // Never print message bodies in production: they can hold sign-in codes.
    if (process.env.VERCEL_ENV === "production") throw new Error("Email is not set up: RESEND_API_KEY is missing");
    console.log(`[email:dev] from=${from} to=${msg.to}${msg.replyTo ? ` reply-to=${msg.replyTo}` : ""} subject="${msg.subject}"\n${msg.text}`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    signal: AbortSignal.timeout(10_000),
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html, ...(msg.replyTo ? { reply_to: msg.replyTo } : {}) }),
  });
  if (!res.ok) throw new Error(`Email send failed: ${res.status} ${await res.text()}`);
}
