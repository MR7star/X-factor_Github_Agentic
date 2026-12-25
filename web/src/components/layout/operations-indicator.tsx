import { useQuery } from "@tanstack/react-query";
import { Activity } from "lucide-react";
import { apiRequest, publicStatusRequest } from "@/api/client";
import { queryKeys } from "@/api/query-keys";
import type { HealthResponse, ReadinessResponse, RuntimeInfoResponse } from "@/api/generated";
import type { AuthenticatedAccount } from "@/api/auth";
import { overallServiceStatus, serviceStatusDetail } from "@/features/dashboard/service-status";

/** Uses the same session-bound health keys as the dashboard, so React Query deduplicates requests. */
export function OperationsIndicator({
  sessionId,
}: {
  sessionId: AuthenticatedAccount["id"] | string;
}) {
  const health = useQuery({
    queryKey: queryKeys.authenticated(sessionId, "health"),
    queryFn: ({ signal }) => publicStatusRequest<HealthResponse>("/health", signal),
    staleTime: 15_000,
  });
  const ready = useQuery({
    queryKey: queryKeys.authenticated(sessionId, "health", "ready"),
    queryFn: ({ signal }) => publicStatusRequest<ReadinessResponse>("/health/ready", signal),
    retry: false,
    staleTime: 15_000,
  });
  const state = overallServiceStatus(health, ready);
  const detail = serviceStatusDetail(state);
  const runtime = useQuery({
    queryKey: queryKeys.authenticated(sessionId, "runtime"),
    queryFn: ({ signal }) => apiRequest<RuntimeInfoResponse>("/api/v1/runtime", { signal }),
    staleTime: 30_000,
    retry: false,
  });
  return (
    <span
      className="hidden items-center gap-2 px-1.5 py-1 text-xs text-muted-foreground sm:inline-flex"
      role="status"
      aria-label={`Application status: ${state}`}
      title={detail}
    >
      <Activity
        aria-hidden="true"
        className={state === "Ready" ? "size-3.5 text-success" : "size-3.5"}
      />
      {state}
      {runtime.data?.execution_mode && (
        <span className="border-l border-border pl-2 font-medium text-muted-foreground">
          {runtime.data.execution_mode}
        </span>
      )}
      <span className="sr-only">. {detail}</span>
    </span>
  );
}
