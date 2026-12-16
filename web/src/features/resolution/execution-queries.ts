import { queryOptions } from "@tanstack/react-query";
import { queryKeys } from "@/api/query-keys";
import { getExecution, listRecentExecutions } from "./execution-api";
import { getVerificationHistory } from "./execution-evidence";
import { getExecutionTrace } from "./execution-trace";

const reads = { staleTime: 15_000, retry: false, refetchOnWindowFocus: false } as const;

export function executionQuery(sessionId: string, id: string) {
  return queryOptions({
    ...reads,
    queryKey: queryKeys.authenticated(sessionId, "executions", "detail", id),
    queryFn: ({ signal }) => getExecution(id, signal),
  });
}

export function recentExecutionsQuery(sessionId: string) {
  return queryOptions({
    ...reads,
    queryKey: queryKeys.authenticated(sessionId, "executions", "recent"),
    queryFn: ({ signal }) => listRecentExecutions(signal),
  });
}

export function executionTraceQuery(sessionId: string, id: string) {
  return queryOptions({
    ...reads,
    queryKey: queryKeys.authenticated(sessionId, "executions", "trace", id),
    queryFn: ({ signal }) => getExecutionTrace(id, signal),
  });
}

export function executionVerificationQuery(sessionId: string, id: string) {
  return queryOptions({
    ...reads,
    queryKey: queryKeys.authenticated(sessionId, "executions", "verification", id),
    queryFn: ({ signal }) => getVerificationHistory(id, signal),
  });
}
