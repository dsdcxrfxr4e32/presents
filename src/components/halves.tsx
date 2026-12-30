import { Logo, LOGO_INK } from "@/components/logo";

/** The public page in two halves: the motto large on beige at the left, what the visitor came to do at the right. */
export function Halves({ foot, children }: { foot?: React.ReactNode; children: React.ReactNode }) {
  return (
    <main className="min-h-screen grid lg:grid-cols-[1.15fr_1fr] touch-lg" data-front>
      <div className="flex flex-col justify-between gap-12 px-6 py-10 sm:px-12 lg:px-[72px] lg:py-14 bg-[light-dark(#EFE9DF,#231D18)]">
        <div style={{ color: LOGO_INK }}><Logo height={34} /></div>
        <div>
          <h1 className="font-display text-ink text-[44px] sm:text-[60px] xl:text-[76px] leading-[1.02] max-w-[620px]">Interior designed for Interior Designers</h1>
          <p className="mt-5 lg:mt-[26px] font-display text-[21px] sm:text-[27px] leading-[1.3] text-ink-secondary max-w-[540px]">
            From inspiration to presentation, from suppliers to clients, and everything in between.
          </p>
        </div>
        <div className="hidden lg:block">{foot}</div>
      </div>
      <div className="grid place-items-center px-6 py-12 sm:px-12 lg:p-14">{children}</div>
    </main>
  );
}
