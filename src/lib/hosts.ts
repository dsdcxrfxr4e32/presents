/** Root domain for client and supplier links: {firm-slug}.presents.design */
export const ROOT_DOMAIN = process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "presents.design";

/** Subdomains that can never be a firm slug. Onboarding must reject these. */
export const RESERVED_SUBDOMAINS = new Set([
  "www", "app", "api", "admin", "inbound", "mail", "status", "docs", "help", "support", "static", "assets",
]);

/** Returns the firm slug for a host like "stonesandwalls.presents.design", or null for the workspace host. */
export function firmSlugFromHost(host: string | null): string | null {
  if (!host) return null;
  const h = host.split(":")[0].toLowerCase();
  const local = h.endsWith(".localhost") ? h.slice(0, -".localhost".length) : null;
  const sub = local ?? (h.endsWith(`.${ROOT_DOMAIN}`) ? h.slice(0, -(ROOT_DOMAIN.length + 1)) : null);
  if (!sub || sub.includes(".") || RESERVED_SUBDOMAINS.has(sub)) return null;
  return /^[a-z0-9-]+$/.test(sub) ? sub : null;
}

export const firmUrl = (slug: string, path: string) => `https://${slug}.${ROOT_DOMAIN}${path}`;
