export function AuthCard({ title, subtitle, children }: { title: string; subtitle?: React.ReactNode; children: React.ReactNode }) {
  return (
    <main className="min-h-screen grid place-items-center p-6">
      <div className="w-full max-w-[440px]">
        <p className="font-mono text-[11px] tracking-[0.14em] text-ink-muted mb-4 text-center">PRESENTS.DESIGN</p>
        <div className="rounded-[18px] bg-surface border border-hairline shadow-card p-8">
          <h1 className="text-[22px] font-semibold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-ink-secondary">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </main>
  );
}

export function Notice({ error, ok }: { error?: string; ok?: string }) {
  if (error) return <p className="notice mb-4">{error}</p>;
  if (ok) return <p className="notice notice-ok mb-4">{ok}</p>;
  return null;
}
