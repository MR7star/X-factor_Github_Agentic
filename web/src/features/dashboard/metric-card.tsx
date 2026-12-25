import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router";

export function MetricCard({
  label,
  value,
  hint,
  loading,
  error,
  destination,
}: {
  label: string;
  value?: number;
  hint: string;
  loading: boolean;
  error?: boolean;
  destination?: { route: string; label: string };
}) {
  return (
    <article
      className="group relative grid min-w-0 content-start gap-2 px-4 py-4 transition-colors has-[a]:hover:bg-accent/60 has-focus-visible:bg-muted @lg:px-5 @lg:py-5"
      aria-label={`${label} metric`}
    >
      <p className="pe-5 text-[0.8125rem] font-medium leading-5 text-muted-foreground">{label}</p>
      {loading ? (
        <div
          className="h-8 w-12 animate-pulse rounded bg-muted motion-reduce:animate-none"
          aria-label={`Loading ${label}`}
          role="status"
        />
      ) : (
        <p className="text-3xl leading-9 font-medium tracking-[-0.05em] tabular-nums">
          {error || value === undefined ? "—" : value}
        </p>
      )}
      <p className="sr-only">{error ? "Count unavailable" : hint}</p>
      {destination && (
        <Link
          to={destination.route}
          title={destination.label}
          className="absolute inset-0 rounded-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          <span className="sr-only">{destination.label}</span>
          <ArrowUpRight
            aria-hidden="true"
            className="absolute top-4 right-3 size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 @lg:top-5 @lg:right-4"
          />
        </Link>
      )}
    </article>
  );
}
