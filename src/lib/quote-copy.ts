import "server-only";
import { eq } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import { sendEmail } from "./email";
import { FINISH } from "./quote-labels";
import { quoteCopyPdf, type QuoteCopy } from "./quote-pdf";
import { loadSupplierView, type RfqToken } from "./quotes";
import { requestName, requestNo } from "./request-name";

/**
 * The supplier's proof of what they sent (founder, 28 Dec 2026): the saved answer as a PDF, for the download on
 * their page and for the confirmation email. Null while they have not answered.
 */
export async function supplierCopy(r: RfqToken): Promise<{ data: QuoteCopy; pdf: Uint8Array; fileName: string } | null> {
  const v = await loadSupplierView(r);
  if (!v.draft || !v.answeredAt) return null;
  const d = v.draft, at = new Date(v.answeredAt);
  const data: QuoteCopy = {
    studio: v.studio.name, supplier: v.supplier?.name ?? "Supplier", requestNumber: requestNo(r.number), projectCode: v.projectCode,
    reference: d.reference || null, validUntil: d.validUntil || null, currency: d.currency, fileName: d.fileName, notes: d.notes || null,
    submittedOn: `${at.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}, ${at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC`,
    lines: v.items.map((it) => {
      const l = d.lines[it.id];
      return {
        title: it.title, sku: it.sku ?? null, quantity: String(it.quantity), price: l?.price ? l.price : null, lead: l?.lead || null,
        availability: l?.price && l.finish ? FINISH[l.finish].label : null, note: l?.note || null,
      };
    }),
  };
  return { data, pdf: await quoteCopyPdf(data), fileName: `Quotation ${requestName(r.number)}.pdf`.replace(/[^\w .-]/g, "") };
}

/** The confirmation with the PDF, to the address the request was emailed to; a link shared another way has the download. Never throws. */
export async function sendSupplierCopy(r: RfqToken, changed: boolean) {
  try {
    const to = await withTenantContext(r.firmId, async (tx) =>
      (await tx.select({ to: schema.rfqs.recipientEmail }).from(schema.rfqs).where(eq(schema.rfqs.id, r.id)).limit(1))[0]?.to ?? null);
    if (!to) return;
    const copy = await supplierCopy(r);
    if (!copy) return;
    const { data } = copy, priced = data.lines.filter((l) => l.price != null).length;
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const first = changed ? `Your changes to the quotation for ${data.studio} were received.` : `Your quotation for ${data.studio} was received.`;
    const facts = `Request ${data.requestNumber}${data.reference ? `, your reference ${data.reference}` : ""}. ${priced} of ${data.lines.length} products priced. Submitted ${data.submittedOn}.`;
    const last = "The attached PDF holds everything you entered. Keep it as your record.";
    await sendEmail({
      to, fromName: data.studio, subject: `${changed ? "Quotation updated" : "Quotation received"}: Request ${data.requestNumber}`,
      text: `${first}\n\n${facts}\n\n${last}\n\nSent with presents.design`,
      html: `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#2A2522;max-width:560px">
<p style="font-size:20px;margin:0 0 12px">${esc(first)}</p><p style="margin:0 0 12px;color:#5F564E">${esc(facts)}</p><p style="margin:0 0 24px">${esc(last)}</p>
<p style="margin:0;font-size:12px;color:#7A716A">Sent with</p><a href="https://presents.design"><img src="https://presents.design/email/presents-logo.png" width="126" height="29" alt="presents.design" style="display:block;margin-top:6px;border:0"></a></div>`,
      attachments: [{ filename: copy.fileName, content: Buffer.from(copy.pdf).toString("base64") }],
    });
  } catch (e) {
    console.error("supplier copy email failed", r.id, e instanceof Error ? e.message : e);
  }
}
