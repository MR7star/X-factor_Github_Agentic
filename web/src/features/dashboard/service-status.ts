import { ApiError } from "@/api/client";

export type StatusQuery = {
  isFetching: boolean;
  isSuccess: boolean;
  isError: boolean;
  error?: unknown;
};

export type OverallServiceStatus =
  "Ready" | "Degraded" | "Unreachable" | "Status check failed" | "Checking" | "Unknown";

function isNetworkFailure(error: unknown): boolean {
  return (
    error instanceof TypeError ||
    (error instanceof ApiError && (error.kind === "network" || error.kind === "timeout"))
  );
}

export function isDatabaseNotReady(query: StatusQuery): boolean {
  return query.isError && query.error instanceof ApiError && query.error.status === 503;
}

export function overallServiceStatus(
  health: StatusQuery,
  readiness: StatusQuery,
): OverallServiceStatus {
  if (readiness.isSuccess) return "Ready";
  if (isDatabaseNotReady(readiness)) return "Degraded";
  if (health.isFetching || readiness.isFetching) return "Checking";
  if (
    health.isError &&
    readiness.isError &&
    isNetworkFailure(health.error) &&
    isNetworkFailure(readiness.error)
  ) {
    return "Unreachable";
  }
  if (health.isError || readiness.isError) return "Status check failed";
  if (health.isSuccess) return "Checking";
  return "Unknown";
}

export function backendHealthLabel(query: StatusQuery): string {
  if (query.isSuccess) return "Reachable";
  if (!query.isError) return "Checking";
  return isNetworkFailure(query.error) ? "Unreachable" : "Status request failed";
}

export function databaseReadinessLabel(query: StatusQuery): string {
  if (query.isSuccess) return "Ready";
  if (!query.isError) return "Checking";
  return isDatabaseNotReady(query) ? "Not ready" : "Status unavailable";
}

export function serviceStatusDetail(status: OverallServiceStatus): string {
  switch (status) {
    case "Ready":
      return "The application and database readiness checks succeeded.";
    case "Degraded":
      return "The application responded, but the database readiness check returned unavailable.";
    case "Unreachable":
      return "The backend could not be reached by either status check.";
    case "Status check failed":
      return "A status check failed; application or database availability is not confirmed.";
    case "Checking":
      return "Checking backend and database readiness.";
    case "Unknown":
      return "Service status has not been checked.";
  }
}
