import { Link } from "react-router";
import { ShieldX } from "lucide-react";
import { BrandMark } from "@/components/shared/brand-mark";
import { Button } from "@/components/ui/button";

export function AccessDeniedPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-5 px-6 text-center">
      <BrandMark />
      <div className="grid size-14 place-items-center rounded-2xl border border-border bg-card text-muted-foreground">
        <ShieldX aria-hidden="true" className="size-6" />
      </div>
      <div className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Access denied</h1>
        <p className="max-w-md text-muted-foreground">
          Your account does not have permission to view this area. Access is controlled by your
          account on the server.
        </p>
      </div>
      <Button asChild variant="secondary">
        <Link to="/">Return to your account</Link>
      </Button>
    </main>
  );
}
