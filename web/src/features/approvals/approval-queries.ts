import { queryOptions } from "@tanstack/react-query";
import { queryKeys } from "@/api/query-keys";
import { getApproval, getCustomerApproval, listApprovals } from "./approval-api";

const reads = { staleTime: 10_000, retry: false, refetchOnWindowFocus: false } as const;

export function approvalQueueQuery(sessionId: string) {
  return queryOptions({
    ...reads,
    queryKey: queryKeys.authenticated(sessionId, "approvals", "queue"),
    queryFn: ({ signal }) => listApprovals(signal),
  });
}

export function approvalDetailQuery(sessionId: string, id: string) {
  return queryOptions({
    ...reads,
    queryKey: queryKeys.authenticated(sessionId, "approvals", "detail", id),
    queryFn: ({ signal }) => getApproval(id, signal),
  });
}

export function customerApprovalQuery(sessionId: string, executionId: string) {
  return queryOptions({
    ...reads,
    queryKey: queryKeys.authenticated(sessionId, "executions", "approval", executionId),
    queryFn: ({ signal }) => getCustomerApproval(executionId, signal),
  });
}
