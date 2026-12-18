import type { ApprovalRecord } from "./approval-api";

export function operationLabel(approval: ApprovalRecord): string {
  return approval.operation === "process_refund" ? "Simulated refund" : "Replacement reservation";
}

export function locallyExpired(expiresAt: string): boolean {
  const instant = Date.parse(expiresAt);
  return Number.isFinite(instant) && instant <= Date.now();
}

export function reasonLength(value: string): number {
  return Array.from(value.trim()).length;
}
