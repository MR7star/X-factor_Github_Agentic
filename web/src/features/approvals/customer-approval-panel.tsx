import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ExecutionView } from "@/api/generated";
import { ApiError, getSessionGeneration, StaleSessionError } from "@/api/client";
import { queryKeys } from "@/api/query-keys";
import { PageSection } from "@/components/layout/page-layout";
import { AsyncButton } from "@/components/shared/async-button";
import { IdentifierText } from "@/components/shared/identifier";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useInteractions } from "@/features/interactions/interaction-provider";
import { getExecution } from "@/features/resolution/execution-api";
import {
  executionQuery,
  executionTraceQuery,
  executionVerificationQuery,
  executionListKey,
} from "@/features/resolution/execution-queries";
import type { ExecutionTrace } from "@/features/resolution/execution-trace";
import {
  cancelExecution,
  getCustomerApproval,
  resumeExecution,
  type CustomerApproval,
} from "./approval-api";
import { customerApprovalQuery } from "./approval-queries";
import { locallyExpired } from "./approval-format";
import { ApprovalStatus, ApprovalTime } from "./approval-presentation";
import { beginMutation, settleMutation, useMutationGate } from "./mutation-gate";

type Action = "resume" | "cancel";
const terminalExecutions = new Set([
  "COMPLETED",
  "FAILED",
  "ESCALATED",
  "CANCELLED",
  "NEEDS_CLARIFICATION",
  "UNRESOLVED",
  "LIMIT_REACHED",
]);
const finalApprovals = new Set(["REJECTED", "EXPIRED", "CANCELLED", "CONSUMED"]);
type Review = {
  action: Action;
  approvalId: string | null;
  status: string | null;
  executionStatus: string;
  expiresAt: string | null;
};

function ambiguous(error: unknown) {
  return !(error instanceof ApiError && [400, 403, 404, 409, 422].includes(error.status ?? 0));
}

function recordedOperation(trace: ExecutionTrace | null | undefined, approvalId: string | null) {
  const event = trace?.timeline.find(
    (item) => item.event_type === "APPROVAL_REQUESTED" && item.metadata.approval_id === approvalId,
  );
  const operation = event?.metadata.operation;
  return operation === "process_refund"
    ? "Simulated refund"
    : operation === "process_replacement"
      ? "Replacement reservation"
      : null;
}

