import { safeEventMetadata, type AuditEvent } from "@/features/resolution/execution-trace";

export const categories = [
  "Tool invocation",
  "Tool result",
  "Attempted operation",
  "Committed operation",
  "Approval",
  "Recovery",
  "Verification",
  "Execution lifecycle",
  "Policy evidence",
  "Other",
] as const;

export function eventCategory(type: string): string {
  if (["TOOL_PROPOSED", "TOOL_AUTHORIZED", "TOOL_REJECTED"].includes(type))
    return "Tool invocation";
  if (type === "TOOL_RESULT") return "Tool result";
  if (type === "OPERATION_ATTEMPTED") return "Attempted operation";
  if (type === "OPERATION_COMMITTED") return "Committed operation";
  if (type.startsWith("APPROVAL_")) return "Approval";
  if (["RETRY_SCHEDULED", "RECOVERY_ATTEMPTED", "CHECKPOINT_RESTORED"].includes(type))
    return "Recovery";
  if (type === "VERIFICATION_PERFORMED") return "Verification";
  if (type.startsWith("EXECUTION_")) return "Execution lifecycle";
  if (type === "POLICY_EVIDENCE_RETRIEVED") return "Policy evidence";
  return "Other";
}

export function matchesAudit(event: AuditEvent, search: string, category: string): boolean {
  if (category && eventCategory(event.event_type) !== category) return false;
  const needle = search.trim().toLowerCase();
  if (!needle) return true;
  return [
    event.event_id,
    event.event_type,
    event.actor_category,
    event.operation_id,
    event.correlation_id,
    String(event.sequence_number),
    ...safeEventMetadata(event).map((field) => field.value),
  ].some((value) => value?.toLowerCase().includes(needle));
}
