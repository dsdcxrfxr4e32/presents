"use client";

/** An Excel download, with the reader's time zone so dates in the file match their calendar. */
export function ExportLink({ href }: { href: string }) {
  return (
    <a
      href={href}
      className="btn-quiet"
      data-export
      onClick={(e) => {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (!tz) return;
        const url = new URL(href, window.location.origin);
        url.searchParams.set("tz", tz);
        e.currentTarget.href = `${url.pathname}${url.search}`;
      }}
    >
      Download Excel
    </a>
  );
}
