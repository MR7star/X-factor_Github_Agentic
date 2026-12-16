import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ApiError } from "@/api/client";
import { PageContainer, PageHeader } from "@/components/layout/page-layout";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth/auth-context";
import { getExecution, isExecutionId } from "./execution-api";
import { ExecutionOutcome } from "./execution-outcome";
import { executionQuery, executionTraceQuery } from "./execution-queries";
import { ExecutionTimeline } from "./execution-timeline";
import { getExecutionTrace } from "./execution-trace";

function isAccessDenied(error: unknown): boolean {
  return error instanceof ApiError && [403, 404].includes(error.status ?? 0);
}

export default function ExecutionDetailPage() {
  const { state } = useAuth();
  const { executionId = "" } = useParams();
  if (state.status !== "authenticated") return null;
  return (
    <Detail
      key={`${state.sessionId}:${executionId}`}
      id={executionId}
      sessionId={state.sessionId}
      customer={state.account.role === "CUSTOMER"}
    />
  );
}

function Detail({ id, sessionId, customer }: { id: string; sessionId: string; customer: boolean }) {
  const client = useQueryClient();
  const [accessLost, setAccessLost] = useState(false);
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
    queryFn: ({ signal }) => guarded(getExecution(id, signal)),
  });
  const trace = useQuery({
    ...executionTraceQuery(sessionId, id),
    enabled: permitted,
    queryFn: ({ signal }) => guarded(getExecutionTrace(id, signal)),
  });
  useEffect(() => {
    if (!accessLost) return;
    client.removeQueries({ queryKey: executionQuery(sessionId, id).queryKey, exact: true });
    client.removeQueries({ queryKey: executionTraceQuery(sessionId, id).queryKey, exact: true });
  }, [accessLost, client, id, sessionId]);
  const concealed =
    !isExecutionId(id) || accessLost || [query.error, trace.error].some(isAccessDenied);
  return (
    <PageContainer>
      <PageHeader
        section="Resolution"
        title="Execution record"
        description="The latest persisted status available to your account."
        actions={
          <Button asChild variant="outline">
            <Link to={customer ? "/resolution" : "/"}>
              {customer ? "Resolution workspace" : "Back to overview"}
            </Link>
          </Button>
        }
      />
      {concealed ? (
        <EmptyState
          title="Execution unavailable"
          description="This record could not be found in your authorized scope."
        />
      ) : query.isPending ? (
        <LoadingState label="Loading execution record" />
      ) : query.isError ? (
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
          }}
          refreshing={query.isFetching || trace.isFetching}
        />
      )}
      {query.isSuccess && !concealed && (
        <div className="mt-6 space-y-6">
          {trace.isPending ? (
            <LoadingState label="Loading recorded activity" />
          ) : trace.isError ? (
            <ErrorState
              title="Recorded activity unavailable"
              description="The execution summary is available, but its authorized event history could not be loaded."
            />
          ) : (
            <>
              <ExecutionTimeline events={trace.data.timeline} />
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
