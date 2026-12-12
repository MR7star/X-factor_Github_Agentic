import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function PageContainer({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn("mx-auto w-full max-w-[86rem] px-5 py-8 sm:px-8 lg:px-10 lg:py-10", className)}
    >
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  section,
}: {
  title: string;
  description: string;
  section: string;
}) {
  return (
    <header className="mb-7 space-y-2.5">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">{section}</p>
      <h1 className="text-3xl font-semibold tracking-tight sm:text-[2.15rem]">{title}</h1>
      <p className="max-w-2xl text-sm leading-6 text-muted-foreground">{description}</p>
    </header>
  );
}
