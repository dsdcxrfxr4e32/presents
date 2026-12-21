import "server-only";

/** OD-11: the 60 EUR a month floor per seat, for invoicing by hand in V1. */
export const SEAT_FLOOR_EUR = 60;

/**
 * The founder (FOUNDER_EMAIL) alone sees the Platform page with every studio's usage counts. Emails are unique across
 * studios and signing in needs a code sent to that address, so only the founder's own account matches.
 */
export function isFounder(s: { user: { email: string } }) {
  const founder = process.env.FOUNDER_EMAIL?.trim().toLowerCase();
  return !!founder && s.user.email.trim().toLowerCase() === founder;
}
