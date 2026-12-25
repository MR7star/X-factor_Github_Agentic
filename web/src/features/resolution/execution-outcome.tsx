import type { ExecutionView } from "@/api/generated";
import { Link } from "react-router";
import { CopyButton } from "@/components/shared/copy-button";
import { IdentifierText } from "@/components/shared/identifier";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";

const date = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});
function displayTime(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? "Unavailable" : date.format(parsed);
}

export function ExecutionOutcome({
  execution,
  sessionId,
  detail = false,
  onRefresh,
  refreshing = false,
}: {
  execution: ExecutionView;
  sessionId: string;
  detail?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  const paused =
    execution.status === "PAUSED_FOR_APPROVAL" || execution.status === "REQUIRES_APPROVAL";
  const known = new Set([
    "RUNNING",
    "PAUSED_FOR_APPROVAL",
    "COMPLETED",
    "FAILED",
    "NEEDS_CLARIFICATION",
    "REQUIRES_APPROVAL",
    "UNRESOLVED",
    "LIMIT_REACHED",
    "ESCALATED",
    "CANCELLED",
  ]);
  return (
    <section
      aria-label="Execution outcome"
      className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-4 text-sm leading-6 shadow-card sm:p-6 [&_dt]:mb-1.5 [&_dt]:text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Execution outcome</h2>
        <StatusBadge kind="execution" status={execution.status} />
      </div>
      {execution.final_response && (
        <div className="rounded-lg bg-muted/65 p-4 sm:p-5">
          <h3 className="text-xs font-medium text-muted-foreground">Agent response</h3>
          <p className="mt-2 max-w-[78ch] whitespace-pre-wrap wrap-anywhere text-base leading-7">
            {execution.final_response}
          </p>
        </div>
      )}
      {!known.has(execution.status) && (
        <p className="text-sm">
          The service returned an unrecognized status. Inspect the record before taking another
          action.
        </p>
      )}
      {paused && (
        <p className="text-sm">
          This execution is paused. The owning customer can resume after an authorized approval is
          recorded.
        </p>
      )}
      {execution.status === "RUNNING" && (
        <p className="text-sm">
          The server reports this execution as running. Refresh its record for a newer persisted
          status.
        </p>
      )}
      {execution.status === "COMPLETED" && (
        <p className="text-sm">
          The server reports that this execution completed. Review its response and your enterprise
          records for the actual result.
        </p>
      )}
      {execution.status === "FAILED" && (
        <p className="text-sm">
          The server reports that this execution failed. This status alone does not prove that no
          intermediate operation occurred.
        </p>
      )}
      <dl className="grid gap-4 border-t border-border pt-4 text-sm sm:grid-cols-2 xl:grid-cols-4 [&_dt]:mb-1 [&_dt]:text-xs">
        <div className="min-w-0">
          <dt className="text-muted-foreground">Execution ID</dt>
          <dd className="flex flex-wrap items-center gap-2 font-mono wrap-anywhere">
            <IdentifierText value={execution.execution_id} label="execution ID" />
            <CopyButton label="execution ID" value={execution.execution_id} sessionId={sessionId} />
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Created (UTC)</dt>
          <dd>
            <time dateTime={execution.created_at}>{displayTime(execution.created_at)}</time>
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Updated (UTC)</dt>
          <dd>
            <time dateTime={execution.updated_at}>{displayTime(execution.updated_at)}</time>
          </dd>
        </div>
        {execution.approval_id && (
          <div className="min-w-0">
            <dt className="text-muted-foreground">Approval reference</dt>
            <dd>
              <IdentifierText value={execution.approval_id} label="approval ID" />
            </dd>
          </div>
        )}
      </dl>
      <div>
        <h3 className="text-sm font-medium">Submitted request</h3>
        <p className="mt-2 whitespace-pre-wrap wrap-anywhere text-sm">{execution.request}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {!detail && (
          <Button variant="outline" asChild>
            <Link to={`/resolution/executions/${execution.execution_id}`}>
              View execution record
            </Link>
          </Button>
        )}
        {onRefresh && (
          <Button variant="outline" disabled={refreshing} onClick={onRefresh}>
            Refresh status
          </Button>
        )}
      </div>
    </section>
  );
}
