import { ApiError, apiRequest } from "@/api/client";

export type AuditEvent = {
  event_id: string;
  sequence_number: number;
  event_type: string;
  actor_category: string;
  metadata: Record<string, unknown>;
  occurred_at: string | null;
  operation_id?: string | null;
  correlation_id?: string | null;
};

export type ExecutionTrace = { summary: Record<string, unknown>; timeline: AuditEvent[] };

const labels: Record<string, string> = {
  EXECUTION_STARTED: "Execution started",
  TOOL_PROPOSED: "Tool proposed",
  TOOL_AUTHORIZED: "Tool authorized",
  TOOL_REJECTED: "Tool rejected",
  TOOL_RESULT: "Tool result recorded",
  POLICY_EVIDENCE_RETRIEVED: "Policy references recorded",
  APPROVAL_REQUESTED: "Approval requested",
  APPROVAL_GRANTED: "Approval granted",
  APPROVAL_REJECTED: "Approval rejected",
  OPERATION_ATTEMPTED: "Operation attempted",
  OPERATION_COMMITTED: "Operation committed",
  RETRY_SCHEDULED: "Retry scheduled",
  RECOVERY_ATTEMPTED: "Recovery attempted",
  CHECKPOINT_RESTORED: "Checkpoint restored",
  VERIFICATION_PERFORMED: "Verification recorded",
  EXECUTION_COMPLETED: "Execution completed",
  EXECUTION_ESCALATED: "Execution escalated",
  EXECUTION_FAILED: "Execution failed",
  EXECUTION_CANCELLED: "Execution cancelled",
  APPROVAL_EXPIRED: "Approval expired",
  APPROVAL_CANCELLED: "Approval cancelled",
};

function isEvent(value: unknown): value is AuditEvent {
  if (!value || typeof value !== "object") return false;
  const event = value as Record<string, unknown>;
  return (
    Number.isInteger(event.sequence_number) &&
    typeof event.event_type === "string" &&
    typeof event.event_id === "string"
  );
}

export function normalizeTrace(value: unknown): ExecutionTrace {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError("invalid_response", "The execution activity response is invalid.");
  }
  const row = value as Record<string, unknown>;
  if (!Array.isArray(row.timeline) || !row.summary || typeof row.summary !== "object") {
    throw new ApiError("invalid_response", "The execution activity response is incomplete.");
  }
  return {
    summary: row.summary as Record<string, unknown>,
    timeline: row.timeline.filter(isEvent).map((event) => ({
      ...event,
      metadata:
        event.metadata && typeof event.metadata === "object" && !Array.isArray(event.metadata)
          ? event.metadata
          : {},
      occurred_at: typeof event.occurred_at === "string" ? event.occurred_at : null,
      operation_id: typeof event.operation_id === "string" ? event.operation_id : null,
      correlation_id: typeof event.correlation_id === "string" ? event.correlation_id : null,
    })),
  };
}

export async function getExecutionTrace(id: string, signal?: AbortSignal): Promise<ExecutionTrace> {
  const value = await apiRequest<unknown>(`/api/v1/audit/executions/${encodeURIComponent(id)}`, {
    signal,
  });
  return normalizeTrace(value);
}

export function eventLabel(type: string): string {
  return labels[type] ?? "Unrecognized recorded event";
}

const fields = [
  "tool",
  "call_id",
  "evidence_id",
  "operation",
  "status",
  "success",
  "error_code",
  "attempt",
  "mode",
  "approval_id",
  "policy_references",
] as const;

export function safeEventMetadata(event: AuditEvent): { label: string; value: string }[] {
  return fields.flatMap((key) => {
    const value = event.metadata[key];
    if (value === null || value === undefined) return [];
    if (key === "policy_references" && Array.isArray(value)) {
      const refs = value.slice(0, 20).flatMap((entry) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
        const ref = entry as Record<string, unknown>;
        return [
          ["policy_identifier", "version", "section_identifier", "chunk_identifier"]
            .map((name) => (typeof ref[name] === "string" ? String(ref[name]).slice(0, 100) : ""))
            .filter(Boolean)
            .join(" · "),
        ].filter(Boolean);
      });
      return refs.length ? [{ label: "Policy references", value: refs.join("; ") }] : [];
    }
    if (
      typeof value === "string" ||
      typeof value === "boolean" ||
      (typeof value === "number" && Number.isSafeInteger(value))
    ) {
      return [{ label: key.replaceAll("_", " "), value: String(value).slice(0, 500) }];
    }
    return [];
  });
}
