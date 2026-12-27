import { Logo, LOGO_NAVY } from "@/components/logo";

export function AuthCard({ title, subtitle, children }: { title: string; subtitle?: React.ReactNode; children: React.ReactNode }) {
  return (
    <main className="min-h-screen grid place-items-center p-6 touch-lg">
      <div className="w-full max-w-[440px]">
        <div className="flex justify-center mb-6" style={{ color: LOGO_NAVY }}><Logo height={32} /></div>
        <div className="rounded-[24px] bg-surface border border-hairline shadow-card p-8">
          <h1 className="page-title">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-ink-secondary">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </main>
  );
}

export function Notice({ error, ok }: { error?: string; ok?: string }) {
  if (error) return <p className="notice mb-4" role="alert" data-flash="error">{error}</p>;
  if (ok) return <p className="notice notice-ok mb-4" role="status" data-flash="ok">{ok}</p>;
  return null;
}
