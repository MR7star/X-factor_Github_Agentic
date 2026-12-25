import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[0.71875rem] font-medium leading-none",
  {
    variants: {
      variant: {
        default: "border-primary/25 bg-primary/10 text-primary",
        neutral: "border-transparent bg-muted text-foreground",
        info: "border-transparent bg-muted text-foreground",
        success: "border-transparent bg-success/10 text-success",
        warning: "border-transparent bg-warning/8 text-warning",
        danger: "border-transparent bg-destructive/10 text-destructive",
        outline: "border-border text-foreground",
      },
    },
    defaultVariants: { variant: "default" },
  },
);
export type BadgeProps = HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>;
export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
