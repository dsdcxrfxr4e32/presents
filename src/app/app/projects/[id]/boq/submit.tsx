"use client";
import { useFormStatus } from "react-dom";

/** A form's submit button that says what it is doing while the change saves, and can't be pressed twice meanwhile. */
export function Submit({ children, busy, className = "btn-quiet", disabled = false, name, value }: {
  children: React.ReactNode; busy: string; className?: string; disabled?: boolean; name?: string; value?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button className={className} disabled={disabled || pending} name={name} value={value} aria-busy={pending || undefined}>
      {pending ? busy : children}
    </button>
  );
}
