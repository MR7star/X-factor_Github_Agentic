import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { ApiError } from "@/api/client";
import { historyDestination } from "@/components/layout/navigation";
import { PageContainer, PageHeader, PageSection } from "@/components/layout/page-layout";
import { RecordTable, type RecordColumn } from "@/components/shared/record-table";
import { IdentifierText, IdentifierWithCopy } from "@/components/shared/identifier";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/features/auth/auth-context";
import {
  isExecutionId,
  listExecutions,
  type ExecutionListItem,
} from "@/features/resolution/execution-api";
import {
  executionPageQuery,
  executionScopeKey,
  executionTraceQuery,
} from "@/features/resolution/execution-queries";
import {
  eventLabel,
  getExecutionTrace,
  safeEventMetadata,
} from "@/features/resolution/execution-trace";
import { categories, eventCategory, matchesAudit } from "./audit-filters";

const pageSize = 10;

function utc(value: string | null): string {
  if (!value) return "Timestamp not recorded";
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? "Invalid timestamp"
    : `${new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(date)} UTC`;
}

function denied(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 403 || error.status === 404);
}

export default function AuditCenterPage() {
  const { state } = useAuth();
  if (state.status !== "authenticated") return null;
  return <Center key={state.sessionId} sessionId={state.sessionId} role={state.account.role} />;
}

