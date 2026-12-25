import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Inbox, Plus } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/shared/status-badge";
import { IdentifierText } from "@/components/shared/identifier";
import { approvalQueueQuery } from "@/features/approvals/approval-queries";
import { ApprovalTime, OperationSummary } from "@/features/approvals/approval-presentation";
import { recentExecutionsQuery } from "@/features/resolution/execution-queries";
import { orderListQuery } from "@/features/orders/order-queries";
import { formatExactMoney } from "@/lib/money";

function Panel({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="min-w-0" aria-label={title}>
      <header className="flex min-h-12 min-w-0 flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        {action}
      </header>
      <div className="divide-y divide-border">{children}</div>
    </section>
  );
}

function Message({ loading, error, empty }: { loading: boolean; error: boolean; empty: string }) {
  return (
    <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
      <Inbox aria-hidden="true" className="size-4 shrink-0" />
      {loading
        ? "Loading records…"
        : error
          ? "Records unavailable. Open the workspace to retry."
          : empty}
    </p>
  );
}

export function CustomerInbox({ sessionId }: { sessionId: string }) {
  const requests = useQuery(recentExecutionsQuery(sessionId));
  const orders = useQuery(orderListQuery(sessionId, 5));
  const rows = requests.isSuccess ? requests.data.items : [];
  const attention = rows.filter((row) =>
    [
      "PAUSED_FOR_APPROVAL",
      "REQUIRES_APPROVAL",
      "NEEDS_CLARIFICATION",
      "FAILED",
      "UNRESOLVED",
      "ESCALATED",
      "LIMIT_REACHED",
    ].includes(row.status),
  );
  const recentOrders = orders.isSuccess && Array.isArray(orders.data) ? orders.data : [];
  return (
    <div className="grid min-w-0 items-start gap-6 @2xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] @2xl:grid-rows-[auto_1fr] @2xl:gap-x-10">
      <section className="grid min-w-0 gap-5 rounded-lg bg-muted p-5 sm:p-6 @2xl:col-start-2 @2xl:row-start-1">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-tight">How can we help?</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Start a request about an order, payment or product. You’ll review it before sending.
          </p>
        </div>
        <Button className="max-w-full justify-self-start whitespace-normal text-left" asChild>
          <Link to="/resolution">
            <Plus aria-hidden="true" /> New Resolution Request
          </Link>
        </Button>
      </section>
      <div className="contents @2xl:[&>section:first-child]:col-start-1 @2xl:[&>section:first-child]:row-span-2 @2xl:[&>section:first-child]:row-start-1">
        <Panel
          title="Recent requests"
          action={
            <Button variant="ghost" size="sm" asChild>
              <Link to="/requests">
                History <ArrowUpRight aria-hidden="true" />
              </Link>
            </Button>
          }
        >
          {attention.length > 0 && (
            <p className="flex items-center gap-2 py-3 text-xs font-medium text-muted-foreground">
              {attention.length} of your recent requests may need attention
            </p>
          )}
          {rows.length ? (
            [...attention, ...rows.filter((row) => !attention.includes(row))]
              .slice(0, 5)
              .map((row) => (
                <Link
                  key={row.execution_id}
                  to={`/resolution/executions/${row.execution_id}`}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-4 transition-colors hover:bg-accent focus-visible:-outline-offset-2"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{row.request}</span>
                    <IdentifierText
                      value={row.execution_id}
                      label="execution ID"
                      className="text-muted-foreground"
                    />
                  </span>
                  <StatusBadge kind="execution" status={row.status} />
                </Link>
              ))
          ) : (
            <Message
              loading={requests.isPending}
              error={requests.isError}
              empty="No requests yet."
            />
          )}
        </Panel>
        <Panel
          title="Recent orders"
          action={
            <Button variant="ghost" size="sm" asChild>
              <Link to="/enterprise/orders">
                Orders <ArrowUpRight aria-hidden="true" />
              </Link>
            </Button>
          }
        >
          {recentOrders.length ? (
            recentOrders.map((row) => (
              <Link
                key={row.id}
                to={`/enterprise/orders/${row.id}`}
                className="flex flex-wrap items-center justify-between gap-2 py-3.5 transition-colors hover:bg-accent focus-visible:-outline-offset-2"
              >
                <div>
                  <p className="mb-1 text-sm font-medium">{row.order_number}</p>
                  <StatusBadge kind="order" status={row.status} />
                </div>
                <span className="text-sm font-medium tabular-nums">
                  {formatExactMoney(row.total_amount_exact)}
                </span>
              </Link>
            ))
          ) : (
            <Message loading={orders.isPending} error={orders.isError} empty="No orders yet." />
          )}
        </Panel>
      </div>
    </div>
  );
}

export function ApproverInbox({ sessionId }: { sessionId: string }) {
  const queue = useQuery({ ...approvalQueueQuery(sessionId), refetchOnMount: "always" });
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const rows =
    queue.isSuccess && !queue.isFetching
      ? queue.data
          .filter((row) => row.status === "PENDING" && Date.parse(row.expires_at) > now)
          .sort((a, b) => Date.parse(a.expires_at) - Date.parse(b.expires_at))
      : [];
  return (
    <div className="min-w-0 rounded-lg border border-border bg-card px-4 pt-4 shadow-card sm:px-6 sm:pt-5">
      <Panel
        title="Approval inbox"
        action={
          <Button
            size="sm"
            className="max-w-full justify-self-start whitespace-normal text-left"
            asChild
          >
            <Link to="/approvals">
              Open Human Approval Center <ArrowUpRight aria-hidden="true" />
            </Link>
          </Button>
        }
      >
        {rows.length ? (
          rows.slice(0, 5).map((row) => (
            <div
              key={row.approval_id}
              className="grid min-w-0 gap-3 py-5 @lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] @lg:items-center"
            >
              <OperationSummary approval={row} compact />
              <div className="min-w-0 text-xs text-muted-foreground">
                <p>
                  Customer <IdentifierText value={row.customer_id} label="customer ID" />
                </p>
                <p
                  className={
                    Date.parse(row.expires_at) - now < 3600000 ? "text-warning font-medium" : ""
                  }
                >
                  Expires <ApprovalTime value={row.expires_at} />
                </p>
              </div>
              <Button variant="outline" size="sm" asChild>
                <Link to={`/approvals/${row.approval_id}`}>Review</Link>
              </Button>
            </div>
          ))
        ) : (
          <Message
            loading={queue.isFetching}
            error={queue.isError}
            empty="No actionable approvals in your assigned scope."
          />
        )}
      </Panel>
    </div>
  );
}
