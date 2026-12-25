import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ApiError } from "@/api/client";
import { PageContainer, PageHeader } from "@/components/layout/page-layout";
import { historyDestination } from "@/components/layout/navigation";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth/auth-context";
import { CustomerApprovalPanel } from "@/features/approvals/customer-approval-panel";
import { customerApprovalQuery } from "@/features/approvals/approval-queries";
import { getExecution, isExecutionId } from "./execution-api";
import { getVerificationHistory } from "./execution-evidence";
import { ExecutionOutcome } from "./execution-outcome";
import {
  executionQuery,
  executionTraceQuery,
  executionVerificationQuery,
} from "./execution-queries";
import { ExecutionTimeline, RecordedStages } from "./execution-timeline";
import { eventLabel, getExecutionTrace } from "./execution-trace";
import { ResolutionEvidence, VerificationEvidence } from "./resolution-evidence";

function isAccessDenied(error: unknown): boolean {
  return error instanceof ApiError && [403, 404].includes(error.status ?? 0);
}

export default function ExecutionDetailPage() {
  const { state } = useAuth();
  const { executionId = "" } = useParams();
  if (state.status !== "authenticated") return null;
  const history = historyDestination(state.account.role);
  return (
    <Detail
      key={`${state.sessionId}:${executionId}`}
      id={executionId}
      sessionId={state.sessionId}
      customer={state.account.role === "CUSTOMER"}
      customerId={state.account.customer_id}
      history={history}
      recheckScope={state.account.role === "APPROVER"}
    />
  );
}

