/** A studio's logo, or its name in spaced capitals, and its contact footer, as its clients and suppliers see them. */

import { Logo } from "@/components/logo";
import { forCaps } from "@/lib/caps";

export type Studio = {
  name: string; logoUrl: string | null; color: string | null;
  phone: string | null; email: string | null; website: string | null; address: string | null;
};

export function StudioMark({ studio, small = false }: { studio: Studio; small?: boolean }) {
  if (studio.logoUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={studio.logoUrl} alt={studio.name} data-studio-logo className={`${small ? "h-9" : "h-11 sm:h-14"} w-auto max-w-[240px] object-contain`} />;
  }
  return <span data-studio-logo className={`font-display uppercase ${small ? "text-[17px]" : "text-[19px] sm:text-[22px]"} tracking-[0.3em] leading-none`}>{forCaps(studio.name)}</span>;
}

export function StudioFooter({ studio, line = "Presented with" }: { studio: Studio; line?: string }) {
  const web = studio.website ? (/^https?:\/\//i.test(studio.website) ? studio.website : `https://${studio.website}`) : null;
  const webLabel = studio.website?.replace(/^https?:\/\//i, "").replace(/\/$/, "");
  return (
    <footer className="mx-auto max-w-[1180px] px-5 sm:px-10 pt-24 pb-10 text-center" data-studio-footer>
      <div className="mx-auto h-px max-w-[220px] bg-[var(--border-strong)]" />
      <div className="mt-10 flex justify-center"><StudioMark studio={studio} small /></div>
      <div className="mt-5 space-y-1.5 text-[14px] text-ink-secondary">
        {studio.address && <p className="whitespace-pre-line">{studio.address}</p>}
        <p className="flex flex-wrap justify-center gap-x-5 gap-y-1.5">
          {studio.phone && <a className="hover:text-ink num" href={`tel:${studio.phone.replace(/[^\d+]/g, "")}`}>{studio.phone}</a>}
          {studio.email && <a className="hover:text-ink" href={`mailto:${studio.email}`}>{studio.email}</a>}
          {web && <a className="hover:text-ink" href={web} target="_blank" rel="noopener noreferrer">{webLabel}</a>}
        </p>
      </div>
      <p className="mt-10 flex items-center justify-center gap-2.5 text-[12px] text-ink-muted" data-presented-with><span>{line}</span><Logo height={18} /></p>
    </footer>
  );
}
