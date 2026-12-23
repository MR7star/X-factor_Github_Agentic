import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import {
  financialDestination,
  ordersPath,
  type FinancialKind,
} from "@/components/layout/navigation";
import type { RecordColumn } from "@/components/shared/record-table";
import { IdentifierText } from "@/components/shared/identifier";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth/auth-context";
import { isOrderId } from "@/features/orders/order-queries";
import { RecordField, ResourceExplorer } from "@/features/resources/resource-explorer";
import { formatExactMoney } from "@/lib/money";
import type { FinancialStatus } from "./financial-statuses";

type Destination = NonNullable<ReturnType<typeof financialDestination>>;
type FinancialRow = { id: string; order_id: string; status: string };
const timestamp = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export function FinancialRoute({
  kind,
  children,
}: {
  kind: FinancialKind;
  children: (sessionId: string, destination: Destination) => ReactNode;
}) {
  const { state } = useAuth();
  if (state.status !== "authenticated") return null;
  const destination = financialDestination(kind, state.account.role);
  return destination ? children(state.sessionId, destination) : null;
}

export function FinancialExplorer<Row extends FinancialRow>({
  kind,
  destination,
  query,
  reference,
  searchFields,
  columns,
  statuses,
  paymentId,
  inspect,
}: {
  kind: FinancialKind;
  destination: Destination;
  query: UseQueryResult<Row[] | null>;
  reference: (row: Row) => string;
  searchFields: (row: Row) => string[];
  columns: RecordColumn<Row>[];
  statuses: Readonly<Record<string, FinancialStatus>>;
  paymentId: (row: Row) => string;
  inspect: (row: Row) => ReactNode;
}) {
  const [params, setParams] = useSearchParams();
  const order = params.get("order");
  const payment = params.get("payment");
  const status = params.get("status") ?? "";
  const noun = kind === "payments" ? "Payment" : "Refund";

  function filterStatus(value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set("status", value);
    else next.delete("status");
    setParams(next, { replace: true });
  }

  return (
    <ResourceExplorer
      title={destination.label}
      label={kind}
      description={destination.description ?? ""}
      noun={`${noun} record`}
      query={query}
      rowId={(row) => row.id}
      rowName={reference}
      searchFields={(row) => [row.id, row.order_id, reference(row), ...searchFields(row)]}
      filter={(row) =>
        (!order || row.order_id === order) &&
        (!payment || paymentId(row) === payment) &&
        (!status || row.status === status)
      }
      controls={
        <>
          <label className="grid min-w-0 flex-[1_1_11rem] gap-1.5 text-sm font-medium">
            {noun} status
            <select
              className="h-10 min-w-0 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-2 focus-visible:outline-ring"
              value={status}
              onChange={(event) => filterStatus(event.target.value)}
            >
              <option value="">All statuses</option>
              {status && !Object.hasOwn(statuses, status) && (
                <option value={status}>Unrecognized status filter</option>
              )}
              {Object.entries(statuses).map(([value, [label]]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {(order || payment || status) && (
            <Button variant="outline" onClick={() => setParams({}, { replace: true })}>
              Reset filters
            </Button>
          )}
          {(order || payment) && (
            <p className="basis-full text-sm text-muted-foreground">
              Showing matches from the loaded list for the selected{" "}
              {payment && order ? "payment and order" : payment ? "payment" : "order"}.
            </p>
          )}
        </>
      }
      notes={
        <p className="mb-4 text-sm text-muted-foreground">Financial operations are simulated.</p>
      }
      columns={columns}
      inspect={inspect}
    />
  );
}

export function FinancialBadge({
  status,
  statuses,
}: {
  status: string;
  statuses: Readonly<Record<string, FinancialStatus>>;
}) {
  const [label, tone] = Object.hasOwn(statuses, status)
    ? statuses[status]
    : ([`Unknown status (${status})`, "neutral"] as const);
  return (
    <Badge variant={tone} className="whitespace-normal wrap-anywhere">
      {label}
    </Badge>
  );
}

export function ExactAmount({ value }: { value?: string | null }) {
  return <span className="tabular-nums wrap-anywhere">{formatExactMoney(value)}</span>;
}

export function FinancialTime({ value }: { value: string }) {
  return <time dateTime={value}>{timestamp.format(new Date(value))}</time>;
}

export function RelatedOrder({ id, label = id }: { id: string; label?: string }) {
  return (
    <RecordField label="Related order">
      <span className="font-mono">{label}</span>
      {label !== id && (
        <IdentifierText value={id} label="order ID" className="text-muted-foreground" />
      )}
      {isOrderId(id) && (
        <div className="mt-2">
          <Button asChild variant="outline" size="sm">
            <Link to={`${ordersPath}/${id}`}>View related order</Link>
          </Button>
        </div>
      )}
    </RecordField>
  );
}