function Detail({
  id,
  sessionId,
  customer,
  customerId,
  history,
  recheckScope,
}: {
  id: string;
  sessionId: string;
  customer: boolean;
  customerId: string | null;
  history: ReturnType<typeof historyDestination>;
  recheckScope: boolean;
}) {
  const client = useQueryClient();
  const [accessLost, setAccessLost] = useState(false);
  const [scopeChecked, setScopeChecked] = useState(false);
  const permitted = isExecutionId(id) && !accessLost;
  async function guarded<T>(read: Promise<T>): Promise<T> {
    try {
      return await read;
    } catch (error) {
      if (isAccessDenied(error)) setAccessLost(true);
      throw error;
    }
  }
  const query = useQuery({
    ...executionQuery(sessionId, id),
    enabled: permitted,
    refetchOnMount: recheckScope ? "always" : true,
    queryFn: async ({ signal }) => {
      const data = await guarded(getExecution(id, signal));
      if (!signal.aborted) setScopeChecked(true);
      return data;
    },
  });
  const trace = useQuery({
    ...executionTraceQuery(sessionId, id),
    enabled: permitted,
    queryFn: ({ signal }) => guarded(getExecutionTrace(id, signal)),
  });
  const verification = useQuery({
    ...executionVerificationQuery(sessionId, id),
    enabled: permitted,
    queryFn: ({ signal }) => guarded(getVerificationHistory(id, signal)),
  });
  useEffect(() => {
    if (!accessLost) return;
    client.removeQueries({ queryKey: executionQuery(sessionId, id).queryKey, exact: true });
    client.removeQueries({ queryKey: executionTraceQuery(sessionId, id).queryKey, exact: true });
    client.removeQueries({
      queryKey: executionVerificationQuery(sessionId, id).queryKey,
      exact: true,
    });
    client.removeQueries({ queryKey: customerApprovalQuery(sessionId, id).queryKey, exact: true });
  }, [accessLost, client, id, sessionId]);
  const concealed =
    !isExecutionId(id) ||
    accessLost ||
    [query.error, trace.error, verification.error].some(isAccessDenied);
  const scopePending = recheckScope && !scopeChecked;
  const approvalEvent = trace.isSuccess
    ? trace.data.timeline.filter((event) => event.event_type.startsWith("APPROVAL_")).at(-1)
    : undefined;
  return (
    <PageContainer>
      <PageHeader
        section="Resolution"
        title="Execution record"
        description="The latest persisted status available to your account."
        actions={
          <div className="flex min-w-0 flex-wrap gap-2 [&_a]:min-h-9 [&_a]:px-3 [&_a]:text-[0.8125rem]">
            {history && (
              <Button asChild variant="outline">
                <Link to={history.route}>{history.label}</Link>
              </Button>
            )}
            {!concealed && !scopePending && query.isSuccess && (
              <Button asChild variant="outline">
                <Link to={`/verification?execution=${id}`}>Verification Center</Link>
              </Button>
            )}
            {!concealed && !scopePending && query.isSuccess && (
              <Button asChild variant="outline">
                <Link to={`/audit?execution=${id}`}>Audit Center</Link>
              </Button>
            )}
            <Button asChild variant="outline">
              <Link to={customer ? "/resolution" : "/"}>
                {customer ? "Resolution workspace" : "Back to overview"}
              </Link>
            </Button>
          </div>
        }
      />
      {concealed ? (
        <EmptyState
          title="Execution unavailable"
          description="This record could not be found in your authorized scope."
        />
      ) : query.isPending || (scopePending && query.isFetching) ? (
        <LoadingState label="Loading execution record" />
      ) : query.isError || scopePending ? (
        <ErrorState
          title="Execution record unavailable"
          description="The record could not be loaded. No new resolution request was submitted."
        />
      ) : (
        <ExecutionOutcome
          execution={query.data}
          sessionId={sessionId}
          detail
          onRefresh={() => {
            void query.refetch();
            void trace.refetch();
            void verification.refetch();
          }}
          refreshing={query.isFetching || trace.isFetching || verification.isFetching}
        />
      )}
      {query.isSuccess && !concealed && !scopePending && (
        <section
          aria-label="Resolution checkpoints"
          className="my-6 grid min-w-0 divide-y divide-border overflow-hidden rounded-lg border border-border bg-muted/40 sm:grid-cols-3 sm:divide-x sm:divide-y-0"
        >
          <div className="min-w-0 px-4 py-4 sm:px-5">
            <p className="mb-2 text-xs font-medium text-muted-foreground">Execution</p>
            <StatusBadge kind="execution" status={query.data.status} />
          </div>
          <div className="min-w-0 px-4 py-4 sm:px-5">
            <p className="mb-2 text-xs font-medium text-muted-foreground">Human approval</p>
            <p className="text-sm font-medium">
              {approvalEvent
                ? `Recorded: ${eventLabel(approvalEvent.event_type)}`
                : query.data.status === "PAUSED_FOR_APPROVAL"
                  ? "Awaiting decision or resume"
                  : query.data.approval_id
                    ? "Approval reference recorded"
                    : "No approval reference recorded"}
            </p>
          </div>
          <div className="min-w-0 px-4 py-4 sm:px-5">
            <p className="mb-2 text-xs font-medium text-muted-foreground">
              Independent verification
            </p>
            {verification.isSuccess && verification.data.results.length ? (
              <p className="text-sm font-medium">
                Recorded outcomes:{" "}
                {[...new Set(verification.data.results.map((record) => record.status))]
                  .map((status) => status.toLowerCase().replaceAll("_", " "))
                  .join(", ")}
              </p>
            ) : (
              <p className="text-sm font-medium">
                {verification.isPending
                  ? "Loading..."
                  : verification.isError
                    ? "Unavailable"
                    : "No recorded attempts"}
              </p>
            )}
          </div>
        </section>
      )}
      {query.isSuccess && !concealed && !scopePending && customer && customerId && (
        <CustomerApprovalPanel
          execution={query.data}
          sessionId={sessionId}
          customerId={customerId}
          trace={trace.isSuccess ? trace.data : null}
          onAccessLost={() => setAccessLost(true)}
        />
      )}
      {query.isSuccess && !concealed && !scopePending && (
        <div className="mt-6">
          {verification.isPending ? (
            <LoadingState label="Loading independent verification" />
          ) : verification.isError ? (
            <div className="space-y-3">
              <ErrorState
                title="Independent verification unavailable"
                description="Recorded verification results could not be loaded. The execution and activity evidence remain available."
              />
              <Button type="button" variant="outline" onClick={() => void verification.refetch()}>
                Retry verification read
              </Button>
            </div>
          ) : (
            <VerificationEvidence
              history={verification.data}
              onRetry={() => void verification.refetch()}
              refreshing={verification.isFetching}
            />
          )}
        </div>
      )}
      {query.isSuccess && !concealed && !scopePending && (
        <div className="mt-7 space-y-7">
          {trace.isPending ? (
            <LoadingState label="Loading recorded activity" />
          ) : trace.isError ? (
            <ErrorState
              title="Recorded activity unavailable"
              description="The execution summary is available, but its authorized event history could not be loaded."
            />
          ) : (
            <>
              <RecordedStages events={trace.data.timeline} />
              <details
                className="rounded-lg border border-border bg-card px-4 py-4 sm:px-5"
                open={trace.data.timeline.length <= 6}
              >
                <summary className="cursor-pointer text-sm font-medium transition-colors hover:text-muted-foreground focus-visible:outline-2">
                  Agent activity and technical log
                </summary>
                <div className="mt-3">
                  <ExecutionTimeline events={trace.data.timeline} />
                </div>
              </details>
              <ResolutionEvidence
                trace={trace.data}
                verification={verification.isSuccess ? verification.data : null}
                status={query.data.status}
              />
              {trace.data.timeline.some((event) =>
                ["RETRY_SCHEDULED", "RECOVERY_ATTEMPTED", "CHECKPOINT_RESTORED"].includes(
                  event.event_type,
                ),
              ) && (
                <p role="status" className="rounded-lg border border-border p-4 text-sm">
                  Recorded retry or recovery activity is present. Repeated tool calls alone are not
                  treated as recovery.
                </p>
              )}
              {trace.data.timeline.some(
                (event) => event.event_type === "VERIFICATION_PERFORMED",
              ) && (
                <p role="status" className="rounded-lg border border-border p-4 text-sm">
                  A verification event was recorded. Consult authorized verification records for its
                  result.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </PageContainer>
  );
}
