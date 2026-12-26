import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { ArrowRight, Check, ClipboardList, RefreshCw, RotateCcw, Search } from "lucide-react";
import { ApiError } from "@/api/client";
import { historyDestination } from "@/components/layout/navigation";
import { PageContainer, PageHeader, PageSection } from "@/components/layout/page-layout";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { RecordTable, type RecordColumn } from "@/components/shared/record-table";
import { StatusBadge } from "@/components/shared/status-badge";
import { requestPreview } from "@/features/execution-history/history-filters";
import { IdentifierText, IdentifierWithCopy } from "@/components/shared/identifier";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/features/auth/auth-context";
import {
  isExecutionId,
  listExecutions,
  type ExecutionListItem,
} from "@/features/resolution/execution-api";
import { getVerificationHistory } from "@/features/resolution/execution-evidence";
import {
  executionPageQuery,
  executionScopeKey,
  executionVerificationQuery,
} from "@/features/resolution/execution-queries";
import { VerificationEvidence } from "@/features/resolution/resolution-evidence";
import { matchesVerification } from "./verification-filters";

const pageSize = 10;
const panelStyle = "min-w-0 rounded-lg border border-border bg-card p-4 sm:p-5";
const selectStyle =
  "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring";
const outcomes = ["VERIFIED", "FAILED", "INCONCLUSIVE", "NOT_APPLICABLE"] as const;
const labels: Record<string, string> = {
  VERIFIED: "Verified",
  FAILED: "Failed",
  INCONCLUSIVE: "Inconclusive",
  NOT_APPLICABLE: "Not applicable",
};
const outcomeDetails = {
  VERIFIED: { description: "The verifier recorded a successful check.", tone: "text-success" },
  FAILED: { description: "The recorded verification did not pass.", tone: "text-destructive" },
  INCONCLUSIVE: { description: "The available evidence was insufficient.", tone: "text-warning" },
  NOT_APPLICABLE: {
    description: "Verification did not apply to this attempt.",
    tone: "text-muted-foreground",
  },
} as const;

function denied(error: unknown) {
  return error instanceof ApiError && [403, 404].includes(error.status ?? 0);
}

