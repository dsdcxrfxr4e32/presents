"use server";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { UNSET_BRAND_COLOR, isHexColor, readableOnWhiteText } from "@/lib/brand";
import { requireAdmin } from "@/lib/session";
import { storeImage } from "@/lib/storage";

const back = (q: string): never => redirect(`/app/settings/studio?${q}`);
const MAX_LOGO = 2 * 1024 * 1024;

/** Reads the file's first bytes, so a renamed file can't pass as an image. SVG is refused (it can carry scripts). */
function logoType(b: Uint8Array): { type: string; ext: string } | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { type: "image/png", ext: "png" };
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { type: "image/jpeg", ext: "jpg" };
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (b.length > 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { type: "image/webp", ext: "webp" };
  return null;
}

const optional = (max: number) => z.string().trim().max(max).transform((v) => v || null);

const Studio = z.object({
  name: z.string().trim().min(1).max(80),
  contactPhone: optional(40),
  contactEmail: z.string().trim().max(120).transform((v) => v || null).pipe(z.string().email().nullable()),
  websiteUrl: optional(200),
  officeAddress: optional(300),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  // "30", "32,5" or empty. Kept as a number of percent between 0 and 1000.
  markup: z.string().trim().max(12).transform((v) => v.replace("%", "").replace(",", ".").trim())
    .refine((v) => v === "" || (/^\d+(\.\d{1,2})?$/.test(v) && Number(v) <= 1000)).transform((v) => (v === "" ? null : Number(v).toFixed(2))),
});

/** The studio's name, logo, colour and contact details, as clients see them on new presentations (spec 4.7). */
export async function saveStudio(form: FormData) {
  const { firm } = await requireAdmin();
  const d = Studio.safeParse({
    name: form.get("name") ?? "", contactPhone: form.get("contactPhone") ?? "", contactEmail: form.get("contactEmail") ?? "",
    websiteUrl: form.get("websiteUrl") ?? "", officeAddress: form.get("officeAddress") ?? "", markup: form.get("markup") ?? "",
    currency: form.get("currency") ?? "",
  });
  if (!d.success) {
    const field = String(d.error.issues[0]?.path[0] ?? "");
    back(`error=${field === "contactEmail" ? "email" : field === "name" ? "name" : field === "markup" ? "markup" : field === "currency" ? "currency" : "details"}`);
  }
  const v = d.data!;

  let website: string | null = null;
  if (v.websiteUrl) {
    try {
      const u = new URL(/^https?:\/\//i.test(v.websiteUrl) ? v.websiteUrl : `https://${v.websiteUrl}`);
      if (!/^https?:$/.test(u.protocol) || !u.hostname.includes(".")) throw new Error("not a site");
      website = u.toString().replace(/\/$/, "");
    } catch {
      back("error=website");
    }
  }

  let color = UNSET_BRAND_COLOR;
  if (form.get("useColor") === "on") {
    const c = String(form.get("brandColor") ?? "");
    if (!isHexColor(c)) back("error=color");
    if (!readableOnWhiteText(c)) back("error=light");
    color = c.toUpperCase();
  }

  let logo: string | null | undefined;
  const file = form.get("logo");
  if (form.get("removeLogo") === "on") logo = null;
  else if (file instanceof File && file.size > 0) {
    if (file.size > MAX_LOGO) back("error=logo-size");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = logoType(bytes);
    if (!kind) back("error=logo-type");
    try {
      logo = await storeImage(`firms/${firm.id}/branding/logo.${kind!.ext}`, bytes, kind!.type);
    } catch (e) {
      console.error("studio: logo upload failed", e);
      back("error=logo-store");
    }
  }

  await withTenantContext(firm.id, (tx) => tx.update(schema.firms).set({
    name: v.name, contactPhone: v.contactPhone, contactEmail: v.contactEmail, websiteUrl: website, officeAddress: v.officeAddress,
    defaultMarkupPct: v.markup, defaultCurrency: v.currency, brandPrimaryColor: color, ...(logo !== undefined ? { logoBlobUrl: logo } : {}), updatedAt: new Date(),
  }).where(eq(schema.firms.id, firm.id)));
  back("ok=saved");
}
