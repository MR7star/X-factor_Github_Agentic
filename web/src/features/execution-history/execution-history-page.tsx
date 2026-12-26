import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ClipboardList,
  Fingerprint,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ApiError } from "@/api/client";
import { approvalsPath, historyDestination } from "@/components/layout/navigation";
import { PageContainer, PageHeader, PageSection } from "@/components/layout/page-layout";
import { RecordTable, type RecordColumn } from "@/components/shared/record-table";
import { IdentifierText } from "@/components/shared/identifier";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/features/auth/auth-context";
import {
  listExecutions,
  recentExecutionPage,
  type ExecutionListItem,
} from "@/features/resolution/execution-api";
import { executionPageQuery, executionScopeKey } from "@/features/resolution/execution-queries";
import { executionStatuses, getStatusPresentation } from "@/lib/statuses";
import {
  emptyHistoryFilters,
  matchesHistory,
  recordedInstant,
  requestPreview,
} from "./history-filters";

const selectStyle =
  "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring";
const utcTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

function Timestamp({ value }: { value: string | null }) {
  const time = recordedInstant(value);
  if (!time)
    return (
      <span className="text-muted-foreground">
        {value == null ? "Not recorded" : "Invalid timestamp"}
      </span>
    );
  return <time dateTime={time.toISOString()}>{utcTime.format(time)} UTC</time>;
}

function deniedRead(error: unknown) {
  return error instanceof ApiError && [403, 404].includes(error.status ?? 0);
}

export default function ExecutionHistoryPage() {
  const { state } = useAuth();
  if (state.status !== "authenticated") return null;
  const { role } = state.account;
  const destination = historyDestination(role);
  if (!destination) return null;
  return (
    <History
      key={state.sessionId}
      title={destination.label}
      sessionId={state.sessionId}
      operator={role !== "CUSTOMER"}
      recheckScope={role === "APPROVER"}
    />
  );
}

