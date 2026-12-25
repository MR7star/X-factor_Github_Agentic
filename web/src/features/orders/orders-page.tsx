import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import type { AuthenticatedRole } from "@/api/auth";
import type { ResourceOrder } from "@/api/generated";
import { orderDestination, ordersPath } from "@/components/layout/navigation";
import { PageContainer, PageHeader } from "@/components/layout/page-layout";
import { RecordTable, type RecordColumn } from "@/components/shared/record-table";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/features/auth/auth-context";
import { formatExactMoney } from "@/lib/money";
import { getStatusPresentation, orderStatuses } from "@/lib/statuses";
import { orderListQuery } from "./order-queries";

const limitOptions = [25, 50, 100] as const;
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
const selectClass =
  "h-10 w-full rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring";

export function OrdersPage() {
  const { state } = useAuth();
  if (state.status !== "authenticated") return null;
  return <Orders key={state.sessionId} sessionId={state.sessionId} role={state.account.role} />;
}

function Orders({ sessionId, role }: { sessionId: string; role: AuthenticatedRole }) {
  const [limit, setLimit] = useState(50);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const orders = useQuery(orderListQuery(sessionId, limit));
  const destination = orderDestination(role);
  const operator = role !== "CUSTOMER";
  const needle = search.trim().toLocaleLowerCase();
  const filtered = orders.data?.filter((order) => {
    const references = [order.order_number, order.id, ...(operator ? [order.customer_id] : [])];
    return (
      (!status || order.status === status) &&
      references.some((reference) => reference.toLocaleLowerCase().includes(needle))
    );
  });
  const columns: RecordColumn<ResourceOrder>[] = [
    {
      label: "Order reference",
      render: (row) => <span className="font-semibold">{row.order_number}</span>,
    },
    { label: "Status", render: (row) => <StatusBadge kind="order" status={row.status} /> },
    {
      label: "Created (UTC)",
      render: (row) => (
        <time dateTime={row.created_at}>{date.format(new Date(row.created_at))}</time>
      ),
    },
    ...(operator
      ? [
          {
            label: "Customer ID",
            render: (row: ResourceOrder) => (
              <span className="font-mono text-xs">{row.customer_id}</span>
            ),
          },
        ]
      : []),
    {
      label: "Total",
      align: "end",
      render: (row) => (
        <span className="tabular-nums">{formatExactMoney(row.total_amount_exact)}</span>
      ),
    },
    { label: "Line items", align: "end", render: (row) => row.items.length },
    {
      label: "Details",
      align: "end",
      render: (row) => (
        <Button asChild variant="outline" size="sm">
          <Link
            to={ordersPath + "/" + encodeURIComponent(row.id)}
            aria-label={"View details for " + row.order_number}
          >
            View details <ArrowUpRight aria-hidden="true" />
          </Link>
        </Button>
      ),
    },
  ];

  return (
    <PageContainer>
      <PageHeader
        section={operator ? "Enterprise" : "My Records"}
        title={destination?.label ?? "Orders"}
        description={destination?.description ?? ""}
        actions={
          <Button
            variant="outline"
            disabled={orders.isFetching}
            onClick={() => void orders.refetch()}
          >
            <RefreshCw aria-hidden="true" /> Refresh orders
          </Button>
        }
      />
      <div className="mb-5 grid min-w-0 gap-4 rounded-lg border border-border bg-card p-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <label className="grid min-w-0 gap-1.5 text-sm font-medium">
          Search loaded orders
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={operator ? "Order reference or customer ID" : "Order reference or ID"}
          />
        </label>
        <label className="grid min-w-0 gap-1.5 text-sm font-medium">
          Status of loaded orders
          <select
            className={selectClass}
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">All statuses</option>
            {orderStatuses.map((value) => (
              <option key={value} value={value}>
                {getStatusPresentation("order", value).label}
              </option>
            ))}
          </select>
        </label>
        <label className="grid min-w-0 gap-1.5 text-sm font-medium">
          Recent order limit
          <select
            className={selectClass}
            value={limit}
            onChange={(event) => setLimit(Number(event.target.value))}
          >
            {limitOptions.map((value) => (
              <option key={value} value={value}>
                {value} orders
              </option>
            ))}
          </select>
        </label>
      </div>
      {orders.isPending && <LoadingState label="Loading orders" />}
      {orders.isError && (
        <div className="space-y-3">
          <ErrorState
            title="Orders unavailable"
            description="We could not load the orders for this workspace."
          />
          <Button
            variant="outline"
            disabled={orders.isFetching}
            onClick={() => void orders.refetch()}
          >
            Retry orders
          </Button>
        </div>
      )}
      {orders.isSuccess && filtered && (
        <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <p role="status">
              Showing {filtered.length} of {orders.data.length} loaded orders. Up to {limit} recent
              orders, newest first.
            </p>
            {(search || status) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearch("");
                  setStatus("");
                }}
              >
                Reset filters
              </Button>
            )}
          </div>
          {filtered.length ? (
            <RecordTable
              caption="Orders"
              rows={filtered}
              columns={columns}
              rowId={(row) => row.id}
            />
          ) : (
            <EmptyState
              title={orders.data.length ? "No matching orders" : "No orders to display"}
              description={
                orders.data.length
                  ? "Change the search or status filter to see more loaded records."
                  : "Orders in this workspace will appear here when records are available."
              }
            />
          )}
        </>
      )}
    </PageContainer>
  );
}
