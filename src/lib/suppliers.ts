import { z } from "zod";

/** Supplier details as typed in the workspace (spec 2.4.1). Empty fields become null. */
const text = (max: number) => z.string().trim().max(max).transform((v) => v || null);

export const SupplierInput = z.object({
  name: z.string().trim().min(1).max(120),
  websiteUrl: text(300),
  contactName: text(120),
  contactPhone: text(40),
  contactEmail: z.string().trim().toLowerCase().max(160).transform((v) => v || null).pipe(z.string().email().nullable()),
  notes: text(2000),
});
export type SupplierFields = z.output<typeof SupplierInput>;

export function readSupplierForm(form: FormData) {
  const get = (k: string) => String(form.get(k) ?? "");
  const d = SupplierInput.safeParse({
    name: get("name"), websiteUrl: get("websiteUrl"), contactName: get("contactName"),
    contactPhone: get("contactPhone"), contactEmail: get("contactEmail"), notes: get("notes"),
  });
  if (!d.success) {
    const f = String(d.error.issues[0]?.path[0] ?? "");
    return { error: f === "name" ? "name" : f === "contactEmail" ? "email" : "details" } as const;
  }
  const website = normalizeWebsite(d.data.websiteUrl);
  if (website === undefined) return { error: "website" } as const;
  return { data: { ...d.data, websiteUrl: website } } as const;
}

/** "shop.example" or "https://shop.example/" -> "https://shop.example". Undefined when it isn't a web address. */
export function normalizeWebsite(v: string | null): string | null | undefined {
  if (!v) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes(".")) return undefined;
    return u.toString().replace(/\/$/, "");
  } catch {
    return undefined;
  }
}

export const SUPPLIER_ERRORS: Record<string, string> = {
  name: "Give the supplier a name of up to 120 characters.",
  email: "That email address doesn't look right.",
  website: "That website address doesn't look right. Try something like supplier.com.",
  details: "One of the details is too long. Shorten it and save again.",
  duplicate: "There is already a supplier with that name.",
  permission: "You don't have permission to change suppliers. Ask your admin.",
  missing: "That supplier no longer exists.",
};
