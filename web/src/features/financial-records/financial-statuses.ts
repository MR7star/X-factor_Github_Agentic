import type { PaymentStatus, RefundStatus } from "@/api/generated";
import type { StatusTone } from "@/lib/statuses";

export type FinancialStatus = readonly [label: string, tone: StatusTone];

export const paymentStatuses = {
  PENDING: ["Pending", "warning"],
  AUTHORIZED: ["Authorized", "info"],
  CAPTURED: ["Captured", "success"],
  FAILED: ["Failed", "danger"],
  REFUNDED: ["Refunded", "neutral"],
  PARTIALLY_REFUNDED: ["Partially refunded", "info"],
} as const satisfies Record<PaymentStatus, FinancialStatus>;

export const refundStatuses = {
  PENDING: ["Pending", "warning"],
  APPROVED: ["Approved", "info"],
  PROCESSED: ["Processed", "success"],
  FAILED: ["Failed", "danger"],
  REJECTED: ["Rejected", "danger"],
} as const satisfies Record<RefundStatus, FinancialStatus>;