export function CustomerApprovalPanel({
  execution,
  sessionId,
  customerId,
  trace,
  onAccessLost,
}: {
  execution: ExecutionView;
  sessionId: string;
  customerId: string;
  trace: ExecutionTrace | null;
  onAccessLost: () => void;
}) {
  const id = execution.execution_id;
  const lastDecision = trace?.timeline
    .slice()
    .reverse()
    .find(
      (event) =>
        ["APPROVAL_REJECTED", "APPROVAL_EXPIRED", "APPROVAL_CANCELLED"].includes(
          event.event_type,
        ) && typeof event.metadata.approval_id === "string",
    );
  const client = useQueryClient();
  const { notifyForSession } = useInteractions();
  const [review, setReview] = useState<Review | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const [sessionGeneration] = useState(getSessionGeneration);
  const [, tick] = useState(0);
  const lifecycle = useRef(0);
  const dialogTrigger = useRef<HTMLButtonElement | null>(null);
  const resource = `execution:${id}`;
  const gate = useMutationGate(sessionId, resource);
  const status = useQuery({
    ...customerApprovalQuery(sessionId, id),
    enabled:
      !lost &&
      (execution.status === "PAUSED_FOR_APPROVAL" || !!execution.approval_id || !!lastDecision),
    queryFn: async ({ signal }) => {
      try {
        return await getCustomerApproval(id, signal);
      } catch (error) {
        if (error instanceof ApiError && [403, 404].includes(error.status ?? 0)) {
          setLost(true);
          onAccessLost();
        }
        throw error;
      }
    },
  });
  useEffect(() => {
    const timer = window.setInterval(() => tick((value) => value + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(
    () => () => {
      lifecycle.current += 1;
    },
    [],
  );
  useEffect(() => {
    if (!lost) return;
    client.removeQueries({ queryKey: customerApprovalQuery(sessionId, id).queryKey, exact: true });
  }, [client, id, sessionId, lost]);
  const denied =
    lost || (status.error instanceof ApiError && [403, 404].includes(status.error.status ?? 0));
  const approval = status.isSuccess && !denied ? status.data : null;
  const paused = execution.status === "PAUSED_FOR_APPROVAL";
  const currentBinding =
    execution.customer_id === customerId &&
    !!approval?.approval_id &&
    approval.approval_id === execution.approval_id;
  const suspectedExpiry = !!approval?.expires_at && locallyExpired(approval.expires_at);
  const canResume =
    paused &&
    approval?.status === "APPROVED" &&
    currentBinding &&
    !!approval.expires_at &&
    !suspectedExpiry &&
    gate === "idle";
  const canCancel =
    paused &&
    currentBinding &&
    ["PENDING", "APPROVED"].includes(approval?.status ?? "") &&
    gate === "idle";
  const operation = recordedOperation(trace, approval?.approval_id ?? null);

  function refreshRelated() {
    void client.invalidateQueries({
      queryKey: executionTraceQuery(sessionId, id).queryKey,
      exact: true,
    });
    void client.invalidateQueries({
      queryKey: executionVerificationQuery(sessionId, id).queryKey,
      exact: true,
    });
    void client.invalidateQueries({
      queryKey: executionListKey(sessionId),
    });
    void client.invalidateQueries({
      queryKey: queryKeys.authenticated(sessionId, "dashboard"),
    });
  }

  async function reconcile(): Promise<{
    execution: ExecutionView;
    approval: CustomerApproval;
  } | null> {
    const session = getSessionGeneration();
    try {
      const [freshExecution, freshApproval] = await Promise.all([
        getExecution(id),
        getCustomerApproval(id),
      ]);
      if (session !== getSessionGeneration()) return null;
      if (freshExecution.customer_id !== customerId) {
        onAccessLost();
        return null;
      }
      client.setQueryData(executionQuery(sessionId, id).queryKey, freshExecution);
      client.setQueryData(customerApprovalQuery(sessionId, id).queryKey, freshApproval);
      refreshRelated();
      const resolved =
        terminalExecutions.has(freshExecution.status) ||
        finalApprovals.has(freshApproval.status ?? "");
      if (resolved) settleMutation(sessionId, resource, "idle");
      return { execution: freshExecution, approval: freshApproval };
    } catch (error) {
      if (
        session === getSessionGeneration() &&
        error instanceof ApiError &&
        [403, 404].includes(error.status ?? 0)
      ) {
        setLost(true);
        onAccessLost();
      }
      return null;
    }
  }

  async function refresh() {
    const current = await reconcile();
    if (!current)
      setNotice(
        "The authoritative state could not be retrieved. No mutation will be repeated automatically.",
      );
    else if (
      gate === "uncertain" &&
      current.execution.status === "PAUSED_FOR_APPROVAL" &&
      ["PENDING", "APPROVED"].includes(current.approval.status ?? "")
    )
      setNotice(
        "The record remains paused, but the prior outcome is not proven safe to retry. Seek authorized support before another action.",
      );
    else setNotice("Current execution and approval state refreshed from the server.");
  }

  function open(action: Action, trigger: HTMLButtonElement) {
    if ((action === "resume" && !canResume) || (action === "cancel" && !canCancel)) return;
    setNotice(null);
    dialogTrigger.current = trigger;
    setReview({
      action,
      approvalId: approval?.approval_id ?? null,
      status: approval?.status ?? null,
      executionStatus: execution.status,
      expiresAt: approval?.expires_at ?? null,
    });
  }

  async function confirm() {
    if (
      !review ||
      gate !== "idle" ||
      sessionGeneration !== getSessionGeneration() ||
      !beginMutation(sessionId, resource)
    )
      return;
    const currentReview = review;
    const generation = lifecycle.current;
    const session = getSessionGeneration();
    let submitted = false;
    setReview(null);
    setNotice(
      "Submitting the confirmed action. Leaving this page does not cancel a backend operation already received.",
    );
    try {
      const [beforeExecution, beforeApproval] = await Promise.all([
        getExecution(id),
        getCustomerApproval(id),
      ]);
      if (generation !== lifecycle.current || session !== getSessionGeneration()) {
        settleMutation(sessionId, resource, "idle");
        return;
      }
      if (
        beforeExecution.execution_id !== id ||
        beforeExecution.customer_id !== customerId ||
        beforeExecution.approval_id !== currentReview.approvalId ||
        beforeExecution.status !== currentReview.executionStatus ||
        beforeApproval.approval_id !== currentReview.approvalId ||
        beforeApproval.status !== currentReview.status ||
        beforeApproval.expires_at !== currentReview.expiresAt ||
        (currentReview.action === "resume" &&
          !!beforeApproval.expires_at &&
          locallyExpired(beforeApproval.expires_at))
      ) {
        settleMutation(sessionId, resource, "idle");
        if (generation === lifecycle.current)
          setNotice(
            "The server state changed before submission. No action was sent; refresh the execution record.",
          );
        await reconcile();
        return;
      }
      submitted = true;
      if (currentReview.action === "resume") await resumeExecution(id);
      else await cancelExecution(id);
      settleMutation(sessionId, resource, "uncertain");
      if (session !== getSessionGeneration()) return;
      const current = await reconcile();
      if (generation !== lifecycle.current || session !== getSessionGeneration()) return;
      if (currentReview.action === "cancel" && current?.execution.status === "CANCELLED") {
        setNotice(
          "Cancellation is recorded. This does not reverse any earlier unrelated operation.",
        );
        notifyForSession(sessionId, { severity: "success", title: "Execution cancelled" });
      } else if (
        currentReview.action === "resume" &&
        current &&
        current.execution.status !== "PAUSED_FOR_APPROVAL"
      ) {
        setNotice(
          "The execution record was refreshed after resume. Review its status and independent verification evidence separately.",
        );
        notifyForSession(sessionId, {
          severity: "information",
          title: "Execution record refreshed",
          description: "Review the recorded outcome and verification evidence.",
        });
      } else
        setNotice(
          "The response arrived, but the persisted outcome is not yet clear. Do not repeat the action; refresh the record.",
        );
    } catch (error) {
      settleMutation(sessionId, resource, submitted ? "uncertain" : "idle");
      if (
        generation !== lifecycle.current ||
        session !== getSessionGeneration() ||
        error instanceof StaleSessionError
      )
        return;
      if (
        error instanceof ApiError &&
        (error.status === 403 || (error.status === 404 && currentReview.action !== "cancel"))
      ) {
        setLost(true);
        onAccessLost();
        return;
      }
      if (error instanceof ApiError && [409, 404].includes(error.status ?? 0)) {
        await reconcile();
        setNotice(
          "The action conflicts with the current server state. No success is claimed. Review the refreshed execution and approval records.",
        );
      } else if (submitted && ambiguous(error)) {
        setNotice(
          "Outcome unknown. The backend may have committed an operation. Do not retry resume or cancellation; refresh the execution, approval, audit and verification records.",
        );
      } else {
        setNotice(
          "The action was not accepted. Review the current state before taking another action.",
        );
      }
    }
  }

  if (!paused && !execution.approval_id && !lastDecision && !notice && gate === "idle") return null;
  return (
    <PageSection
      title="Human approval"
      className="mt-6"
      description="The owning customer can inspect status and explicitly resume or cancel where the server permits it."
    >
      {denied ? (
        <EmptyState
          title="Approval status unavailable"
          description="This approval is outside your authorized scope."
        />
      ) : status.isPending ? (
        <LoadingState label="Loading customer approval status" />
      ) : status.isError ? (
        <div className="space-y-3">
          <ErrorState
            title="Approval status unavailable"
            description="The customer approval status could not be loaded. The execution evidence remains available."
          />
          <Button variant="outline" onClick={() => void status.refetch()}>
            Retry status read
          </Button>
        </div>
      ) : (
        (approval || notice) && (
          <div className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {approval?.status ? (
                <ApprovalStatus status={approval.status} />
              ) : (
                <p className="text-sm">No active approval</p>
              )}
              <Button
                variant="outline"
                onClick={() => void refresh()}
                disabled={status.isFetching || gate === "pending"}
              >
                Refresh approval and execution
              </Button>
            </div>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">Approval reference</dt>
                <dd className="font-mono wrap-anywhere">
                  {approval?.approval_id ?? "No active reference"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Expires (UTC)</dt>
                <dd>
                  {approval?.expires_at ? (
                    <ApprovalTime value={approval.expires_at} />
                  ) : (
                    "Unavailable"
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Recorded operation type</dt>
                <dd>{operation ?? "Not available in the customer status contract"}</dd>
              </div>
            </dl>
            <p className="text-sm text-muted-foreground">
              The customer status endpoint does not expose the exact approved amount or quantity.
              The backend binds those immutable parameters to the approval. Financial effects are
              simulated.
            </p>
            {!approval?.approval_id && lastDecision && (
              <p className="wrap-anywhere text-sm">
                Recorded activity:{" "}
                {lastDecision.event_type === "APPROVAL_REJECTED"
                  ? "Approval rejected"
                  : lastDecision.event_type === "APPROVAL_EXPIRED"
                    ? "Approval expired"
                    : "Approval cancelled"}
                . Reference {String(lastDecision.metadata.approval_id)}.
              </p>
            )}
            {approval?.status === "PENDING" && (
              <p role="status" className="text-sm">
                An authorized operator decision is required. Approval is not automatic.
              </p>
            )}
            {approval?.status === "APPROVED" && (
              <p role="status" className="text-sm">
                A human decision was recorded. The execution has not necessarily resumed, and
                independent verification is a separate result.
              </p>
            )}
            {suspectedExpiry && ["PENDING", "APPROVED"].includes(approval?.status ?? "") && (
              <p role="status" className="text-sm">
                Your device time suggests this approval may have expired. Refresh for the server's
                current recorded state.
              </p>
            )}
            {notice && (
              <p role="alert" className="rounded-lg border border-border p-3 text-sm">
                {notice}
              </p>
            )}
            {gate === "uncertain" && (
              <p role="alert" className="rounded-lg border border-warning p-3 text-sm">
                A prior mutation outcome is unresolved. Do not retry it automatically. Refresh
                authoritative records and seek support if the state remains paused.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={!canResume}
                onClick={(event) => open("resume", event.currentTarget)}
              >
                Resume execution
              </Button>
              <Button
                variant="outline"
                disabled={!canCancel}
                onClick={(event) => open("cancel", event.currentTarget)}
              >
                Cancel execution
              </Button>
            </div>
          </div>
        )
      )}
      <Dialog
        open={review !== null && !denied}
        onOpenChange={(open) => {
          if (!open && gate !== "pending") setReview(null);
        }}
      >
        <DialogContent
          className="max-h-[90dvh] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (dialogTrigger.current && !dialogTrigger.current.disabled) {
              event.preventDefault();
              dialogTrigger.current.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>
              Confirm {review?.action === "resume" ? "execution resume" : "execution cancellation"}
            </DialogTitle>
            <DialogDescription>
              {review?.action === "resume"
                ? "Resuming may execute the backend-bound authorized enterprise operation. It does not itself prove independent verification."
                : "Cancellation is supported while this execution remains paused. It does not reverse any earlier unrelated operation."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 rounded-lg border border-border p-4 text-sm">
            <p>
              Execution: <IdentifierText value={id} label="execution ID" />
            </p>
            <p className="font-mono wrap-anywhere">
              Approval: {review?.approvalId ?? "Unavailable"}
            </p>
            <p>
              Recorded operation type:{" "}
              {operation ?? "Not available in the customer status contract"}
            </p>
            <p>Current execution state: {review?.executionStatus}</p>
            <p>
              Financial effects in this environment are simulated. Exact operation parameters are
              enforced by the backend approval binding.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReview(null)}>
              Back
            </Button>
            <AsyncButton
              pending={gate === "pending"}
              pendingLabel="Submitting…"
              onClick={() => void confirm()}
            >
              {review?.action === "resume" ? "Confirm resume" : "Confirm cancellation"}
            </AsyncButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageSection>
  );
}
