import { cn } from "@/lib/utils";

export function BrandMark({ className, label = true }: { className?: string; label?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-3", className)}>
      <svg aria-hidden="true" className="size-9 shrink-0" viewBox="0 0 40 40" fill="none">
        <path
          fill="currentColor"
          d="M2 5h8l22 30h-8zM13 5h4l22 30h-4zM2 35l11-15 5 6.5L12 35zM23 10l4-5h11l-10 13z"
        />
      </svg>
      {label && <span className="text-base font-semibold tracking-tight">X-Factor</span>}
    </span>
  );
}