export default function VerificationCenterPage() {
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
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [accessLost, setAccessLost] = useState(false);
  const [listDenied, setListDenied] = useState(false);
  const [scopeChecked, setScopeChecked] = useState(false);
  const page = { limit: pageSize, offset };
  const listOptions = executionPageQuery(sessionId, page);
  const recheckScope = role === "APPROVER";
  function selectExecution(id: string) {
    setAccessLost(false);
    setSearch("");
    setStatus("");
    setType("");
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
            ) {
              setAccessLost(true);
            }
          }
        }
        return result;
      } catch (error) {
        if (!signal.aborted && denied(error)) setListDenied(true);
        throw error;
      }
    },
  });
  const verificationOptions = executionVerificationQuery(sessionId, selected);
  const verification = useQuery({
    ...verificationOptions,
    enabled: !!selected && !accessLost && !listDenied && (!recheckScope || scopeChecked),
    refetchOnMount: recheckScope ? "always" : true,
    queryFn: async ({ signal }) => {
      try {
        return await getVerificationHistory(selected, signal);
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
  const unauthorized =
    accessLost || listDenied || denied(discovery.error) || denied(verification.error);
  const expired = [discovery.error, verification.error].some(
    (error) => error instanceof ApiError && error.status === 401,
  );
  const visibleList = !unauthorized && !expired ? discovery.data : undefined;
  const history =
    !unauthorized && !expired && selected && (!recheckScope || scopeChecked)
      ? verification.data
      : undefined;
  const records = history?.results ?? [];
  const displayed = records.filter((record) => matchesVerification(record, search, status, type));
  const types = [...new Set(records.map((record) => record.verification_type))];
  const historyLink = historyDestination(role)?.route ?? "/";
  const columns: RecordColumn<ExecutionListItem>[] = [
    {
      label: "Execution",
      render: (row) => (
        <div className="grid min-w-0 gap-1 text-left">
          <p className="font-medium wrap-anywhere">
            {requestPreview(row.request) || "No request recorded"}
          </p>
          <span className="text-muted-foreground">
            <IdentifierText value={row.execution_id} label="execution ID" />
          </span>
        </div>
      ),
    },
    { label: "Status", render: (row) => <StatusBadge kind="execution" status={row.status} /> },
    {
      label: "Verification",
      render: (row) => (
        <Button
          type="button"
          size="sm"
          variant={selected === row.execution_id ? "default" : "outline"}
          aria-pressed={selected === row.execution_id}
          aria-label={`Select execution ${row.execution_id}`}
          className="max-w-full whitespace-normal text-left"
          onClick={() => selectExecution(row.execution_id)}
        >
          {selected === row.execution_id ? (
            <Check aria-hidden="true" />
          ) : (
            <ArrowRight aria-hidden="true" />
          )}
          {selected === row.execution_id ? "Selected" : "Select execution"}
          <span className="sr-only"> {row.execution_id}</span>
        </Button>
      ),
    },
  ];

  return (
    <PageContainer className="@container">
      <PageHeader
        section="Independent assurance"
        title={
          role === "CUSTOMER"
            ? "My Verification Center"
            : role === "APPROVER"
              ? "Scoped Verification Center"
              : "Verification Center"
        }
        description="Choose a request to see whether its recorded operation was independently verified, and inspect the evidence behind each attempt."
        actions={
          <Button asChild variant="outline">
            <Link to={historyLink}>
              <ClipboardList aria-hidden="true" /> Execution History
            </Link>
          </Button>
        }
      />
      {unauthorized ? (
        <div className="space-y-3">
          <EmptyState
            title="Verification unavailable"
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
          description="Sign in again before viewing verification records."
        />
      ) : (
        <div className="grid min-w-0 gap-6">
          <PageSection
            title="Choose a request"
            description="Choose a request to view its verification records."
            className={panelStyle}
            actions={
              <Button
                type="button"
                variant="outline"
                disabled={discovery.isFetching}
                onClick={() => void discovery.refetch()}
              >
                <RefreshCw aria-hidden="true" /> Refresh requests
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
                  className="flex flex-wrap items-center gap-2"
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
                  <span className="min-w-0 flex-[1_1_12rem] text-sm text-muted-foreground sm:text-right">
                    {visibleList.items.length} loaded on this page · {visibleList.total} executions
                    in scope
                  </span>
                </nav>
              </div>
            ) : null}
          </PageSection>
          <PageSection
            title="Selected execution"
            description="Verification outcomes refer to this request only. Completion or approval alone does not prove verification passed."
            className={panelStyle}
          >
            {!rawSelection ? (
              <EmptyState
                title="No execution selected"
                description="Choose an authorized execution above or follow a link from its detail page."
              />
            ) : !selected ? (
              <EmptyState
                title="Invalid execution identifier"
                description="Select an authorized execution from the list."
              />
            ) : (
              <div className="grid min-w-0 gap-4">
                <p className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm font-medium">
                  Execution ID:{" "}
                  <IdentifierWithCopy value={selected} label="execution ID" sessionId={sessionId} />
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button asChild variant="outline" size="sm">
                    <Link to={`/resolution/executions/${selected}`}>Open execution detail</Link>
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <Link to={`/audit?execution=${selected}`}>Audit Center</Link>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={verification.isFetching}
                    onClick={() => void verification.refetch()}
                  >
                    <RefreshCw aria-hidden="true" /> Refresh verification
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
                {verification.isPending || (recheckScope && !scopeChecked) ? (
                  <LoadingState label="Loading verification attempts" />
                ) : verification.isError && !history ? (
                  <ErrorState
                    title="Verification service unavailable"
                    description="The selected execution’s verification attempts could not be loaded."
                  />
                ) : history ? (
                  <div className="space-y-5">
                    {verification.isError && (
                      <ErrorState
                        title="Could not refresh verification"
                        description="Previously loaded attempts may be out of date."
                      />
                    )}
                    <p
                      role="status"
                      className="rounded-lg border border-border bg-muted/40 p-3 text-sm font-medium"
                    >
                      {records.length} loaded attempt(s) for this execution · {displayed.length}{" "}
                      matching loaded attempts
                    </p>
                    <ul
                      aria-label="Loaded verification outcomes"
                      className="grid gap-5 @lg:grid-cols-2 @4xl:grid-cols-4"
                    >
                      {outcomes.map((outcome) => (
                        <li
                          key={outcome}
                          className="grid min-w-0 content-start gap-2 border-s-2 border-border ps-4 text-sm"
                        >
                          <strong
                            className={`text-2xl leading-8 font-semibold tabular-nums ${outcomeDetails[outcome].tone}`}
                          >
                            {records.filter((record) => record.status === outcome).length}
                          </strong>{" "}
                          <span className="font-medium first-letter:uppercase">
                            {labels[outcome].toLowerCase()} loaded attempts
                          </span>
                          <p className="text-xs leading-5 text-muted-foreground">
                            {outcomeDetails[outcome].description}
                          </p>
                        </li>
                      ))}
                    </ul>
                    {records.some(
                      (record) => !outcomes.some((outcome) => outcome === record.status),
                    ) && (
                      <p className="text-sm text-muted-foreground">
                        Some attempts report an unfamiliar outcome. Review their recorded evidence
                        below.
                      </p>
                    )}
                    {records.length ? (
                      <>
                        <div className="grid gap-4 rounded-lg border border-border p-4 @2xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
                          <div className="grid min-w-0 gap-2">
                            <Label htmlFor="verification-search">Search loaded attempts</Label>
                            <div className="relative">
                              <Search
                                aria-hidden="true"
                                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                              />
                              <Input
                                className="pl-9"
                                id="verification-search"
                                type="search"
                                autoComplete="off"
                                placeholder="Search evidence or ID"
                                value={search}
                                onChange={(event) => setSearch(event.target.value)}
                              />
                            </div>
                          </div>
                          <div className="grid min-w-0 gap-2">
                            <Label htmlFor="verification-outcome">Outcome</Label>
                            <select
                              id="verification-outcome"
                              className={selectStyle}
                              value={status}
                              onChange={(event) => setStatus(event.target.value)}
                            >
                              <option value="">All outcomes</option>
                              {outcomes.map((value) => (
                                <option key={value} value={value}>
                                  {labels[value]}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="grid min-w-0 gap-2">
                            <Label htmlFor="verification-type">Verification type</Label>
                            <select
                              id="verification-type"
                              className={selectStyle}
                              value={type}
                              onChange={(event) => setType(event.target.value)}
                            >
                              <option value="">All types</option>
                              {types.map((value) => (
                                <option key={value} value={value}>
                                  {value}
                                </option>
                              ))}
                            </select>
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            className="self-end"
                            onClick={() => {
                              setSearch("");
                              setStatus("");
                              setType("");
                            }}
                          >
                            <RotateCcw aria-hidden="true" /> Reset filters
                          </Button>
                        </div>
                        {displayed.length ? (
                          <VerificationEvidence
                            history={{ execution_id: selected, results: displayed }}
                            onRetry={() => void verification.refetch()}
                            refreshing={verification.isFetching}
                          />
                        ) : (
                          <EmptyState
                            title="No matching loaded attempts"
                            description="Change or clear the filters to see the returned records."
                          />
                        )}
                      </>
                    ) : (
                      <EmptyState
                        title="No verification records returned"
                        description="No persisted independent verification attempts were returned for this execution. This does not mean verification passed."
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
