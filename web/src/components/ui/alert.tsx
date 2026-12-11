import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type AlertProps = HTMLAttributes<HTMLDivElement> & { variant?: "default" | "destructive" };
export function Alert({ className, variant = "default", ...props }: AlertProps) {
  return (
    <div
      role="status"
      className={cn(
        "relative grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg border border-border bg-card p-4 text-card-foreground [&>svg]:mt-0.5 [&>svg]:size-4",
        variant === "destructive" &&
          "border-destructive/40 bg-destructive/5 text-destructive [&>svg]:text-destructive",
        className,
      )}
      {...props}
    />
  );
}
export function AlertTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("text-sm font-semibold leading-none", className)} {...props} />;
}
export function AlertDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <div
      className={cn("col-start-2 text-sm text-muted-foreground [&_p]:leading-relaxed", className)}
      {...props}
    />
  );
}
