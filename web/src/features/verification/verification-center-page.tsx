import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { ApiError } from "@/api/client";
import { historyDestination } from "@/components/layout/navigation";
import { PageContainer, PageHeader, PageSection } from "@/components/layout/page-layout";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { RecordTable, type RecordColumn } from "@/components/shared/record-table";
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
const selectStyle =
  "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-2 focus-visible:outline-ring";
const outcomes = ["VERIFIED", "FAILED", "INCONCLUSIVE", "NOT_APPLICABLE"] as const;
const labels: Record<string, string> = {
  VERIFIED: "Verified",
  FAILED: "Failed",
  INCONCLUSIVE: "Inconclusive",
  NOT_APPLICABLE: "Not applicable",
};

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
      render: (row) => <IdentifierText value={row.execution_id} label="execution ID" />,
    },
    { label: "Status", render: (row) => row.status },
    {
      label: "Verification",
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
        section="Independent assurance"
        title={
          role === "CUSTOMER"
            ? "My Verification Center"
            : role === "APPROVER"
              ? "Scoped Verification Center"
              : "Verification Center"
        }
        description="Inspect persisted independent verification attempts for one authorized execution at a time. Execution and approval status are separate from verification outcomes."
        actions={
          <Button asChild variant="outline">
            <Link to={historyLink}>Execution History</Link>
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
        <div className="min-w-0 space-y-7">
          <PageSection
            title="Authorized execution discovery"
            description="This page uses the authorized execution list. Select one execution to load its verification attempts."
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
            description="Verification counts and filters below cover only the selected execution."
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
                    <Link to={`/audit?execution=${selected}`}>Audit Center</Link>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={verification.isFetching}
                    onClick={() => void verification.refetch()}
                  >
                    Refresh verification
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
                    <p role="status" className="text-sm">
                      {records.length} loaded attempt(s) for this execution · {displayed.length}{" "}
                      matching loaded attempts
                    </p>
                    <ul
                      aria-label="Loaded verification outcomes"
                      className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4"
                    >
                      {outcomes.map((outcome) => (
                        <li key={outcome} className="rounded-md border border-border p-3 text-sm">
                          <strong>
                            {records.filter((record) => record.status === outcome).length}
                          </strong>{" "}
                          {labels[outcome].toLowerCase()} loaded attempts
                        </li>
                      ))}
                    </ul>
                    {records.length ? (
                      <>
                        <div className="grid gap-3 sm:grid-cols-3">
                          <div className="space-y-1">
                            <Label htmlFor="verification-search">Search loaded attempts</Label>
                            <Input
                              id="verification-search"
                              type="search"
                              autoComplete="off"
                              value={search}
                              onChange={(event) => setSearch(event.target.value)}
                            />
                          </div>
                          <div className="space-y-1">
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
                          <div className="space-y-1">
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
