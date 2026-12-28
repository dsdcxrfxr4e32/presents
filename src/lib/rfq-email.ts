import "server-only";
import { rfqSubject } from "./quotes";
import { requestName } from "./request-name";

/**
 * The quote request a supplier receives (spec 4.5 auto-email mode): their products with photo, code and quantity,
 * and one button to their private page. Replies go to the studio. Nothing about the client is in it.
 */
export type RfqMail = {
  studio: { name: string; logoUrl: string | null; phone: string | null; email: string | null; website: string | null };
  greeting: string; projectCode: string; rfqNumber: string; link: string; expiresAt: Date; message: string | null;
  items: Array<{ title: string; sku: string | null; imageUrl: string | null; quantity: string }>;
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const qty = (q: string) => String(Number(q));
const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
/** Images in mail need an absolute https address; local development stores them under a relative path. */
const absolute = (u: string | null) => (u && /^https:\/\//.test(u) ? u : null);

export function rfqMail(m: RfqMail) {
  const subject = rfqSubject(m.projectCode, m.rfqNumber);
  const contact = [m.studio.phone, m.studio.email, m.studio.website].filter(Boolean) as string[];
  const text = [
    `Hello ${m.greeting},`,
    "",
    `${m.studio.name} would like a quotation for the products below, for project ${m.projectCode}.`,
    ...(m.message ? ["", m.message] : []),
    "",
    ...m.items.map((i, n) => `${n + 1}. ${i.title}${i.sku ? ` (code ${i.sku})` : ""}, quantity ${qty(i.quantity)}`),
    "",
    "Please send your prices, lead times and availability on this private page:",
    m.link,
    "",
    `The page stays open until ${day(m.expiresAt)}, and you can change your answer there until the studio accepts it. You can also reply to this email.`,
    "",
    m.studio.name,
    ...contact,
    "",
    "Sent with presents.design",
  ].join("\n");

  const logo = absolute(m.studio.logoUrl);
  const rows = m.items.map((i) => {
    const img = absolute(i.imageUrl);
    return `<tr>
      <td style="padding:12px 0;border-top:1px solid #E7E1D8;width:64px;vertical-align:top">${img ? `<img src="${esc(img)}" width="56" height="56" alt="" style="display:block;width:56px;height:56px;object-fit:contain;border-radius:8px;background:#F4F0EA">` : ""}</td>
      <td style="padding:12px 12px;border-top:1px solid #E7E1D8;vertical-align:top;font-size:15px;color:#2A2522">${esc(i.title)}${i.sku ? `<div style="font-size:12px;color:#7A716A;font-family:ui-monospace,Menlo,monospace;margin-top:4px">${esc(i.sku)}</div>` : ""}</td>
      <td style="padding:12px 0;border-top:1px solid #E7E1D8;vertical-align:top;text-align:right;font-size:15px;color:#2A2522;white-space:nowrap">${esc(qty(i.quantity))}</td>
    </tr>`;
  }).join("");
  const html = `<!doctype html><html><body style="margin:0;background:#F7F4EF;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif">
  <div style="max-width:600px;margin:0 auto;padding:32px 20px">
    <div style="background:#FFFFFF;border:1px solid #E7E1D8;border-radius:20px;padding:32px">
      ${logo ? `<img src="${esc(logo)}" alt="${esc(m.studio.name)}" height="40" style="display:block;height:40px;width:auto;max-width:220px">` : `<div style="font-family:Georgia,serif;letter-spacing:.25em;text-transform:uppercase;font-size:16px;color:#2A2522">${esc(m.studio.name)}</div>`}
      <p style="margin:28px 0 0;font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#7A716A">${esc(requestName(m.rfqNumber))} for a quotation</p>
      <p style="margin:16px 0 0;font-size:15px;line-height:1.6;color:#2A2522">Hello ${esc(m.greeting)},</p>
      <p style="margin:12px 0 0;font-size:15px;line-height:1.6;color:#2A2522">${esc(m.studio.name)} would like a quotation for the products below, for project <span style="font-family:ui-monospace,Menlo,monospace">${esc(m.projectCode)}</span>.</p>
      ${m.message ? `<p style="margin:12px 0 0;font-size:15px;line-height:1.6;color:#2A2522;white-space:pre-line">${esc(m.message)}</p>` : ""}
      <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin-top:24px;border-collapse:collapse">
        <tr><td></td><td style="padding:0 12px 8px;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#7A716A">Product</td><td style="padding:0 0 8px;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#7A716A;text-align:right">Qty</td></tr>
        ${rows}
      </table>
      <div style="margin-top:28px"><a href="${esc(m.link)}" style="display:inline-block;background:#2A2522;color:#FFFFFF;text-decoration:none;font-size:15px;padding:14px 26px;border-radius:999px">Send your quotation</a></div>
      <p style="margin:20px 0 0;font-size:13px;line-height:1.6;color:#7A716A">This page is private to you and stays open until ${esc(day(m.expiresAt))}. You can change your answer there until the studio accepts it, or simply reply to this email.</p>
    </div>
    <p style="margin:20px 0 0;text-align:center;font-size:12px;line-height:1.7;color:#7A716A">${esc(m.studio.name)}${contact.length ? `<br>${contact.map(esc).join(" · ")}` : ""}</p>
    <p style="margin:22px 0 0;text-align:center;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#7A716A">Sent with</p>
    <p style="margin:8px 0 0;text-align:center"><a href="https://presents.design" style="text-decoration:none"><img src="https://presents.design/email/presents-logo.png" alt="presents.design" width="126" height="29" style="display:inline-block;width:126px;height:29px;border:0"></a></p>
  </div></body></html>`;
  return { subject, text, html };
}
