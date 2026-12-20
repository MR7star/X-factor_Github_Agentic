import { ApiError, apiRequest } from "@/api/client";
import type { AuditEvent, ExecutionTrace } from "./execution-trace";
import { isExecutionId } from "./execution-api";

export type VerificationRecord = {
  verification_id: string;
  operation_id: string | null;
  verification_type: string;
  status: string;
  reason_code: string | null;
  attempt_number: number | null;
  verified_at: string | null;
  evidence: Record<string, unknown>[];
  policy_references: Record<string, unknown>[];
};
export type VerificationHistory = { execution_id: string; results: VerificationRecord[] };

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function normalizeVerification(value: unknown, executionId: string): VerificationHistory {
  const response = object(value);
  if (response?.execution_id !== executionId || !Array.isArray(response.results)) {
    throw new ApiError("invalid_response", "The verification response is invalid.");
  }
  const results = response.results.map((raw) => {
    const row = object(raw);
    if (
      !row ||
      typeof row.verification_id !== "string" ||
      !isExecutionId(row.verification_id) ||
      row.execution_id !== executionId ||
      typeof row.verification_type !== "string" ||
      typeof row.status !== "string" ||
      (row.attempt_number != null &&
        (!Number.isSafeInteger(row.attempt_number) || (row.attempt_number as number) < 1))
    ) {
      throw new ApiError("invalid_response", "A verification record is invalid.");
    }
    return {
      verification_id: row.verification_id,
      operation_id: typeof row.operation_id === "string" ? row.operation_id : null,
      verification_type: row.verification_type,
      status: row.status,
      reason_code: typeof row.reason_code === "string" ? row.reason_code : null,
      attempt_number: (row.attempt_number as number | null | undefined) ?? null,
      verified_at: typeof row.verified_at === "string" ? row.verified_at : null,
      evidence: Array.isArray(row.evidence)
        ? row.evidence.map(object).filter((item): item is Record<string, unknown> => item !== null)
        : [],
      policy_references: Array.isArray(row.policy_references)
        ? row.policy_references
            .map(object)
            .filter((item): item is Record<string, unknown> => item !== null)
        : [],
    };
  });
  return { execution_id: executionId, results };
}

export async function getVerificationHistory(
  executionId: string,
  signal?: AbortSignal,
): Promise<VerificationHistory> {
  const value = await apiRequest<unknown>(
    `/api/v1/verification/executions/${encodeURIComponent(executionId)}`,
    { signal },
  );
  return normalizeVerification(value, executionId);
}

export type PolicyReference = {
  policy_identifier: string;
  version: string | null;
  section_identifier: string | null;
  chunk_identifier: string | null;
  excerpt: string | null;
  score: number | null;
};

function policyReference(raw: unknown): PolicyReference | null {
  const row = object(raw);
  if (!row || typeof row.policy_identifier !== "string" || !row.policy_identifier) return null;
  return {
    policy_identifier: row.policy_identifier.slice(0, 96),
    version: typeof row.version === "string" ? row.version.slice(0, 32) : null,
    section_identifier:
      typeof row.section_identifier === "string" ? row.section_identifier.slice(0, 128) : null,
    chunk_identifier:
      typeof row.chunk_identifier === "string" ? row.chunk_identifier.slice(0, 64) : null,
    excerpt: typeof row.excerpt === "string" ? row.excerpt : null,
    score: typeof row.score === "number" && Number.isFinite(row.score) ? row.score : null,
  };
}

export function historicalPolicyReferences(
  trace: ExecutionTrace,
  verification: VerificationHistory | null,
): PolicyReference[] {
  const verifiedRefs = (verification?.results ?? []).flatMap((record) =>
    record.policy_references.flatMap((item) => policyReference(item) ?? []),
  );
  const refs: PolicyReference[] = [];
  for (const event of trace.timeline) {
    if (event.event_type !== "POLICY_EVIDENCE_RETRIEVED") continue;
    const raw = event.metadata.policy_references;
    if (!Array.isArray(raw)) continue;
    for (const item of raw) {
      const ref = policyReference(item);
      if (!ref) continue;
      const matching = verifiedRefs.find(
        (candidate) =>
          candidate.policy_identifier === ref.policy_identifier &&
          candidate.version === ref.version &&
          candidate.section_identifier === ref.section_identifier &&
          candidate.chunk_identifier === ref.chunk_identifier,
      );
      refs.push(matching ?? ref);
    }
  }
  return refs.length ? refs : verifiedRefs;
}

const checkFields = [
  "refund_id",
  "payment_id",
  "replacement_id",
  "order_item_id",
  "historical_evidence_id",
  "source",
  "status",
  "quantity",
  "allocated_quantity",
  "total_replaced_for_item",
  "matching_rows",
  "refund_amount",
  "processed_refunds_amount",
  "applicable_refunds_amount",
  "payment_amount",
] as const;

export function safeVerificationChecks(
  record: VerificationRecord,
): { label: string; value: string }[] {
  return record.evidence.flatMap((entry) =>
    checkFields.flatMap((key) => {
      const value = entry[key];
      if (typeof value === "string")
        return [{ label: key.replaceAll("_", " "), value: value.slice(0, 500) }];
      if (typeof value === "number" && Number.isSafeInteger(value))
        return [{ label: key.replaceAll("_", " "), value: String(value) }];
      return [];
    }),
  );
}

export function operationEvents(trace: ExecutionTrace): AuditEvent[] {
  return trace.timeline.filter((event) =>
    ["OPERATION_ATTEMPTED", "OPERATION_COMMITTED"].includes(event.event_type),
  );
}

export function recoveryEvents(trace: ExecutionTrace): AuditEvent[] {
  return trace.timeline.filter((event) =>
    ["RETRY_SCHEDULED", "RECOVERY_ATTEMPTED", "CHECKPOINT_RESTORED"].includes(event.event_type),
  );
}
