import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { ApiError, getSessionGeneration, StaleSessionError } from "@/api/client";
import { queryKeys } from "@/api/query-keys";
import { PageContainer, PageHeader, PageSection } from "@/components/layout/page-layout";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { AsyncButton } from "@/components/shared/async-button";
import { IdentifierText, IdentifierWithCopy } from "@/components/shared/identifier";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/features/auth/auth-context";
import { useInteractions } from "@/features/interactions/interaction-provider";
import { isExecutionId } from "@/features/resolution/execution-api";
import { decideApproval, getApproval, type ApprovalRecord } from "./approval-api";
import { approvalDetailQuery, approvalQueueQuery } from "./approval-queries";
import { locallyExpired, operationLabel, reasonLength } from "./approval-format";
import { ApprovalStatus, ApprovalTime, OperationSummary } from "./approval-presentation";
import { beginMutation, settleMutation, useMutationGate } from "./mutation-gate";

type DecisionAction = "approve" | "reject";
type Review = { action: DecisionAction; approval: ApprovalRecord; signature: string };
type Notice = { kind: "information" | "warning" | "error"; text: string };

function signature(row: ApprovalRecord) {
  return JSON.stringify([
    row.approval_id,
    row.execution_id,
    row.customer_id,
    row.operation,
    row.payload,
    row.status,
    row.expires_at,
  ]);
}
function inaccessible(error: unknown) {
  return error instanceof ApiError && [403, 404].includes(error.status ?? 0);
}

export default function ApprovalDetailPage() {
  const { state } = useAuth();
  const { approvalId = "" } = useParams();
  if (state.status !== "authenticated") return null;
  return (
    <Detail
      key={`${state.sessionId}:${approvalId}`}
      id={approvalId.toLowerCase()}
      sessionId={state.sessionId}
      actorId={state.account.id}
    />
  );
}

