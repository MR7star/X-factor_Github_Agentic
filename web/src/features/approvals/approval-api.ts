import { ApiError, apiRequest } from "@/api/client";
import type {
  ApprovalDecisionView,
  ApprovalQueueView,
  ExecutionApprovalView,
  ExecutionView,
} from "@/api/generated";
import { isExecutionId } from "@/features/resolution/execution-api";
import { reasonLength } from "./approval-format";

export type ApprovalRecord = ApprovalQueueView;
export type ApprovalDecision = ApprovalDecisionView;
export type CustomerApproval = ExecutionApprovalView;

const invalid = () =>
  new ApiError("invalid_response", "The approval service returned an invalid response.");
const timestamp = (value: unknown) =>
  typeof value === "string" && Number.isFinite(Date.parse(value));
const nullableTimestamp = (value: unknown) => value === null || timestamp(value);
const nullableString = (value: unknown) => value === null || typeof value === "string";

function payload(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  if (!isExecutionId(String(row.resource_id))) return false;
  if (row.operation === "process_refund")
    return typeof row.amount === "string" && /^(0|[1-9][0-9]*)\.[0-9]{2}$/.test(row.amount);
  if (row.operation === "process_replacement")
    return (
      typeof row.quantity === "number" && Number.isSafeInteger(row.quantity) && row.quantity > 0
    );
  return false;
}

export function parseApproval(value: unknown): ApprovalRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  const row = value as Record<string, unknown>;
  if (
    ![row.approval_id, row.execution_id, row.customer_id].every(
      (id) => typeof id === "string" && isExecutionId(id),
    ) ||
    (row.operation !== "process_refund" && row.operation !== "process_replacement") ||
    !payload(row.payload) ||
    (row.payload as Record<string, unknown>).operation !== row.operation ||
    typeof row.status !== "string" ||
    !timestamp(row.created_at) ||
    !timestamp(row.expires_at) ||
    !nullableTimestamp(row.decision_at) ||
    !nullableString(row.approver_id) ||
    !nullableString(row.decision_reason) ||
    !Array.isArray(row.policy_evidence_references)
  )
    throw invalid();
  return value as ApprovalRecord;
}

export function parseDecision(value: unknown): ApprovalDecision {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  const row = value as Record<string, unknown>;
  const queueShape = {
    ...row,
    approver_id: row.trusted_approver_id,
    policy_evidence_references: row.policy_evidence_refs,
  };
  parseApproval(queueShape);
  if (!nullableTimestamp(row.consumed_at) || !nullableString(row.consumption_reference))
    throw invalid();
  return value as ApprovalDecision;
}

export function parseCustomerApproval(value: unknown): CustomerApproval {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  const row = value as Record<string, unknown>;
  if (
    (row.approval_id !== null &&
      (typeof row.approval_id !== "string" || !isExecutionId(row.approval_id))) ||
    !nullableString(row.status) ||
    !nullableTimestamp(row.expires_at)
  )
    throw invalid();
  return value as CustomerApproval;
}

export async function listApprovals(signal?: AbortSignal): Promise<ApprovalRecord[]> {
  const value = await apiRequest<unknown>("/api/v1/approvals", { signal });
  if (!Array.isArray(value)) throw invalid();
  return value.map(parseApproval);
}

export async function getApproval(id: string, signal?: AbortSignal): Promise<ApprovalRecord> {
  if (!isExecutionId(id)) throw invalid();
  const approval = parseApproval(
    await apiRequest<unknown>(`/api/v1/approvals/${encodeURIComponent(id)}`, { signal }),
  );
  if (approval.approval_id !== id) throw invalid();
  return approval;
}

export async function decideApproval(
  id: string,
  action: "approve" | "reject",
  reason: string,
): Promise<ApprovalDecision> {
  if (!isExecutionId(id) || reasonLength(reason) > 1000)
    throw new ApiError("validation", "The decision reason must be 1,000 characters or fewer.");
  const value = await apiRequest<unknown>(`/api/v1/approvals/${encodeURIComponent(id)}/${action}`, {
    method: "POST",
    body: { reason: reason.trim() },
    timeoutMs: 30_000,
  });
  const decision = parseDecision(value);
  if (decision.approval_id !== id) throw invalid();
  return decision;
}

export async function getCustomerApproval(
  executionId: string,
  signal?: AbortSignal,
): Promise<CustomerApproval> {
  if (!isExecutionId(executionId)) throw invalid();
  return parseCustomerApproval(
    await apiRequest<unknown>(`/api/v1/executions/${encodeURIComponent(executionId)}/approval`, {
      signal,
    }),
  );
}

export async function resumeExecution(executionId: string): Promise<ExecutionView> {
  if (!isExecutionId(executionId)) throw invalid();
  const result = await apiRequest<ExecutionView>(
    `/api/v1/executions/${encodeURIComponent(executionId)}/resume`,
    {
      method: "POST",
      timeoutMs: 90_000,
    },
  );
  if (!result || result.execution_id !== executionId) throw invalid();
  return result;
}

export async function cancelExecution(executionId: string): Promise<void> {
  if (!isExecutionId(executionId)) throw invalid();
  await apiRequest<void>(`/api/v1/executions/${encodeURIComponent(executionId)}/cancel`, {
    method: "POST",
    timeoutMs: 30_000,
  });
}
