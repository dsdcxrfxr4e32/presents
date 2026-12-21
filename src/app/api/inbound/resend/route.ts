import { after, NextResponse } from "next/server";
import { z } from "zod";
import { inboundDomain } from "@/lib/inbound-address";
import { processInboundEmail, receiveInboundEmail, verifySvix, webhookKeyOk } from "@/lib/inbound";

/** Reading a reply (its files, then the AI) runs after the answer, within this function's time. */
export const maxDuration = 300;

const Event = z.object({ type: z.string(), data: z.object({ email_id: z.string().regex(/^[A-Za-z0-9-]{8,64}$/) }).partial().nullish() });
const json = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Resend's webhook for mail to the inbox domain (spec 4.6 channel A, OD-09). The address carries a secret key, and
 * when RESEND_WEBHOOK_SECRET is set the signature is checked too. Only the message's id is taken from the call:
 * the message itself comes from Resend's API.
 */
export async function POST(req: Request) {
  if (!inboundDomain() || !webhookKeyOk(new URL(req.url).searchParams.get("key"))) return new NextResponse("Not found", { status: 404 });
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > 512 * 1024) return json({ error: "too large" }, 413);
  const raw = await req.text();
  if (raw.length > 512 * 1024) return json({ error: "too large" }, 413);
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (secret && !verifySvix(raw, { id: req.headers.get("svix-id"), timestamp: req.headers.get("svix-timestamp"), signature: req.headers.get("svix-signature") }, secret)) {
    return json({ error: "bad signature" }, 401);
  }
  let event: z.infer<typeof Event>;
  try {
    event = Event.parse(JSON.parse(raw));
  } catch {
    return json({ error: "bad request" }, 400);
  }
  if (event.type !== "email.received") return json({ ok: true, ignored: event.type });
  const emailId = event.data?.email_id;
  if (!emailId) return json({ error: "bad request" }, 400);

  const out = await receiveInboundEmail(emailId);
  // Resend tries again later when this isn't a success, so a passing outage loses nothing.
  if (out.kind === "retry") return json({ error: "try again" }, 503);
  if (out.kind === "stored" && out.firmId && out.status !== "ignored") {
    const { id, firmId } = out;
    after(() => processInboundEmail(id, firmId));
  }
  return json({ ok: true, result: out.kind === "stored" ? out.status : out.kind });
}
