import type { LucideIcon } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";

export function MetricCard({
  label,
  value,
  hint,
  icon: Icon,
  loading,
  error,
  destination,
}: {
  label: string;
  value?: number;
  hint: string;
  icon: LucideIcon;
  loading: boolean;
  error?: boolean;
  destination?: { route: string; label: string };
}) {
  return (
    <article
      className="min-w-0 rounded-lg border border-border bg-card p-3.5 shadow-card sm:p-4"
      aria-label={`${label} metric`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        <Icon aria-hidden="true" className="size-4 shrink-0 text-primary" />
      </div>
      {loading ? (
        <div
          className="mt-4 h-9 w-16 animate-pulse rounded bg-muted motion-reduce:animate-none"
          aria-label={`Loading ${label}`}
          role="status"
        />
      ) : (
        <p className="mt-2 text-2xl font-semibold tabular-nums">
          {error || value === undefined ? "—" : value}
        </p>
      )}
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        {error ? "Count unavailable" : hint}
      </p>
      {destination && (
        <Button asChild variant="link" className="mt-2 whitespace-normal text-left text-xs">
          <Link to={destination.route}>{destination.label}</Link>
        </Button>
      )}
    </article>
  );
}
