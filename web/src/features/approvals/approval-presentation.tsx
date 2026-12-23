import type { ApprovalRecord } from "./approval-api";
import { formatExactMoney } from "@/lib/money";
import { IdentifierText } from "@/components/shared/identifier";
import { StatusBadge } from "@/components/shared/status-badge";
import { operationLabel } from "./approval-format";

const utc = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export function ApprovalTime({ value }: { value: string }) {
  const parsed = new Date(value);
  return (
    <time dateTime={value}>
      {Number.isNaN(parsed.valueOf()) ? "Unavailable" : `${utc.format(parsed)} UTC`}
    </time>
  );
}

export function OperationSummary({
  approval,
  compact = false,
}: {
  approval: ApprovalRecord;
  compact?: boolean;
}) {
  const payload = approval.payload;
  return (
    <div className="min-w-0 space-y-2 text-sm">
      <p className="font-medium">{operationLabel(approval)}</p>
      <p className="wrap-anywhere font-mono text-xs text-muted-foreground">
        {payload.operation === "process_refund" ? "Payment" : "Order item"}:{" "}
        <IdentifierText value={payload.resource_id} label="resource ID" />
      </p>
      <p>
        {payload.operation === "process_refund" ? (
          <>
            Exact amount:{" "}
            <span className="font-mono font-semibold">{formatExactMoney(payload.amount)}</span>
          </>
        ) : (
          <>
            Quantity: <span className="font-mono font-semibold">{payload.quantity}</span>
          </>
        )}
      </p>
      {!compact && (
        <p className="text-xs text-muted-foreground">
          This is the recorded request. Its parameters cannot be edited here. Financial effects are
          simulated.
        </p>
      )}
    </div>
  );
}

export function ApprovalStatus({ status }: { status: string }) {
  return <StatusBadge kind="approval" status={status} />;
}
