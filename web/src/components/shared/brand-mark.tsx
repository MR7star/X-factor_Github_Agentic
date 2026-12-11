import { cn } from "@/lib/utils";

export function BrandMark({ className, label = true }: { className?: string; label?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-3", className)}>
      <svg aria-hidden="true" className="size-9 shrink-0" viewBox="0 0 40 40" fill="none">
        <path d="M7 8h9l17 24h-9L7 8Z" fill="currentColor" opacity=".95" />
        <path d="M33 8h-9L7 32h9L33 8Z" fill="currentColor" opacity=".48" />
        <path d="M16 8h8l8 11.3-4.5 6.3L16 8Z" fill="var(--brand-highlight)" />
      </svg>
      {label && <span className="text-base font-semibold tracking-tight">X-Factor</span>}
    </span>
  );
}
