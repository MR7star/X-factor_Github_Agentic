import { ChevronRight } from "lucide-react";
import { Link, useMatches } from "react-router";

export type BreadcrumbHandle = {
  breadcrumb: string;
  destination?: string;
};

function isBreadcrumb(handle: unknown): handle is BreadcrumbHandle {
  return (
    typeof handle === "object" &&
    handle !== null &&
    "breadcrumb" in handle &&
    typeof handle.breadcrumb === "string"
  );
}

export function Breadcrumbs() {
  const crumbs = useMatches().flatMap(({ id, handle }) =>
    isBreadcrumb(handle) ? [{ id, ...handle }] : [],
  );
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1.5 text-sm">
        {crumbs.map(({ id, breadcrumb, destination }, index) => {
          const current = index === crumbs.length - 1;
          return (
            <li key={id} className="flex min-w-0 items-center gap-1.5">
              {index > 0 && (
                <ChevronRight
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
              )}
              {current || !destination ? (
                <span aria-current={current ? "page" : undefined} className="truncate font-medium">
                  {breadcrumb}
                </span>
              ) : (
                <Link
                  to={destination}
                  className="truncate rounded text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2"
                >
                  {breadcrumb}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
