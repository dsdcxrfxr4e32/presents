import "server-only";

/**
 * The shared inbox for supplier replies (spec 4.6 channel A, 7.5, OD-09): every quote request gets its own reply
 * address, rfq+{rfq_id}@inbound.{app_domain}. INBOUND_EMAIL_DOMAIN is set once receiving is set up with the email
 * provider; until then replies go to the studio only, as before.
 */
export const inboundDomain = () => {
  const d = (process.env.INBOUND_EMAIL_DOMAIN ?? "").trim().toLowerCase();
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? d : null;
};

export const rfqReplyAddress = (rfqId: string) => {
  const d = inboundDomain();
  return d ? `rfq+${rfqId}@${d}` : null;
};

/** A studio's own inbox address, for forwarding a supplier's quote that reached someone directly. */
export const studioInboxAddress = (firmSlug: string) => {
  const d = inboundDomain();
  return d ? `${firmSlug}@${d}` : null;
};

/** Reply-To for a quote request: its own inbox address first, and the studio's address so the studio keeps a copy. */
export function inboundReplyTo(rfqId: string, studioEmail: string | null): string[] | string | null {
  const own = rfqReplyAddress(rfqId);
  if (!own) return studioEmail;
  return studioEmail ? [own, studioEmail] : own;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const RFQ_LOCAL = new RegExp(`^rfq[+.=_-](${UUID})$`, "i");

/** What an address on the inbox domain points at: one quote request, or a studio by its address name. */
export function parseInboxAddress(address: string): { rfqId: string } | { slug: string } | null {
  const d = inboundDomain();
  const m = /<?([^<>\s]+)@([^<>\s]+?)>?$/.exec(address.trim());
  if (!d || !m || m[2].toLowerCase() !== d) return null;
  const local = m[1].toLowerCase();
  const rfq = RFQ_LOCAL.exec(local);
  if (rfq) return { rfqId: rfq[1] };
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(local) ? { slug: local } : null;
}
