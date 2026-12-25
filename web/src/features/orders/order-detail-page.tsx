import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Link, useParams } from "react-router";
import { ApiError } from "@/api/client";
import type { ResourceOrderItem } from "@/api/generated";
import { ordersPath } from "@/components/layout/navigation";
import { PageContainer, PageHeader, PageSection } from "@/components/layout/page-layout";
import { CopyButton } from "@/components/shared/copy-button";
import { IdentifierText } from "@/components/shared/identifier";
import { RecordTable, type RecordColumn } from "@/components/shared/record-table";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth/auth-context";
import { financialListLocation } from "@/features/financial-records/financial-location";
import { formatExactMoney } from "@/lib/money";
import { isOrderId, orderDetailQuery } from "./order-queries";

const timestamp = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});
const items: RecordColumn<ResourceOrderItem>[] = [
  {
    label: "Product",
    render: (item) => (
      <>
        <span className="block font-semibold">{item.name}</span>
        <span className="block font-mono text-xs text-muted-foreground">{item.sku}</span>
      </>
    ),
  },
  {
    label: "Product ID",
    render: (item) => <IdentifierText value={item.product_id} label="product ID" />,
  },
  { label: "Quantity", align: "end", render: (item) => item.quantity },
  {
    label: "Unit price",
    align: "end",
    render: (item) => (
      <span className="tabular-nums">{formatExactMoney(item.unit_price_exact)}</span>
    ),
  },
  {
    label: "Subtotal",
    align: "end",
    render: (item) => <span className="tabular-nums">{formatExactMoney(item.subtotal_exact)}</span>,
  },
];

export function OrderDetailPage() {
  const { orderId = "" } = useParams();
  const { state } = useAuth();
  if (state.status !== "authenticated") return null;
  return (
    <OrderDetail
      orderId={orderId}
      sessionId={state.sessionId}
      operator={state.account.role !== "CUSTOMER"}
    />
  );
}

function OrderDetail({
  orderId,
  sessionId,
  operator,
}: {
  orderId: string;
  sessionId: string;
  operator: boolean;
}) {
  const query = useQuery(orderDetailQuery(sessionId, orderId));
  const order = query.isSuccess ? query.data : undefined;
  const unavailable =
    !isOrderId(orderId) ||
    (query.error instanceof ApiError && [403, 404].includes(query.error.status ?? 0));
  return (
    <PageContainer>
      <PageHeader
        section="Orders"
        title="Order details"
        description={order?.order_number ?? "View the order and its line items."}
        actions={
          <Button asChild variant="outline">
            <Link to={ordersPath}>
              <ArrowLeft aria-hidden="true" /> Back to orders
            </Link>
          </Button>
        }
      />
      {unavailable ? (
        <ErrorState
          title="Order unavailable"
          description="This order could not be found in your workspace."
        />
      ) : query.isPending ? (
        <LoadingState label="Loading order details" />
      ) : query.isError ? (
        <div className="space-y-3">
          <ErrorState
            title="Order details unavailable"
            description="We could not load the order details. Try again."
          />
          <Button
            disabled={query.isFetching}
            variant="outline"
            onClick={() => void query.refetch()}
          >
            Retry order details
          </Button>
        </div>
      ) : (
        order && (
          <>
            <PageSection title="Order overview" className="mb-8">
              <dl className="grid min-w-0 gap-x-8 gap-y-5 rounded-lg border border-border bg-card p-4 text-sm sm:grid-cols-2 sm:p-5 [&_dt]:mb-1 [&_dt]:text-xs">
                <div className="min-w-0">
                  <dt className="mb-1 text-muted-foreground">Order ID</dt>
                  <dd className="flex flex-wrap items-center gap-2">
                    <IdentifierText value={order.id} label="order ID" />
                    <CopyButton label="order ID" value={order.id} sessionId={sessionId} />
                  </dd>
                </div>
                <div>
                  <dt className="mb-1 text-muted-foreground">Status</dt>
                  <dd>
                    <StatusBadge kind="order" status={order.status} />
                  </dd>
                </div>
                <div>
                  <dt className="mb-1 text-muted-foreground">Created (UTC)</dt>
                  <dd>
                    <time dateTime={order.created_at}>
                      {timestamp.format(new Date(order.created_at))}
                    </time>
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="mb-1 text-muted-foreground">Order total</dt>
                  <dd className="text-lg font-semibold tabular-nums wrap-anywhere">
                    {formatExactMoney(order.total_amount_exact)}
                  </dd>
                </div>
                {operator && (
                  <div className="min-w-0">
                    <dt className="mb-1 text-muted-foreground">Customer ID</dt>
                    <dd className="flex flex-wrap items-center gap-2">
                      <IdentifierText value={order.customer_id} label="customer ID" />
                      <CopyButton
                        label="customer ID"
                        value={order.customer_id}
                        sessionId={sessionId}
                      />
                    </dd>
                  </div>
                )}
              </dl>
              <div className="mt-4 flex flex-wrap gap-2">
                {!operator && (
                  <Button asChild variant="default">
                    <Link to={`/resolution/order/${order.id}`}>
                      Resolve an issue with this order
                    </Link>
                  </Button>
                )}
                <Button asChild variant="outline">
                  <Link to={financialListLocation("payments", { order: order.id })}>
                    View related payments
                  </Link>
                </Button>
                <Button asChild variant="outline">
                  <Link to={financialListLocation("refunds", { order: order.id })}>
                    View related refunds
                  </Link>
                </Button>
              </div>
            </PageSection>
            <PageSection title="Order items">
              {order.items.length ? (
                <RecordTable
                  caption="Order items"
                  columns={items}
                  rows={order.items}
                  rowId={(item) => item.id}
                />
              ) : (
                <EmptyState
                  title="No line items"
                  description="This order has no recorded line items."
                />
              )}
            </PageSection>
          </>
        )
      )}
    </PageContainer>
  );
}
