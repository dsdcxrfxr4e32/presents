import { eq } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import { Notice } from "@/components/auth-card";
import { SettingsTabs } from "@/components/settings-tabs";
import { UNSET_BRAND_COLOR } from "@/lib/brand";
import { ROOT_DOMAIN } from "@/lib/hosts";
import { requireAdmin } from "@/lib/session";
import { saveStudio } from "./actions";
import { LogoField } from "./logo-field";

export const metadata = { title: "Studio settings · presents.design" };

const ERR: Record<string, string> = {
  name: "Give the studio a name of up to 80 characters.",
  email: "That email address doesn't look right.",
  currency: "The currency is three letters, such as EUR, GBP or USD.",
  website: "That website address doesn't look right. Try something like yourstudio.com.",
  details: "One of the details is too long. Shorten it and save again.",
  markup: "Type the usual percentage as a number between 0 and 1000, such as 30 or 32,5.",
  color: "Pick a colour with the colour picker.",
  light: "That colour is too light for white button text. Pick a darker shade.",
  "logo-size": "The logo must be 2 MB or smaller.",
  "logo-type": "The logo must be a PNG, JPEG or WebP image.",
  "logo-store": "The logo couldn't be saved. Try again in a moment.",
};

export default async function StudioSettingsPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const { error, ok } = await searchParams;
  const { firm } = await requireAdmin();
  const [f] = await withTenantContext(firm.id, (tx) => tx.select().from(schema.firms).where(eq(schema.firms.id, firm.id)).limit(1));
  const hasColor = f.brandPrimaryColor.toUpperCase() !== UNSET_BRAND_COLOR;

  return (
    <div className="max-w-[1040px] mx-auto space-y-6">
      <div>
        <h1 className="page-title">Settings</h1>
        <p className="text-sm text-ink-secondary mt-1">How your studio appears to clients, and who works in it.</p>
      </div>
      <SettingsTabs current="studio" />
      <Notice error={error ? ERR[error] ?? "Something went wrong." : undefined} ok={ok === "saved" ? "Studio details saved. New client links use them from now on." : undefined} />

      <form action={saveStudio} className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-start">
        <section className="rounded-[24px] bg-surface border border-hairline shadow-card p-6 space-y-5">
          <div>
            <h2 className="section-title">Your studio</h2>
            <p className="text-xs text-ink-muted mt-1">Clients see these on every client link you send. Client links already sent keep the details they were made with.</p>
          </div>
          <label className="block"><span className="field-label">Studio name</span>
            <input className="input" name="name" defaultValue={f.name} required maxLength={80} />
          </label>
          <LogoField current={f.logoBlobUrl} />
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block"><span className="field-label">Phone</span>
              <input className="input" name="contactPhone" defaultValue={f.contactPhone ?? ""} maxLength={40} inputMode="tel" placeholder="+30 210 000 0000" />
            </label>
            <label className="block"><span className="field-label">Email for clients</span>
              <input className="input" type="email" name="contactEmail" defaultValue={f.contactEmail ?? ""} maxLength={120} placeholder="hello@yourstudio.com" />
            </label>
          </div>
          <label className="block"><span className="field-label">Website</span>
            <input className="input" name="websiteUrl" defaultValue={f.websiteUrl ?? ""} maxLength={200} placeholder="yourstudio.com" />
          </label>
          <label className="block"><span className="field-label">Office address</span>
            <textarea className="input" name="officeAddress" defaultValue={f.officeAddress ?? ""} maxLength={300} rows={3} placeholder={"Street and number\nPostcode, City"} />
          </label>
          <label className="block"><span className="field-label">Currency you price in</span>
            <span className="inline-block w-[110px]"><input className="input num uppercase" name="currency" defaultValue={f.defaultCurrency} required maxLength={3} pattern="[A-Za-z]{3}" /></span>
            <span className="block text-xs text-ink-muted mt-1.5">Three letters, such as EUR, GBP or USD. New projects and products start in it; each one can still use another.</span>
          </label>
          <label className="block"><span className="field-label">Usual percentage on top of supplier prices</span>
            <span className="flex items-center gap-2">
              <span className="inline-block w-[110px]"><input className="input num text-right" name="markup" inputMode="decimal" maxLength={12} placeholder="30"
                defaultValue={f.defaultMarkupPct ? String(Number(f.defaultMarkupPct)) : ""} /></span>
              <span className="text-sm text-ink-secondary">%</span>
            </span>
            <span className="block text-xs text-ink-muted mt-1.5">Offered first whenever someone sets a client&apos;s price in a project. Each product can still take another percentage, the retail price or a typed amount. Clients never see it.</span>
          </label>
          <div className="rounded-[14px] border border-hairline p-4">
            <label className="flex items-center gap-2.5 text-sm">
              <input type="checkbox" name="useColor" defaultChecked={hasColor} className="h-4 w-4 accent-[var(--ink-primary)]" />
              Use my brand colour on client pages
            </label>
            <div className="mt-3 flex items-center gap-3">
              <input type="color" name="brandColor" defaultValue={hasColor ? f.brandPrimaryColor : "#2D251F"} aria-label="Brand colour"
                className="h-10 w-14 rounded-[8px] border border-strong bg-surface p-1" />
              <p className="text-xs text-ink-muted">It colours the buttons and a thin line across the top of the page. Pick a shade dark enough for white text.</p>
            </div>
          </div>
          <div className="pt-1 flex justify-end"><button className="btn-primary">Save studio details</button></div>
        </section>

        <aside className="rounded-[24px] bg-surface border border-hairline shadow-card p-6">
          <p className="eyebrow">Your client links</p>
          <p className="mt-2 text-sm text-ink-secondary">Every client link opens on your studio&apos;s own address:</p>
          <p className="mt-2 font-mono text-[13px] break-all">{f.slug}.{ROOT_DOMAIN}/p/…</p>
          <p className="mt-4 text-xs text-ink-muted">The address comes from your studio&apos;s sign-up and stays the same, so links you have already sent keep working.</p>
        </aside>
      </form>
    </div>
  );
}
