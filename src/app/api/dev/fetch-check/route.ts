import dns from "node:dns/promises";
import tls from "node:tls";
import { fetchPage } from "@/lib/capture/fetch";

// Throwaway preview-only check of why a shop's page can't be fetched from Vercel's network. Never merged.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const chain = (e: unknown) => {
  const out: unknown[] = [];
  let at = e as { name?: string; message?: string; code?: string; cause?: unknown } | undefined;
  for (let i = 0; at && i < 6; i++) { out.push({ name: at.name, message: at.message, code: at.code }); at = at.cause as typeof at; }
  return out;
};

function handshake(host: string, opts: tls.ConnectionOptions) {
  return new Promise<unknown>((done) => {
    const s = tls.connect({ host, port: 443, servername: host, timeout: 8000, ...opts }, () => {
      const certs: unknown[] = [];
      let c = s.getPeerCertificate(true) as tls.DetailedPeerCertificate | undefined;
      const seen = new Set<string>();
      while (c && c.fingerprint256 && !seen.has(c.fingerprint256)) {
        seen.add(c.fingerprint256);
        certs.push({ subject: c.subject?.CN, issuer: c.issuer?.CN, to: c.valid_to, aia: c.infoAccess });
        c = c.issuerCertificate;
      }
      done({ authorized: s.authorized, authorizationError: String(s.authorizationError ?? ""), protocol: s.getProtocol(), alpn: s.alpnProtocol, remote: s.remoteAddress, certs });
      s.destroy();
    });
    s.on("error", (e) => done({ error: chain(e) }));
    s.on("timeout", () => { done({ error: "timeout" }); s.destroy(); });
  });
}

export async function GET(req: Request) {
  if (process.env.VERCEL_ENV !== "preview") return new Response("Not found", { status: 404 });
  const url = new URL(req.url).searchParams.get("url") ?? "";
  const host = new URL(url).hostname;
  const out: Record<string, unknown> = { node: process.version };
  out.dns = await dns.lookup(host, { all: true }).catch((e) => ({ error: chain(e) }));
  out.tls = await handshake(host, { rejectUnauthorized: false });
  out.tlsH1 = await handshake(host, { rejectUnauthorized: false, ALPNProtocols: ["http/1.1"] });
  try { const r = await fetchPage(url); out.fetchPage = { finalUrl: r.finalUrl, chars: r.html.length }; } catch (e) { out.fetchPage = { error: chain(e) }; }
  try {
    const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" }, signal: AbortSignal.timeout(10000) });
    out.plainFetch = { status: r.status, type: r.headers.get("content-type"), server: r.headers.get("server"), chars: (await r.text()).length };
  } catch (e) { out.plainFetch = { error: chain(e) }; }
  return Response.json(out);
}