function Center({
  sessionId,
  role,
}: {
  sessionId: string;
  role: "CUSTOMER" | "APPROVER" | "ADMIN";
}) {
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const rawSelection = params.get("execution") ?? "";
  const selected = isExecutionId(rawSelection) ? rawSelection : "";
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [accessLost, setAccessLost] = useState(false);
  const [listDenied, setListDenied] = useState(false);
  const [scopeChecked, setScopeChecked] = useState(false);
  const recheckScope = role === "APPROVER";
  const page = { limit: pageSize, offset };
  const listOptions = executionPageQuery(sessionId, page);
  const traceOptions = executionTraceQuery(sessionId, selected);

  function selectExecution(id: string) {
    setAccessLost(false);
    setSearch("");
    setCategory("");
    setParams(id ? { execution: id } : {});
  }

  const discovery = useQuery({
    ...listOptions,
    enabled: !listDenied,
    staleTime: recheckScope ? 0 : listOptions.staleTime,
    refetchOnMount: recheckScope ? "always" : true,
    queryFn: async ({ signal }) => {
      try {
        const result = await listExecutions(page, signal);
        if (!signal.aborted) {
          setScopeChecked(true);
          if (recheckScope && selected) {
            const previous = client.getQueryData(listOptions.queryKey);
            if (
              previous?.items.some((row) => row.execution_id === selected) &&
              !result.items.some((row) => row.execution_id === selected)
            )
              setAccessLost(true);
          }
        }
        return result;
      } catch (error) {
        if (!signal.aborted && denied(error)) setListDenied(true);
        throw error;
      }
    },
  });
  const trace = useQuery({
    ...traceOptions,
    enabled: !!selected && !accessLost && !listDenied && (!recheckScope || scopeChecked),
    refetchOnMount: recheckScope ? "always" : true,
    queryFn: async ({ signal }) => {
      try {
        const result = await getExecutionTrace(selected, signal);
        if (result.summary.execution_id !== selected)
          throw new ApiError("invalid_response", "The audit response is invalid.");
        return result;
      } catch (error) {
        if (!signal.aborted && denied(error)) setAccessLost(true);
        throw error;
      }
    },
  });
  useEffect(() => {
    if (!accessLost && !listDenied) return;
    const scope = { queryKey: executionScopeKey(sessionId) };
    void client.cancelQueries(scope);
    client.removeQueries(scope);
  }, [accessLost, listDenied, client, sessionId]);
  useEffect(() => {
    if (accessLost) setParams({});
  }, [accessLost, setParams]);

  const unauthorized = accessLost || listDenied || denied(discovery.error) || denied(trace.error);
  const expired = [discovery.error, trace.error].some(
    (error) => error instanceof ApiError && error.status === 401,
  );
  const visibleList = !unauthorized && !expired ? discovery.data : undefined;
  const history =
    !unauthorized && !expired && selected && (!recheckScope || scopeChecked)
      ? trace.data
      : undefined;
  const records = history?.timeline ?? [];
  const displayed = records.filter((event) => matchesAudit(event, search, category));
  const historyLink = historyDestination(role)?.route ?? "/";
  const columns: RecordColumn<ExecutionListItem>[] = [
    {
      label: "Execution",
      render: (row) => <IdentifierText value={row.execution_id} label="execution ID" />,
    },
    { label: "Status", render: (row) => row.status },
    {
      label: "Audit",
      render: (row) => (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => selectExecution(row.execution_id)}
        >
          Select execution<span className="sr-only"> {row.execution_id}</span>
        </Button>
      ),
    },
  ];

  return (
    <PageContainer>
      <PageHeader
        section="Recorded activity"
        title={
          role === "CUSTOMER"
            ? "My Audit Center"
            : role === "APPROVER"
              ? "Scoped Audit Center"
              : "Audit Center"
        }
        description="Inspect recorded audit events for one authorized execution. This is not a complete enterprise audit history."
        actions={
          <Button asChild variant="outline">
            <Link to={historyLink}>Execution History</Link>
          </Button>
        }
      />
      {unauthorized ? (
        <div className="space-y-3">
          <EmptyState
            title="Audit unavailable"
            description="This execution could not be found in your authorized scope. Select another authorized execution."
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setAccessLost(false);
              setListDenied(false);
              void discovery.refetch();
            }}
          >
            Return to authorized discovery
          </Button>
        </div>
      ) : expired ? (
        <ErrorState
          title="Sign-in required"
          description="Sign in again before viewing audit events."
        />
      ) : (
        <div className="min-w-0 space-y-7">
          <PageSection
            title="Authorized execution discovery"
            description="Select one execution to load its recorded audit events."
            actions={
              <Button
                type="button"
                variant="outline"
                disabled={discovery.isFetching}
                onClick={() => void discovery.refetch()}
              >
                Refresh discovery
              </Button>
            }
          >
            {discovery.isPending ? (
              <LoadingState label="Loading authorized executions" />
            ) : discovery.isError && !visibleList ? (
              <ErrorState
                title="Execution discovery unavailable"
                description="The authorized execution list could not be loaded."
              />
            ) : visibleList ? (
              <div className="space-y-4">
                {discovery.isError && (
                  <ErrorState
                    title="Could not refresh execution discovery"
                    description="Previously loaded records may be out of date."
                  />
                )}
                {visibleList.items.length ? (
                  <RecordTable
                    caption="Authorized execution discovery"
                    rows={visibleList.items}
                    columns={columns}
                    rowId={(row) => row.execution_id}
                  />
                ) : (
                  <EmptyState
                    title="No executions on this page"
                    description="No authorized executions were returned for this page."
                  />
                )}
                <nav
                  aria-label="Execution discovery pagination"
                  className="flex flex-wrap items-center gap-3"
                >
                  <Button
                    type="button"
                    variant="outline"
                    disabled={offset === 0}
                    onClick={() => {
                      setScopeChecked(false);
                      setOffset(Math.max(0, offset - pageSize));
                    }}
                  >
                    Previous page
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={offset + pageSize >= visibleList.total}
                    onClick={() => {
                      setScopeChecked(false);
                      setOffset(offset + pageSize);
                    }}
                  >
                    Next page
                  </Button>
                  <span className="text-sm text-muted-foreground">
                    {visibleList.items.length} loaded on this page · {visibleList.total} executions
                    in scope
                  </span>
                </nav>
              </div>
            ) : null}
          </PageSection>
          <PageSection
            title="Selected execution"
            description="Counts and filters below cover only loaded events for this execution."
          >
            {!rawSelection ? (
              <EmptyState
                title="No execution selected"
                description="Choose an authorized execution above or follow a direct link."
              />
            ) : !selected ? (
              <EmptyState
                title="Invalid execution identifier"
                description="Select an authorized execution from the list."
              />
            ) : (
              <div className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5">
                <p className="min-w-0">
                  Execution ID:{" "}
                  <IdentifierWithCopy value={selected} label="execution ID" sessionId={sessionId} />
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button asChild variant="outline" size="sm">
                    <Link to={`/resolution/executions/${selected}`}>Open execution detail</Link>
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <Link to={`/verification?execution=${selected}`}>Verification Center</Link>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={trace.isFetching}
                    onClick={() => void trace.refetch()}
                  >
                    Refresh audit
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => selectExecution("")}
                  >
                    Clear selection
                  </Button>
                </div>
                {trace.isPending || (recheckScope && !scopeChecked) ? (
                  <LoadingState label="Loading audit events" />
                ) : trace.isError && !history ? (
                  <ErrorState
                    title="Audit service unavailable"
                    description="The selected execution’s audit events could not be loaded."
                  />
                ) : history ? (
                  <div className="space-y-5">
                    {trace.isError && (
                      <ErrorState
                        title="Could not refresh audit"
                        description="Previously loaded events may be out of date."
                      />
                    )}
                    <p role="status" className="text-sm">
                      {records.length} loaded audit event(s) for this execution · {displayed.length}{" "}
                      matching loaded events
                    </p>
                    {records.length ? (
                      <>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-1">
                            <Label htmlFor="audit-search">Search loaded events</Label>
                            <Input
                              id="audit-search"
                              type="search"
                              autoComplete="off"
                              value={search}
                              onChange={(event) => setSearch(event.target.value)}
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="audit-category">Event category</Label>
                            <select
                              id="audit-category"
                              className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-2 focus-visible:outline-ring"
                              value={category}
                              onChange={(event) => setCategory(event.target.value)}
                            >
                              <option value="">All categories</option>
                              {categories.map((item) => (
                                <option key={item} value={item}>
                                  {item}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                        {displayed.length ? (
                          <section aria-label="Recorded audit event timeline" className="space-y-3">
                            <p className="text-sm text-muted-foreground">
                              Events retain the order returned by the audit service, including
                              repeated events and equal timestamps. A tool invocation alone does not
                              prove an operation was committed.
                            </p>
                            <ol className="space-y-3">
                              {displayed.map((event) => (
                                <li
                                  key={event.event_id}
                                  className="min-w-0 rounded-md border border-border p-4 text-sm"
                                >
                                  <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div>
                                      <p className="font-semibold">
                                        {eventLabel(event.event_type)}
                                      </p>
                                      <p className="text-muted-foreground">
                                        {eventCategory(event.event_type)} · Sequence{" "}
                                        {event.sequence_number}
                                      </p>
                                    </div>
                                    <time className="text-muted-foreground">
                                      {utc(event.occurred_at)}
                                    </time>
                                  </div>
                                  <p className="mt-1 text-muted-foreground">
                                    Recorded actor: {event.actor_category}
                                  </p>
                                  <details className="mt-3 rounded-md border border-border p-3">
                                    <summary className="cursor-pointer font-medium focus-visible:outline-2 focus-visible:outline-ring">
                                      Inspect recorded event{" "}
                                      <span className="sr-only">{event.event_id}</span>
                                    </summary>
                                    <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                                      <div className="min-w-0">
                                        <dt className="text-muted-foreground">Event ID</dt>
                                        <dd className="font-mono wrap-anywhere">
                                          {event.event_id}
                                        </dd>
                                      </div>
                                      <div className="min-w-0">
                                        <dt className="text-muted-foreground">
                                          Recorded event type
                                        </dt>
                                        <dd className="font-mono wrap-anywhere">
                                          {event.event_type}
                                        </dd>
                                      </div>
                                      {event.operation_id && (
                                        <div className="min-w-0">
                                          <dt className="text-muted-foreground">Operation ID</dt>
                                          <dd className="font-mono wrap-anywhere">
                                            {event.operation_id}
                                          </dd>
                                        </div>
                                      )}
                                      {event.correlation_id && (
                                        <div className="min-w-0">
                                          <dt className="text-muted-foreground">Correlation ID</dt>
                                          <dd className="font-mono wrap-anywhere">
                                            {event.correlation_id}
                                          </dd>
                                        </div>
                                      )}
                                      {safeEventMetadata(event).map(({ label, value }) => (
                                        <div key={label} className="min-w-0">
                                          <dt className="capitalize text-muted-foreground">
                                            {label}
                                          </dt>
                                          <dd className="font-mono wrap-anywhere">{value}</dd>
                                        </div>
                                      ))}
                                    </dl>
                                  </details>
                                </li>
                              ))}
                            </ol>
                          </section>
                        ) : (
                          <EmptyState
                            title="No matching loaded events"
                            description="Change or clear the filters to see the returned events."
                          />
                        )}
                      </>
                    ) : (
                      <EmptyState
                        title="No audit events returned"
                        description="An empty trace does not establish that no operation occurred."
                      />
                    )}
                  </div>
                ) : null}
              </div>
            )}
          </PageSection>
        </div>
      )}
    </PageContainer>
  );
}
