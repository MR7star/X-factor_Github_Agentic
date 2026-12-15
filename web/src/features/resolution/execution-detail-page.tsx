import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { ApiError } from "@/api/client";
import { PageContainer, PageHeader } from "@/components/layout/page-layout";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth/auth-context";
import { isExecutionId } from "./execution-api";
import { ExecutionOutcome } from "./execution-outcome";
import { executionQuery } from "./execution-queries";

export default function ExecutionDetailPage() {
  const { state } = useAuth();
  const { executionId = "" } = useParams();
  if (state.status !== "authenticated") return null;
  return (
    <Detail
      key={state.sessionId}
      id={executionId}
      sessionId={state.sessionId}
      customer={state.account.role === "CUSTOMER"}
    />
  );
}

function Detail({ id, sessionId, customer }: { id: string; sessionId: string; customer: boolean }) {
  const query = useQuery({ ...executionQuery(sessionId, id), enabled: isExecutionId(id) });
  const concealed =
    !isExecutionId(id) ||
    (query.error instanceof ApiError && [403, 404].includes(query.error.status ?? 0));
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
          onRefresh={() => void query.refetch()}
          refreshing={query.isFetching}
        />
      )}
    </PageContainer>
  );
}
