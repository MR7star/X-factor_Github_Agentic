import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export const Sheet = DialogPrimitive.Root;
export const SheetTrigger = DialogPrimitive.Trigger;
export function SheetContent({
  className,
  children,
  side = "right",
  closeClassName,
  ...props
}: ComponentProps<typeof DialogPrimitive.Content> & {
  side?: "left" | "right" | "top" | "bottom";
  closeClassName?: string;
}) {
  const placement = {
    left: "inset-y-0 left-0 h-full w-[min(22rem,90vw)]",
    right: "inset-y-0 right-0 h-full w-[min(22rem,90vw)]",
    top: "inset-x-0 top-0 max-h-[85dvh]",
    bottom: "inset-x-0 bottom-0 max-h-[85dvh]",
  }[side];
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/40 motion-safe:data-[state=open]:animate-[reveal_140ms_ease-out]" />
      <DialogPrimitive.Content
        className={cn(
          "fixed z-50 overflow-auto border border-border bg-popover p-6 text-popover-foreground shadow-overlay focus:outline-none",
          placement,
          className,
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close
          aria-label="Close panel"
          className={cn(
            "absolute right-4 top-4 rounded p-1 text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            closeClassName,
          )}
        >
          <X aria-hidden="true" className="size-4" />
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
export const SheetHeader = DialogHeader;
export const SheetTitle = DialogTitle;
export const SheetDescription = DialogDescription;