function History({
  title,
  sessionId,
  operator,
  recheckScope,
}: {
  title: string;
  sessionId: string;
  operator: boolean;
  recheckScope: boolean;
}) {
  const client = useQueryClient();
  const [page, setPage] = useState<{ limit: number; offset: number }>(recentExecutionPage);
  const [filters, setFilters] = useState(emptyHistoryFilters);
  const [denied, setDenied] = useState(false);
  const [confirmedPage, setConfirmedPage] = useState<typeof page>();
  const options = executionPageQuery(sessionId, page);
  const query = useQuery({
    ...options,
    enabled: !denied,
    staleTime: recheckScope ? 0 : options.staleTime,
    refetchOnMount: recheckScope ? "always" : true,
    queryFn: async (context) => {
      try {
        const result = await listExecutions(page, context.signal);
        if (recheckScope && !context.signal.aborted) {
          const previous = client.getQueryData(options.queryKey);
          const returned = new Set(result.items.map((row) => row.execution_id));
          // A changed page can indicate a narrower scope. Other cached pages and details
          // cannot establish which records are still authorized.
          if (previous?.items.some((row) => !returned.has(row.execution_id))) {
            client.removeQueries({ queryKey: executionScopeKey(sessionId), type: "inactive" });
            setFilters(emptyHistoryFilters);
          }
          setConfirmedPage(page);
        }
        return result;
      } catch (failure) {
        if (!context.signal.aborted && deniedRead(failure)) {
          setDenied(true);
          setFilters(emptyHistoryFilters);
        }
        throw failure;
      }
    },
  });
  useEffect(() => {
    if (!denied) return;
    const scope = { queryKey: executionScopeKey(sessionId) };
    void client.cancelQueries(scope);
    client.removeQueries(scope);
  }, [client, denied, sessionId]);

  const authExpired = query.error instanceof ApiError && query.error.status === 401;
  const concealed = denied || deniedRead(query.error);
  const checked = !recheckScope || confirmedPage === page;
  const result = checked && !concealed && !authExpired ? query.data : undefined;
  const loaded = result?.items ?? [];
  const displayed = loaded.filter((row) => matchesHistory(row, filters, operator));
  const columns: RecordColumn<ExecutionListItem>[] = [
    {
      label: "Execution",
      render: ({ execution_id, customer_id, approval_id }) => (
        <div className="grid min-w-0 gap-2 text-left">
          <Link
            className="font-medium text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-current focus-visible:outline-2 focus-visible:outline-ring"
            to={`/resolution/executions/${execution_id}`}
          >
            <span className="sr-only">View execution </span>
            <IdentifierText value={execution_id} label="execution ID" />
          </Link>
          {operator && (
            <p className="text-xs text-muted-foreground">
              Customer <IdentifierText value={customer_id} label="customer ID" />
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {operator && approval_id && (
              <Button
                asChild
                variant="outline"
                size="sm"
                className="h-auto whitespace-normal py-1.5 text-left"
              >
                <Link to={`${approvalsPath}/${approval_id}`}>
                  <ClipboardList aria-hidden="true" />
                  View related approval<span className="sr-only"> {approval_id}</span>
                </Link>
              </Button>
            )}
            <Button
              asChild
              variant="outline"
              size="sm"
              className="h-auto whitespace-normal py-1.5 text-left"
            >
              <Link to={`/verification?execution=${execution_id}`}>
                <ShieldCheck aria-hidden="true" />
                View verification<span className="sr-only"> for {execution_id}</span>
              </Link>
            </Button>
            <Button
              asChild
              variant="outline"
              size="sm"
              className="h-auto whitespace-normal py-1.5 text-left"
            >
              <Link to={`/audit?execution=${execution_id}`}>
                <Fingerprint aria-hidden="true" />
                View audit<span className="sr-only"> for {execution_id}</span>
              </Link>
            </Button>
          </div>
        </div>
      ),
    },
    {
      label: "Request",
      render: ({ request }) => (
        <p className="whitespace-pre-wrap wrap-anywhere">
          {requestPreview(request) || "No request recorded"}
        </p>
      ),
    },
    { label: "Status", render: ({ status }) => <StatusBadge kind="execution" status={status} /> },
    { label: "Created", render: ({ created_at }) => <Timestamp value={created_at} /> },
    { label: "Last updated", render: ({ updated_at }) => <Timestamp value={updated_at} /> },
  ];

  function updateFilter(name: keyof typeof filters, value: string) {
    setFilters((current) => ({ ...current, [name]: value }));
  }

  return (
    <PageContainer className="@container">
      <PageHeader
        section="Resolution records"
        title={title}
        description="Review recorded requests and execution status within your account’s scope. Open an execution for its full record and available evidence."
        actions={
          !concealed &&
          !authExpired && (
            <Button
              type="button"
              variant="outline"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              <RefreshCw aria-hidden="true" />
              Refresh history
            </Button>
          )
        }
      />
      {concealed ? (
        <div role="status">
          <EmptyState
            title="Execution history unavailable"
            description="Execution history could not be found in your authorized scope."
          />
        </div>
      ) : authExpired ? (
        <ErrorState
          title="Sign-in required"
          description="Sign in again to retrieve your execution history."
        />
      ) : !result ? (
        query.isFetching || query.isPending ? (
          <LoadingState label="Loading execution history" />
        ) : (
          <ErrorState
            title="Could not load execution history"
            description="Refresh history to try again."
          />
        )
      ) : (
        <div className="min-w-0 space-y-6">
          {query.isFetching && (
            <p role="status" className="text-sm text-muted-foreground">
              Refreshing execution history…
            </p>
          )}
          {query.isError && (
            <ErrorState
              title="Could not refresh execution history"
              description="Showing the last authorized page. Refresh history to try again."
            />
          )}
          <PageSection
            title="Loaded records"
            description="Filters apply to this page. The total includes all requests you can access."
            className="min-w-0 rounded-lg border border-border bg-card p-4 sm:p-5"
            actions={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setFilters(emptyHistoryFilters)}
              >
                <RotateCcw aria-hidden="true" /> Reset filters
              </Button>
            }
          >
            <div className="grid gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 p-3">
                <p role="status" className="text-sm leading-6">
                  <strong>{displayed.length} displayed</strong> · {loaded.length} loaded ·{" "}
                  {result.total} in scope
                </p>
                <p className="text-xs leading-5 text-muted-foreground">
                  Loaded counts · {loaded.filter((row) => row.status === "COMPLETED").length}{" "}
                  completed ·{" "}
                  {
                    loaded.filter((row) =>
                      ["PAUSED_FOR_APPROVAL", "REQUIRES_APPROVAL"].includes(row.status),
                    ).length
                  }{" "}
                  awaiting approval · {loaded.filter((row) => row.status === "FAILED").length}{" "}
                  failed
                </p>
              </div>
              <div
                className={
                  operator
                    ? "grid gap-4 @lg:grid-cols-2 @4xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]"
                    : "grid gap-4 @lg:grid-cols-2 @3xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)]"
                }
              >
                <div className="grid min-w-0 gap-2">
                  <Label htmlFor="history-search">Search loaded executions</Label>
                  <div className="relative">
                    <Search
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                    />
                    <Input
                      id="history-search"
                      type="search"
                      autoComplete="off"
                      className="pl-9"
                      placeholder="Search request or ID"
                      value={filters.search}
                      onChange={(event) => updateFilter("search", event.target.value)}
                    />
                  </div>
                </div>
                <div className="grid min-w-0 gap-2">
                  <Label htmlFor="history-status">Execution status</Label>
                  <select
                    id="history-status"
                    className={selectStyle}
                    value={filters.status}
                    onChange={(event) => updateFilter("status", event.target.value)}
                  >
                    <option value="">All statuses</option>
                    {executionStatuses.map((status) => (
                      <option key={status} value={status}>
                        {getStatusPresentation("execution", status).label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid min-w-0 gap-2">
                  <Label htmlFor="history-date">Created on (UTC)</Label>
                  <Input
                    id="history-date"
                    type="date"
                    value={filters.date}
                    onChange={(event) => updateFilter("date", event.target.value)}
                  />
                </div>
                {operator && (
                  <div className="grid min-w-0 gap-2">
                    <Label htmlFor="history-customer">Customer ID</Label>
                    <Input
                      id="history-customer"
                      autoComplete="off"
                      placeholder="Filter by customer ID"
                      value={filters.customer}
                      onChange={(event) => updateFilter("customer", event.target.value)}
                    />
                  </div>
                )}
              </div>
            </div>
          </PageSection>
          <PageSection
            title="Execution records"
            className="min-w-0 rounded-lg border border-border bg-card p-4 sm:p-5"
          >
            {result.total === 0 ? (
              <EmptyState
                title="No executions yet"
                description="There are no recorded executions in your authorized scope."
              />
            ) : !loaded.length ? (
              <EmptyState
                title="No executions on this page"
                description="The result set changed. Return to an earlier page to view available records."
              />
            ) : !displayed.length ? (
              <EmptyState
                title="No matching loaded executions"
                description="Try different filters or reset them to see the loaded page."
              />
            ) : (
              <RecordTable
                caption="Loaded execution records"
                rows={displayed}
                columns={columns}
                rowId={(row) => row.execution_id}
              />
            )}
            <nav
              aria-label="Execution history pagination"
              className="mt-4 flex flex-wrap items-end justify-between gap-3"
            >
              <div className="space-y-1.5">
                <Label htmlFor="history-limit">Executions per page</Label>
                <select
                  id="history-limit"
                  className={selectStyle}
                  value={page.limit}
                  onChange={(event) => setPage({ limit: Number(event.target.value), offset: 0 })}
                >
                  {[10, 25, 50, 100].map((limit) => (
                    <option key={limit} value={limit}>
                      {limit}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={result.offset === 0}
                  onClick={() =>
                    setPage({ ...page, offset: Math.max(0, result.offset - result.limit) })
                  }
                >
                  Previous page
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={result.offset + result.limit >= result.total}
                  onClick={() => setPage({ ...page, offset: result.offset + result.limit })}
                >
                  Next page
                </Button>
              </div>
              <p role="status" className="w-full text-sm text-muted-foreground">
                {loaded.length
                  ? `Records ${result.offset + 1}–${result.offset + loaded.length} of ${result.total} in scope`
                  : `0 on this page · ${result.total} in scope`}
              </p>
            </nav>
          </PageSection>
        </div>
      )}
    </PageContainer>
  );
}
