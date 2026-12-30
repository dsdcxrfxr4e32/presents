"use server";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { z } from "zod";
import { systemDb, schema } from "@/db";
import { DEFAULT_DOCUMENT_TAGS, DEFAULT_SELECTION_GROUPS, slugify } from "@/db/defaults";
import { UNSET_BRAND_COLOR } from "@/lib/brand";
import { ADDRESS_MAX, addressOf } from "@/lib/studio-address";
import { RESERVED_SUBDOMAINS, ROOT_DOMAIN } from "@/lib/hosts";
import { MODULES, DEFAULT_NOTIFICATION_EVENTS } from "@/lib/permissions";
import { issueOtp } from "@/lib/otp";
import { NEW_STUDIOS, NEW_STUDIOS_CLOSED } from "@/lib/features";
import { FREE_PLAN, INVITE_CLOSED, claimInvite, findInvite, stateOf } from "@/lib/studio-invites";

export type OnboardingState = { error?: string; values?: Record<string, string> };

const Input = z.object({
  companyName: z.string().trim().min(2, "Enter your studio's name.").max(120),
  slug: z.string().trim().toLowerCase().max(60).optional(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).catch("EUR"),
  fullName: z.string().trim().min(2, "Enter your name.").max(120),
  email: z.string().trim().toLowerCase().email("That email address doesn't look right."),
});

class InviteGone extends Error {}

const usable = (slug: string) => slug.length >= 2 && !RESERVED_SUBDOMAINS.has(slug);

/**
 * Starts a studio from three answers (founder, 23 Dec 2026: one screen, log in or sign up). The address comes from
 * the studio's name unless she typed her own; a name already in use gets a number, so nobody is stopped by it.
 * Logo, colour and contact details are set later in Settings.
 */
export async function createWorkspace(_prev: OnboardingState, form: FormData): Promise<OnboardingState> {
  const values = Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string")) as Record<string, string>;
  // An invitation opens the door for one studio, also while it is closed to everyone else (founder, 30 Dec 2026).
  const token = values.invite || null;
  if (token) {
    if (stateOf(await findInvite(token)) !== "open") return { error: INVITE_CLOSED, values };
  } else if (!NEW_STUDIOS) return { error: NEW_STUDIOS_CLOSED, values };
  const parsed = Input.safeParse(values);
  if (!parsed.success) return { error: parsed.error.issues[0].message, values };
  const d = parsed.data;
  const db = systemDb();
  const taken = async (slug: string) => (await db.select({ id: schema.firms.id }).from(schema.firms).where(eq(schema.firms.slug, slug)).limit(1)).length > 0;

  if ((await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, d.email)).limit(1)).length)
    return { error: "This email already has a studio. Sign in with it instead.", values };

  let slug: string;
  if (d.slug) {
    // Her own choice is hers to get right: say plainly what is wrong with it.
    slug = addressOf(d.slug);
    if (slug.length < 2) return { error: "The address needs at least 2 letters or digits.", values };
    if (RESERVED_SUBDOMAINS.has(slug)) return { error: `The address "${slug}" can't be used. Choose another.`, values };
    if (await taken(slug)) return { error: `${slug}.${ROOT_DOMAIN} belongs to another studio. Choose another address.`, values };
  } else {
    const base = usable(addressOf(d.companyName)) ? addressOf(d.companyName) : "studio";
    slug = base;
    for (let n = 2; (!usable(slug) || (await taken(slug))) && n < 60; n++) slug = `${base.slice(0, ADDRESS_MAX - 3)}-${n}`;
    if (await taken(slug)) slug = `${base.slice(0, ADDRESS_MAX - 7)}-${uuidv7().slice(-6)}`;
  }

  const firmId = uuidv7();
  try {
    await db.transaction(async (tx) => {
      await tx.insert(schema.firms).values({
        id: firmId, slug, name: d.companyName,
        brandPrimaryColor: UNSET_BRAND_COLOR, brandSecondaryColor: "#F4F4F5", brandAccentColor: "#2563EB",
        defaultCurrency: d.currency, onboardingCompletedAt: new Date(),
        ...(token ? { billingPlanModel: FREE_PLAN } : {}),
      });
      // Two people pressing at once with the same link: only the first gets a studio, the other's is rolled back.
      if (token && !(await claimInvite(tx, token, firmId))) throw new InviteGone();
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
    if (e instanceof InviteGone) return { error: INVITE_CLOSED, values };
    console.error("onboarding failed", e);
    return { error: "Your studio couldn't be started just now. Please try again.", values };
  }

  // The studio exists now; if the code email fails, the verify page says so and offers a resend.
  const sent = await issueOtp(d.email).then(() => true, (e) => { console.error("sign-in email failed", e); return false; });
  redirect(`/login/verify?email=${encodeURIComponent(d.email)}&new=1${token ? `&invite=${encodeURIComponent(token)}` : ""}${sent ? "" : "&error=send"}`);
}
