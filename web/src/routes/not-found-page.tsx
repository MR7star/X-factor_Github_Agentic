import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { BrandMark } from "@/components/shared/brand-mark";

export function NotFoundPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-5 px-6 text-center">
      <BrandMark />
      <p className="font-mono text-sm text-muted-foreground">404 · Page not found</p>
      <h1 className="text-3xl font-semibold">This page is not available</h1>
      <p className="max-w-md text-muted-foreground">
        The address may be incorrect, or this area may not be part of the current foundation.
      </p>
      <Button asChild variant="secondary">
        <Link to="/">Return to start</Link>
      </Button>
    </main>
  );
}
