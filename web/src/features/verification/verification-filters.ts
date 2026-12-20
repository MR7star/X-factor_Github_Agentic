import type { VerificationRecord } from "@/features/resolution/execution-evidence";

export function matchesVerification(
  record: VerificationRecord,
  search: string,
  status: string,
  type: string,
) {
  if (status && record.status !== status) return false;
  if (type && record.verification_type !== type) return false;
  const needle = search.trim().toLowerCase();
  if (!needle) return true;
  return [
    record.verification_id,
    record.operation_id,
    record.verification_type,
    record.status,
    record.attempt_number?.toString(),
  ].some((value) => value?.toLowerCase().includes(needle));
}
