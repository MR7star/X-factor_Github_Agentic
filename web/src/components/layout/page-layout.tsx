import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export function PageContainer({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("workspace-frame workspace-page min-w-0 py-6 sm:py-8", className)}>
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  section,
  actions,
}: {
  title: string;
  description: string;
  section: string;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-7 flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
      <div className="grid min-w-0 flex-[1_1_20rem] gap-1.5">
        <p className="sr-only">{section}</p>
        <h1 className="text-[1.625rem] leading-tight font-semibold tracking-[-0.045em] wrap-anywhere sm:text-[1.875rem]">
          {title}
        </h1>
        <p className="max-w-[78ch] text-sm leading-[1.55] text-muted-foreground">{description}</p>
      </div>
      {actions && <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function PageSection({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className={className}>
      <header className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-[1_1_16rem]">
          <h2 id={titleId} className="text-[0.975rem] font-semibold tracking-tight">
            {title}
          </h2>
          {description && (
            <p className="mt-1 text-sm leading-6 text-muted-foreground">{description}</p>
          )}
        </div>
        {actions && <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
    </section>
  );
}
