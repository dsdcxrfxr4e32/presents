"use client";

import { useState } from "react";

/** Logo picker with a preview of the new file before it is saved. */
export function LogoField({ current }: { current: string | null }) {
  const [preview, setPreview] = useState<string | null>(null);
  const [remove, setRemove] = useState(false);
  const shown = remove ? null : preview ?? current;
  return (
    <div>
      <span className="field-label">Logo</span>
      <div className="flex items-center gap-4">
        <div className="h-20 w-40 shrink-0 rounded-[14px] bg-matte border border-hairline grid place-items-center overflow-hidden">
          {shown
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={shown} alt="Your logo" className="max-h-16 max-w-[136px] object-contain" />
            : <span className="text-xs text-ink-muted">No logo yet</span>}
        </div>
        <div className="space-y-2 min-w-0">
          <input type="file" name="logo" accept="image/png,image/jpeg,image/webp" className="block text-sm text-ink-secondary file:mr-3 file:cursor-pointer file:rounded-[10px] file:border file:border-solid file:border-[var(--border-strong)] file:bg-surface file:px-3 file:py-1.5 file:text-[13px] file:font-medium file:text-ink hover:file:bg-hover"
            onChange={(e) => {
              const f = e.target.files?.[0];
              setRemove(false);
              setPreview((old) => { if (old) URL.revokeObjectURL(old); return f ? URL.createObjectURL(f) : null; });
            }} />
          <p className="text-xs text-ink-muted">PNG, JPEG or WebP, up to 2 MB. A wide logo on a clear background looks best. Without one, clients see your studio name in capitals.</p>
          {current && (
            <label className="flex items-center gap-2 text-xs text-ink-secondary">
              <input type="checkbox" name="removeLogo" checked={remove} onChange={(e) => setRemove(e.target.checked)} className="h-3.5 w-3.5" /> Remove the logo
            </label>
          )}
        </div>
      </div>
    </div>
  );
}
