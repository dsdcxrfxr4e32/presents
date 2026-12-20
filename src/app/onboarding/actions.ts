"use server";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { put } from "@vercel/blob";
import { uuidv7 } from "uuidv7";
import { z } from "zod";
import { systemDb, schema } from "@/db";
import { DEFAULT_DOCUMENT_TAGS, DEFAULT_SELECTION_GROUPS, slugify } from "@/db/defaults";
import { RESERVED_SUBDOMAINS } from "@/lib/hosts";
import { MODULES, DEFAULT_NOTIFICATION_EVENTS } from "@/lib/permissions";
import { issueOtp } from "@/lib/otp";

export type OnboardingState = { error?: string; values?: Record<string, string> };

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Colours must be hex like #1A1A1A");
const optional = z.string().trim().max(300).optional().transform((v) => v || null);

const Input = z.object({
  companyName: z.string().trim().min(2, "Enter your studio name").max(120),
  slug: z.string().trim().toLowerCase().max(40).optional(),
  primary: hex, secondary: hex, accent: hex,
  phone: optional, contactEmail: optional, website: optional,
  address: z.string().trim().max(500).optional().transform((v) => v || null),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Currency must be a 3-letter code like EUR"),
  fullName: z.string().trim().min(2, "Enter your full name").max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid work email"),
});

export async function createWorkspace(_prev: OnboardingState, form: FormData): Promise<OnboardingState> {
  const values = Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string")) as Record<string, string>;
  const parsed = Input.safeParse(values);
  if (!parsed.success) return { error: parsed.error.issues[0].message, values };
  const d = parsed.data;

  const slug = slugify(d.slug || d.companyName).slice(0, 40);
  if (slug.length < 2) return { error: "Choose a web address of at least 2 letters", values };
  if (RESERVED_SUBDOMAINS.has(slug)) return { error: `“${slug}” is reserved. Choose another web address.`, values };

  const db = systemDb();
  if ((await db.select({ id: schema.firms.id }).from(schema.firms).where(eq(schema.firms.slug, slug)).limit(1)).length)
    return { error: `${slug}.presents.design is already taken. Choose another web address.`, values };
  if ((await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, d.email)).limit(1)).length)
    return { error: "This email already belongs to a studio. Each person signs in to one studio only.", values };

  const firmId = uuidv7();
  let logoUrl: string | null = null;
  const logo = form.get("logo");
  if (logo instanceof File && logo.size > 0) {
    if (!/^image\/(png|svg\+xml|webp|jpeg)$/.test(logo.type)) return { error: "Logo must be PNG, SVG, WebP or JPG", values };
    if (logo.size > 2 * 1024 * 1024) return { error: "Logo must be under 2 MB", values };
    const blob = await put(`firms/${firmId}/branding/${logo.name.replace(/[^\w.-]/g, "_")}`, logo, {
      access: "public", addRandomSuffix: true,
    });
    logoUrl = blob.url;
  }

  try {
    await db.transaction(async (tx) => {
      await tx.insert(schema.firms).values({
        id: firmId, slug, name: d.companyName, logoBlobUrl: logoUrl,
        brandPrimaryColor: d.primary.toUpperCase(), brandSecondaryColor: d.secondary.toUpperCase(),
        brandAccentColor: d.accent.toUpperCase(), contactPhone: d.phone, contactEmail: d.contactEmail,
        websiteUrl: d.website, officeAddress: d.address, defaultCurrency: d.currency,
        onboardingCompletedAt: new Date(),
      });
      await tx.insert(schema.selectionGroups).values(DEFAULT_SELECTION_GROUPS.map((name, i) => ({
        firmId, name, slug: slugify(name), isSystemDefault: true, sortOrder: i,
      })));
      await tx.insert(schema.documentTags).values(DEFAULT_DOCUMENT_TAGS.map((name) => ({
        firmId, name, slug: slugify(name), isSystemDefault: true,
      })));
      const [admin] = await tx.insert(schema.users).values({
        firmId, email: d.email, fullName: d.fullName, role: "admin", status: "active",
      }).returning({ id: schema.users.id });
      await tx.insert(schema.userModulePermissions).values(MODULES.map((module) => ({
        firmId, userId: admin.id, module, updatedBy: admin.id,
        canView: true, canCreate: true, canEdit: true, canDelete: true,
        canApprove: true, canSendExternal: true, canExport: true,
      })));
      await tx.insert(schema.notificationRules).values(DEFAULT_NOTIFICATION_EVENTS.map(([module, eventKey]) => ({
        firmId, module, eventKey, notifyInApp: true, notifyEmail: false, updatedBy: admin.id,
      })));
    });
  } catch (e) {
    console.error("onboarding failed", e);
    return { error: "Something went wrong creating your workspace. Please try again.", values };
  }

  // The studio exists now; if the code email fails, the verify page says so and offers a resend.
  const sent = await issueOtp(d.email).then(() => true, (e) => { console.error("sign-in email failed", e); return false; });
  redirect(`/login/verify?email=${encodeURIComponent(d.email)}${sent ? "" : "&error=send"}`);
}
