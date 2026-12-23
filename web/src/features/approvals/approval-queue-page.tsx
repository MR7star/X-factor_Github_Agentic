import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { ApiError } from "@/api/client";
import { PageContainer, PageHeader, PageSection } from "@/components/layout/page-layout";
import { RecordTable } from "@/components/shared/record-table";
import { IdentifierText } from "@/components/shared/identifier";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/features/auth/auth-context";
import { approvalQueueQuery } from "./approval-queries";
import { ApprovalStatus, ApprovalTime, OperationSummary } from "./approval-presentation";
import { listApprovals, type ApprovalRecord } from "./approval-api";

type Filter = "all" | "process_refund" | "process_replacement";

export default function ApprovalQueuePage() {
  const { state } = useAuth();
  if (state.status !== "authenticated") return null;
  return <Queue key={state.sessionId} sessionId={state.sessionId} />;
}

function Queue({ sessionId }: { sessionId: string }) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const client = useQueryClient();
  const [lost, setLost] = useState(false);
  const query = useQuery({
    ...approvalQueueQuery(sessionId),
    enabled: !lost,
    queryFn: async ({ signal }) => {
      try {
        return await listApprovals(signal);
      } catch (error) {
        if (error instanceof ApiError && [403, 404].includes(error.status ?? 0)) setLost(true);
        throw error;
      }
    },
  });
  useEffect(() => {
    if (lost) client.removeQueries({ queryKey: ["session", sessionId, "approvals"] });
  }, [client, lost, sessionId]);
  const denied =
    lost || (query.error instanceof ApiError && [403, 404].includes(query.error.status ?? 0));
  const rows = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return (query.data ?? []).filter((row) => {
      if (filter !== "all" && row.operation !== filter) return false;
      return (
        !term ||
        [row.approval_id, row.execution_id, row.customer_id, row.operation].some((value) =>
          value.toLocaleLowerCase().includes(term),
        )
      );
    });
  }, [filter, query.data, search]);
  const columns = [
    {
      label: "Approval",
      render: (row: ApprovalRecord) => (
        <Link
          aria-label={row.approval_id}
          className="font-mono text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          to={`/approvals/${row.approval_id}`}
        >
          <IdentifierText value={row.approval_id} label="approval ID" />
        </Link>
      ),
    },
    {
      label: "Requested operation",
      render: (row: ApprovalRecord) => <OperationSummary approval={row} compact />,
    },
    {
      label: "Customer",
      render: (row: ApprovalRecord) => (
        <IdentifierText value={row.customer_id} label="customer ID" />
      ),
    },
    { label: "Status", render: (row: ApprovalRecord) => <ApprovalStatus status={row.status} /> },
    {
      label: "Created (UTC)",
      render: (row: ApprovalRecord) => <ApprovalTime value={row.created_at} />,
    },
    {
      label: "Expires (UTC)",
      render: (row: ApprovalRecord) => <ApprovalTime value={row.expires_at} />,
    },
  ];
  return (
    <PageContainer>
      <PageHeader
        section="Management"
        title="Human Approval Center"
        description="Pending approvals within your current authorized scope. The server determines which records you may inspect and decide."
        actions={
          <Button
            variant="outline"
            disabled={query.isFetching || denied}
            onClick={() => void query.refetch()}
          >
            Refresh queue
          </Button>
        }
      />
      {denied ? (
        <EmptyState
          title="Approval queue unavailable"
          description="This account is not authorized to inspect the approval queue."
        />
      ) : query.isPending ? (
        <LoadingState label="Loading approval queue" />
      ) : query.isError ? (
        <div className="space-y-3">
          <ErrorState
            title="Approval queue unavailable"
            description="The queue could not be loaded. No decision was submitted."
          />
          <Button variant="outline" onClick={() => void query.refetch()}>
            Retry queue read
          </Button>
        </div>
      ) : (
        <PageSection
          title="Actionable requests"
          description="Only unexpired pending approvals returned by the server are loaded. This is not a historical approval inventory."
        >
          <div className="mb-4 grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_12rem_auto] sm:items-end">
            <div className="min-w-0">
              <Label htmlFor="approval-search">Search loaded approvals</Label>
              <Input
                id="approval-search"
                className="mt-1"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Approval, execution, or customer ID"
              />
            </div>
            <div>
              <Label htmlFor="approval-operation">Operation</Label>
              <select
                id="approval-operation"
                className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={filter}
                onChange={(event) => setFilter(event.target.value as Filter)}
              >
                <option value="all">All operations</option>
                <option value="process_refund">Refunds</option>
                <option value="process_replacement">Replacements</option>
              </select>
            </div>
            <Button
              variant="outline"
              disabled={!search && filter === "all"}
              onClick={() => {
                setSearch("");
                setFilter("all");
              }}
            >
              Reset
            </Button>
          </div>
          <p role="status" className="mb-4 text-sm text-muted-foreground">
            {rows.length} displayed · {query.data.length} loaded authorized pending approvals
          </p>
          {query.data.length === 0 ? (
            <EmptyState
              title="No actionable approvals"
              description="The server returned no unexpired pending approvals for this account."
            />
          ) : rows.length === 0 ? (
            <EmptyState
              title="No matching loaded approvals"
              description="Adjust the local search or operation filter. No additional server search was performed."
            />
          ) : (
            <RecordTable
              caption="Actionable approvals"
              rows={rows}
              columns={columns}
              rowId={(row) => row.approval_id}
            />
          )}
        </PageSection>
      )}
    </PageContainer>
  );
}