function Detail({ id, sessionId, actorId }: { id: string; sessionId: string; actorId: string }) {
  const client = useQueryClient();
  const { notifyForSession } = useInteractions();
  const [review, setReview] = useState<Review | null>(null);
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [lost, setLost] = useState(false);
  const [opening, setOpening] = useState(false);
  const [sessionGeneration] = useState(getSessionGeneration);
  const [, tick] = useState(0);
  const lifecycle = useRef(0);
  const openingRef = useRef(false);
  const dialogTrigger = useRef<HTMLButtonElement | null>(null);
  const resource = `approval:${id}`;
  const gate = useMutationGate(sessionId, resource);
  const query = useQuery({
    ...approvalDetailQuery(sessionId, id),
    enabled: isExecutionId(id) && !lost,
    queryFn: async ({ signal }) => {
      try {
        return await getApproval(id, signal);
      } catch (error) {
        if (inaccessible(error)) setLost(true);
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
    client.removeQueries({ queryKey: approvalDetailQuery(sessionId, id).queryKey, exact: true });
    client.removeQueries({ queryKey: approvalQueueQuery(sessionId).queryKey, exact: true });
  }, [client, id, lost, sessionId]);
  const denied = lost || inaccessible(query.error);
  const record = !denied && query.isSuccess ? query.data : null;
  const localExpiry = record ? locallyExpired(record.expires_at) : false;
  const actionable =
    !!record && record.status === "PENDING" && !localExpiry && gate === "idle" && !query.isFetching;

  async function reconcile(requireTerminal = gate === "uncertain"): Promise<ApprovalRecord | null> {
    const session = getSessionGeneration();
    const updated = await query.refetch();
    if (session !== getSessionGeneration()) return null;
    void client.invalidateQueries({
      queryKey: approvalQueueQuery(sessionId).queryKey,
      exact: true,
    });
    if (updated.isSuccess && updated.data.approval_id === id) {
      if (
        !requireTerminal ||
        ["APPROVED", "REJECTED", "EXPIRED", "CONSUMED", "CANCELLED"].includes(updated.data.status)
      ) {
        settleMutation(sessionId, resource, "idle");
      }
      return updated.data;
    }
    if (inaccessible(updated.error)) setLost(true);
    return null;
  }

  async function refresh() {
    const current = await reconcile();
    if (current && current.status !== "PENDING") {
      setNotice({ kind: "information", text: "Current approval state refreshed from the server." });
    }
  }

  async function openDecision(action: DecisionAction) {
    if (!actionable || openingRef.current || sessionGeneration !== getSessionGeneration()) return;
    openingRef.current = true;
    setOpening(true);
    const generation = lifecycle.current;
    const session = getSessionGeneration();
    try {
      const fresh = await query.refetch();
      if (generation !== lifecycle.current || session !== getSessionGeneration()) return;
      if (
        !fresh.isSuccess ||
        fresh.data.approval_id !== id ||
        fresh.data.status !== "PENDING" ||
        locallyExpired(fresh.data.expires_at)
      ) {
        setNotice({
          kind: "warning",
          text: "This approval is no longer confirmed actionable. Refresh its recorded state before deciding.",
        });
        if (inaccessible(fresh.error)) setLost(true);
        return;
      }
      setReason("");
      setNotice(null);
      setReview({ action, approval: fresh.data, signature: signature(fresh.data) });
    } finally {
      openingRef.current = false;
      if (generation === lifecycle.current) setOpening(false);
    }
  }

  async function confirmDecision() {
    if (
      !review ||
      gate !== "idle" ||
      reasonLength(reason) > 1000 ||
      sessionGeneration !== getSessionGeneration()
    )
      return;
    if (!beginMutation(sessionId, resource)) return;
    const generation = lifecycle.current;
    const session = getSessionGeneration();
    const currentReview = review;
    let submitted = false;
    setReview(null);
    setNotice({
      kind: "information",
      text: "Submitting the decision. Leaving this page will not cancel a backend decision already received.",
    });
    try {
      const fresh = await query.refetch();
      if (generation !== lifecycle.current || session !== getSessionGeneration()) {
        settleMutation(sessionId, resource, "idle");
        return;
      }
      if (
        !fresh.isSuccess ||
        signature(fresh.data) !== currentReview.signature ||
        locallyExpired(fresh.data.expires_at)
      ) {
        settleMutation(sessionId, resource, "idle");
        if (generation === lifecycle.current)
          setNotice({
            kind: "warning",
            text:
              fresh.isSuccess && fresh.data.status !== "PENDING"
                ? "The recorded state changed before submission. No decision was sent."
                : "The approval could not be confirmed for submission. No decision was sent. Refresh its record.",
          });
        return;
      }
      submitted = true;
      const decision = await decideApproval(id, currentReview.action, reason);
      settleMutation(sessionId, resource, "uncertain");
      if (session !== getSessionGeneration()) return;
      for (const key of [
        ["approvals", "queue"],
        ["executions", "list"],
        ["executions", "detail", decision.execution_id],
        ["executions", "trace", decision.execution_id],
        ["dashboard"],
      ]) {
        void client.invalidateQueries({ queryKey: queryKeys.authenticated(sessionId, ...key) });
      }
      if (generation !== lifecycle.current) return;
      const updated = await reconcile(true);
      if (generation !== lifecycle.current || session !== getSessionGeneration()) return;
      if (!updated) {
        setNotice({
          kind: "warning",
          text: "The decision response arrived, but the current record could not be reconciled. Refresh before another action.",
        });
        return;
      }
      if (decision.status === "EXPIRED") {
        setNotice({
          kind: "warning",
          text: "The approval expired. The requested decision was not applied; the recorded state is shown below.",
        });
      } else if (decision.status === "CANCELLED") {
        setNotice({
          kind: "warning",
          text: "The approval is cancelled. The requested decision was not applied.",
        });
      } else if (
        (decision.status === "APPROVED" && currentReview.action === "approve") ||
        (decision.status === "REJECTED" && currentReview.action === "reject")
      ) {
        const ownDecision =
          updated.approver_id === actorId && [decision.status, "CONSUMED"].includes(updated.status);
        setNotice({
          kind: "information",
          text: ownDecision
            ? currentReview.action === "approve"
              ? "Approval recorded. The customer can separately resume the execution."
              : "Rejection recorded. This approval cannot authorize the requested operation."
            : "The decision response was received. Review the current recorded state below.",
        });
        if (ownDecision)
          notifyForSession(sessionId, {
            severity: "success",
            title: currentReview.action === "approve" ? "Approval recorded" : "Rejection recorded",
            description: "The current approval record was refreshed.",
          });
      } else {
        setNotice({
          kind: "warning",
          text: "The service returned a different approval state. Review the current recorded state before any further action.",
        });
      }
    } catch (error) {
      settleMutation(sessionId, resource, submitted ? "uncertain" : "idle");
      if (
        generation !== lifecycle.current ||
        session !== getSessionGeneration() ||
        error instanceof StaleSessionError
      )
        return;
      if (inaccessible(error)) {
        setLost(true);
        return;
      }
      if (error instanceof ApiError && error.status === 409) {
        const updated = await reconcile(false);
        if (generation !== lifecycle.current || session !== getSessionGeneration()) return;
        setNotice({
          kind: "warning",
          text: updated
            ? "The decision conflicted with the recorded state. No decision by this session is claimed; the current state is shown below."
            : "The decision conflicted with the current state. Refresh to inspect it before another action.",
        });
      } else if (error instanceof ApiError && error.status === 422) {
        settleMutation(sessionId, resource, "idle");
        setNotice({
          kind: "error",
          text: "The decision reason was rejected. Review the current record and enter a valid reason.",
        });
      } else {
        setNotice({
          kind: "warning",
          text: "Decision outcome unknown. The server may have committed it. Do not resubmit; refresh the authoritative approval record.",
        });
      }
    }
  }

  return (
    <PageContainer>
      <PageHeader
        section="Human Approval Center"
        title="Approval detail"
        description="Inspect the current server record before confirming a human decision."
        actions={
          <Button asChild variant="outline">
            <Link to="/approvals">Back to approval queue</Link>
          </Button>
        }
      />
      {denied || !isExecutionId(id) ? (
        <EmptyState
          title="Approval unavailable"
          description="This record could not be found in your authorized scope."
        />
      ) : query.isPending ? (
        <LoadingState label="Loading approval detail" />
      ) : query.isError ? (
        <div className="space-y-3">
          <ErrorState
            title="Approval detail unavailable"
            description="The current record could not be loaded. Refresh it to reconcile any previous action."
          />
          <Button variant="outline" onClick={() => void refresh()}>
            Retry detail read
          </Button>
        </div>
      ) : (
        record && (
          <>
            <div className="mb-5 flex flex-wrap items-center gap-3">
              <ApprovalStatus status={record.status} />
              <Button
                variant="outline"
                disabled={query.isFetching || gate === "pending"}
                onClick={() => void refresh()}
              >
                Refresh approval
              </Button>
            </div>
            {notice && (
              <p
                role={notice.kind === "error" ? "alert" : "status"}
                className="mb-5 rounded-lg border border-border bg-card p-4 text-sm"
              >
                {notice.text}
              </p>
            )}
            {gate === "uncertain" && (
              <p role="alert" className="mb-5 rounded-lg border border-warning p-4 text-sm">
                A prior decision outcome needs authoritative reconciliation. Do not repeat the
                mutation. Use Refresh approval; if the state remains unclear, seek authorized
                support.
              </p>
            )}
            {localExpiry && record.status === "PENDING" && (
              <p role="status" className="mb-5 rounded-lg border border-warning p-4 text-sm">
                Your device time suggests this approval may have expired. The server remains
                authoritative. Refresh before deciding; no persisted status has been inferred.
              </p>
            )}
            <PageSection
              title="Recorded request"
              description="The approved operation parameters are fixed by the backend approval record."
            >
              <div className="grid gap-6 rounded-xl border border-border bg-card p-4 text-sm shadow-card sm:p-6 lg:grid-cols-2">
                <dl className="space-y-3 min-w-0">
                  <div>
                    <dt className="text-muted-foreground">Approval ID</dt>
                    <dd>
                      <IdentifierWithCopy
                        value={record.approval_id}
                        label="approval ID"
                        sessionId={sessionId}
                      />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Customer ID</dt>
                    <dd>
                      <IdentifierWithCopy
                        value={record.customer_id}
                        label="customer ID"
                        sessionId={sessionId}
                      />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Execution</dt>
                    <dd>
                      <Link
                        className="font-mono wrap-anywhere text-primary underline"
                        to={`/resolution/executions/${record.execution_id}`}
                      >
                        <IdentifierText value={record.execution_id} label="execution ID" />
                      </Link>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Created (UTC)</dt>
                    <dd>
                      <ApprovalTime value={record.created_at} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Expires (UTC)</dt>
                    <dd>
                      <ApprovalTime value={record.expires_at} />
                    </dd>
                  </div>
                </dl>
                <OperationSummary approval={record} />
              </div>
            </PageSection>
            <PageSection
              title="Decision record"
              className="mt-7"
              description="A human decision is separate from execution and independent verification."
            >
              <div className="border-y border-border py-4 text-sm">
                <p>
                  Status: <ApprovalStatus status={record.status} />
                </p>
                <p className="mt-3">
                  Decided:{" "}
                  {record.decision_at ? (
                    <ApprovalTime value={record.decision_at} />
                  ) : (
                    "No decision timestamp recorded"
                  )}
                </p>
                <p className="mt-2 wrap-anywhere">
                  Actor reference: {record.approver_id ?? "Not recorded"}
                </p>
                <p className="mt-2 whitespace-pre-wrap wrap-anywhere">
                  Reason: {record.decision_reason ?? "Not recorded"}
                </p>
                <p className="mt-3 text-muted-foreground">
                  {record.policy_evidence_references.length} policy reference(s) recorded. Open the
                  linked execution for authorized evidence.
                </p>
              </div>
            </PageSection>
            <PageSection
              title="Human decision"
              className="mt-7"
              description="Decisions cannot be edited or automatically replayed. The server checks current status and authority again."
            >
              <div className="flex flex-wrap gap-3">
                <Button
                  disabled={!actionable || opening}
                  onClick={(event) => {
                    dialogTrigger.current = event.currentTarget;
                    void openDecision("approve");
                  }}
                >
                  Review approval
                </Button>
                <Button
                  variant="outline"
                  disabled={!actionable || opening}
                  onClick={(event) => {
                    dialogTrigger.current = event.currentTarget;
                    void openDecision("reject");
                  }}
                >
                  Review rejection
                </Button>
              </div>
              {!actionable && (
                <p className="mt-2 text-sm text-muted-foreground">
                  Decision controls require a current pending, unexpired record with no unresolved
                  request.
                </p>
              )}
            </PageSection>
          </>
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
              Confirm {review?.action === "approve" ? "approval" : "rejection"}
            </DialogTitle>
            <DialogDescription>
              {review?.action === "approve"
                ? "This records approval of the exact requested operation. It does not resume execution or establish independent verification."
                : "This denies the requested approval. It does not reverse any unrelated completed operation."}
            </DialogDescription>
          </DialogHeader>
          {review && (
            <div className="space-y-3 rounded-lg border border-border p-4 text-sm">
              <p>
                Approval: <IdentifierText value={review.approval.approval_id} label="approval ID" />
              </p>
              <OperationSummary approval={review.approval} compact />
              <p>Decision: {review.action === "approve" ? "Approve" : "Reject"}</p>
            </div>
          )}
          <div>
            <Label htmlFor="decision-reason">Decision reason (optional)</Label>
            <textarea
              id="decision-reason"
              value={reason}
              aria-describedby="decision-reason-help"
              onChange={(event) => setReason(event.target.value)}
              rows={3}
              className="mt-1 w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
            <p id="decision-reason-help" className="mt-1 text-xs text-muted-foreground">
              {reasonLength(reason)}/1,000 characters. Reason is sent as text only.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReview(null)}>
              Back
            </Button>
            <AsyncButton
              pending={gate === "pending"}
              pendingLabel="Submitting…"
              disabled={!review || reasonLength(reason) > 1000}
              onClick={() => void confirmDecision()}
            >
              {review?.action === "approve"
                ? `Confirm ${operationLabel(review.approval)} approval`
                : "Confirm rejection"}
            </AsyncButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
