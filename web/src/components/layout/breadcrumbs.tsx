import { ChevronRight } from "lucide-react";
import { Link, useMatches } from "react-router";
import { useAuth } from "@/features/auth/auth-context";
import { cn } from "@/lib/utils";
import { navigationFor } from "./navigation";

export type BreadcrumbHandle = {
  breadcrumb: string;
  destination?: string;
  roleBreadcrumbs?: Partial<Record<"CUSTOMER" | "APPROVER" | "ADMIN", string>>;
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
  const { state } = useAuth();
  const crumbs = useMatches().flatMap(({ id, handle }) =>
    isBreadcrumb(handle) ? [{ id, ...handle }] : [],
  );
  const roleOverview =
    state.status === "authenticated"
      ? navigationFor(state.account.role).find((entry) => entry.id === "overview")?.breadcrumb
      : undefined;
  const displayCrumbs =
    crumbs[0]?.destination === "/" && roleOverview
      ? [{ ...crumbs[0], breadcrumb: roleOverview }, ...crumbs.slice(1)]
      : crumbs;
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-2 text-xs sm:text-sm">
        {displayCrumbs.map(({ id, breadcrumb, destination, roleBreadcrumbs }, index) => {
          const current = index === displayCrumbs.length - 1;
          const label =
            state.status === "authenticated"
              ? (roleBreadcrumbs?.[state.account.role] ?? breadcrumb)
              : breadcrumb;
          return (
            <li
              key={id}
              className={cn(
                "min-w-0 items-center gap-2",
                current ? "flex sm:shrink-[0.5]" : "hidden sm:flex",
              )}
            >
              {index > 0 && (
                <ChevronRight
                  aria-hidden="true"
                  className="hidden size-3 shrink-0 text-muted-foreground sm:block"
                />
              )}
              {current || !destination ? (
                <span aria-current={current ? "page" : undefined} className="truncate font-medium">
                  {label}
                </span>
              ) : (
                <Link
                  to={destination}
                  className="truncate rounded text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2"
                >
                  {label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
