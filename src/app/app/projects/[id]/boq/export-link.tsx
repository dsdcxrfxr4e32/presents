"use client";

/** The Excel download, with the reader's time zone so dates in the file match their calendar. */
export function ExportLink({ href }: { href: string }) {
  return (
    <a
      href={href}
      className="btn-quiet"
      data-export
      onClick={(e) => {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (tz) e.currentTarget.href = `${href}?tz=${encodeURIComponent(tz)}`;
      }}
    >
      Download Excel
    </a>
  );
}
