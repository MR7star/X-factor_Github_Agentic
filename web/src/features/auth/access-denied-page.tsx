import { Link } from "react-router";
import { ShieldX } from "lucide-react";
import { Button } from "@/components/ui/button";

export function AccessDeniedPage() {
  return (
    <section className="flex min-h-[55dvh] flex-col items-center justify-center gap-5 px-6 text-center">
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
    </section>
  );
}
