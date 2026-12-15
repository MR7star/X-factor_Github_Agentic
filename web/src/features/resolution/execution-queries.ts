import { queryOptions } from "@tanstack/react-query";
import { queryKeys } from "@/api/query-keys";
import { getExecution, listRecentExecutions } from "./execution-api";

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
