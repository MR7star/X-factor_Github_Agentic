import type { AuthenticatedRole } from "@/api/auth";
import { activeNavigationFor, approvalsPath, ordersPath } from "@/components/layout/navigation";
import { safeInternalDestination } from "./safe-destination";

/** Preserve only implemented routes that the new account may open. */
export function loginDestination(from: unknown, role: AuthenticatedRole): string {
  const destination = safeInternalDestination(from);
  if (!destination) return "/";
  const pathname = new URL(destination, window.location.origin).pathname;
  const active = activeNavigationFor(role);
  if (active.some((entry) => entry.route === pathname)) return destination;
  if (
    /^\/enterprise\/orders\/[^/]+$/.test(pathname) &&
    active.some((entry) => entry.route === ordersPath)
  ) {
    return destination;
  }
  if (/^\/resolution\/order\/[^/]+$/.test(pathname) && role === "CUSTOMER") return destination;
  if (/^\/resolution\/executions\/[^/]+$/.test(pathname)) return destination;
  if (
    /^\/approvals\/[^/]+$/.test(pathname) &&
    active.some((entry) => entry.route === approvalsPath)
  ) {
    return destination;
  }
  return "/";
}
