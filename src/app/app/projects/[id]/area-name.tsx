"use client";

/**
 * An area's name on the project's page. It saves by itself, on Enter or when she leaves the field, so the card needs
 * no "Save" button on every line (founder, 27 Dec 2026). An emptied field goes back to the name it had.
 */
export function AreaName({ name }: { name: string }) {
  return (
    <input className="input h-9 flex-1" name="name" defaultValue={name} aria-label="Area name" required maxLength={120}
      onBlur={(e) => {
        const v = e.currentTarget.value.trim();
        if (!v) { e.currentTarget.value = name; return; }
        if (v !== name) e.currentTarget.form?.requestSubmit();
      }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.currentTarget.value = name; e.currentTarget.blur(); } }} />
  );
}
