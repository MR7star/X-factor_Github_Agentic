import { ArrowRight, PackageOpen, Truck, CreditCard, ClipboardList, ScanLine } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { ApiError, StaleSessionError, apiRequest, publicStatusRequest } from "@/api/client";
import type {
  MyCustomerApiV1ResourcesMeGetResponse,
  ReadinessResponse,
  RuntimeInfoResponse,
} from "@/api/generated";
import { queryKeys } from "@/api/query-keys";
import { PageContainer, PageHeader, PageSection } from "@/components/layout/page-layout";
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
import { useAuth } from "@/features/auth/auth-context";
import { orderDetailQuery, orderListQuery, isOrderId } from "@/features/orders/order-queries";
import { policyReadinessQuery } from "@/features/policy/policy-queries";
import { readinessDescription } from "@/features/policy/policy-api";
import { formatExactMoney } from "@/lib/money";
import { submitExecution, validateRequest } from "./execution-api";
import { ExecutionOutcome } from "./execution-outcome";
import { executionListKey, recentExecutionsQuery } from "./execution-queries";
import type { ExecutionView } from "@/api/generated";

type Review = { request: string; orderLabel: string | null; key: string };
type Submission =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "result"; execution: ExecutionView }
  | { kind: "unknown" }
  | { kind: "rejected"; message: string };

function customerProfile(value: MyCustomerApiV1ResourcesMeGetResponse) {
  if (
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    typeof value.email !== "string"
  ) {
    throw new ApiError("invalid_response", "The linked customer profile is invalid.");
  }
  return { id: value.id, name: value.name, email: value.email };
}

function rejectedMessage(error: ApiError): string {
  if (error.status === 422)
    return "The server rejected this request. Review the description and try again.";
  if (error.status === 409)
    return "The server rejected this submission key because it was used for a different request.";
  if (error.status === 403) return "This account is not permitted to submit a resolution request.";
  return "The request was rejected before an execution was accepted.";
}

export default function ResolutionPage() {
  const { state } = useAuth();
  const { orderId = "" } = useParams();
  if (state.status !== "authenticated" || state.account.role !== "CUSTOMER") return null;
  return (
    <Workspace
      key={`${state.sessionId}:${orderId}`}
      sessionId={state.sessionId}
      customerId={state.account.customer_id}
      orderId={orderId}
    />
  );
}

function Workspace({
  sessionId,
  customerId,
  orderId,
}: {
  sessionId: string;
  customerId: string | null;
  orderId: string;
}) {
  const [issue, setIssue] = useState("");
  const [selectedId, setSelectedId] = useState(orderId);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [submission, setSubmission] = useState<Submission>({ kind: "idle" });
  const [showRecent, setShowRecent] = useState(false);
  const client = useQueryClient();
  const [denied, setDenied] = useState(false);
  const pending = useRef(false);
  const lifecycle = useRef(0);
  useEffect(() => {
    lifecycle.current += 1;
    return () => {
      lifecycle.current += 1;
    };
  }, []);

  const profile = useQuery({
    queryKey: queryKeys.authenticated(sessionId, "customers", "profile"),
    queryFn: async ({ signal }) =>
      customerProfile(
        await apiRequest<MyCustomerApiV1ResourcesMeGetResponse>("/api/v1/resources/me", { signal }),
      ),
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const orders = useQuery(orderListQuery(sessionId, 50));
  const preselected = useQuery({
    ...orderDetailQuery(sessionId, orderId),
    enabled: !!orderId && isOrderId(orderId),
  });
  const runtime = useQuery({
    queryKey: queryKeys.authenticated(sessionId, "runtime"),
    queryFn: ({ signal }) => apiRequest<RuntimeInfoResponse>("/api/v1/runtime", { signal }),
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const policy = useQuery(
    policyReadinessQuery(sessionId, () => {
      setDenied(true);
      setReview(null);
    }),
  );
  const readiness = useQuery({
    queryKey: queryKeys.authenticated(sessionId, "health", "ready"),
    queryFn: ({ signal }) => publicStatusRequest<ReadinessResponse>("/health/ready", signal),
    staleTime: 15_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const recent = useQuery({ ...recentExecutionsQuery(sessionId), enabled: showRecent });
  const selected =
    orders.data?.find((row) => row.id === selectedId) ??
    (preselected.data?.id === selectedId ? preselected.data : undefined);
  const orderInvalid =
    !!selectedId &&
    (!isOrderId(selectedId) || (orders.isSuccess && preselected.isFetched && !selected));
  const identityMismatch = profile.isSuccess && profile.data.id !== customerId;
  const authorizationLost =
    denied ||
    [profile.error, orders.error, runtime.error, recent.error].some(
      (failure) => failure instanceof ApiError && failure.status === 403,
    );
  const unavailable =
    authorizationLost ||
    !customerId ||
    identityMismatch ||
    runtime.data?.agent_execution_status === "unavailable" ||
    (readiness.error instanceof ApiError && readiness.error.status === 503);

  function beginReview() {
    if (pending.current || submission.kind === "result" || submission.kind === "unknown") return;
    const value = selected ? `Order ${selected.order_number}: ${issue.trim()}` : issue.trim();
    const validation = validateRequest(value);
    if (!issue.trim()) {
      setError("Describe the issue before continuing.");
      return;
    }
    if (validation) {
      setError(validation);
      return;
    }
    if (selectedId && !selected) {
      setError("Select an authorized order or clear the order selection.");
      return;
    }
    setError(null);
    setReview({
      request: value,
      orderLabel: selected?.order_number ?? null,
      key: crypto.randomUUID(),
    });
  }

  async function confirm() {
    if (!review || pending.current) return;
    pending.current = true;
    const generation = lifecycle.current;
    setSubmission({ kind: "pending" });
    try {
      const execution = await submitExecution(review.request, review.key);
      if (execution.customer_id === customerId) {
        void client.invalidateQueries({ queryKey: executionListKey(sessionId) });
      }
      if (generation !== lifecycle.current) return;
      if (execution.customer_id !== customerId) {
        setSubmission({ kind: "unknown" });
        return;
      }
      setSubmission({ kind: "result", execution });
      setReview(null);
    } catch (failure) {
      if (generation !== lifecycle.current || failure instanceof StaleSessionError) return;
      if (failure instanceof ApiError && failure.status === 403) {
        setDenied(true);
        setReview(null);
      } else if (failure instanceof ApiError && [400, 409, 422].includes(failure.status ?? 0)) {
        setSubmission({ kind: "rejected", message: rejectedMessage(failure) });
        setReview(null);
      } else {
        setSubmission({ kind: "unknown" });
        setReview(null);
      }
    } finally {
      pending.current = false;
    }
  }

  return (
    <PageContainer>
      <PageHeader
        section="Customer workspace"
        title="New Resolution"
        description="Describe your issue. The agent can review authorized records and take permitted actions. Sensitive actions may pause for human approval."
      />
      {authorizationLost ? (
        <ErrorState
          title="Resolution access unavailable"
          description="Protected resolution content has been removed. Sign in again if this is unexpected."
        />
      ) : (
        <>
          <div className="grid min-w-0 gap-7 xl:grid-cols-[minmax(0,1fr)_minmax(14rem,.38fr)] xl:gap-10">
            <div className="min-w-0 space-y-7">
              {submission.kind === "result" ? (
                <>
                  <ExecutionOutcome execution={submission.execution} sessionId={sessionId} />
                  <Button
                    variant="outline"
                    onClick={() => {
                      setSubmission({ kind: "idle" });
                      setIssue("");
                      setSelectedId("");
                    }}
                  >
                    Start another request
                  </Button>
                </>
              ) : submission.kind === "unknown" ? (
                <section
                  role="alert"
                  className="space-y-3 rounded-xl border border-warning bg-card p-5"
                >
                  <h2 className="text-lg font-semibold">Submission outcome unknown</h2>
                  <p className="text-sm">
                    The response was lost or could not be verified. The server may have created an
                    execution or performed an operation. No automatic retry will occur. Inspect your
                    recent execution records before deliberately starting a different request.
                  </p>
                  <Button variant="outline" onClick={() => setShowRecent(true)}>
                    Inspect recent executions
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setSubmission({ kind: "idle" });
                      setShowRecent(false);
                      setIssue("");
                      setSelectedId("");
                    }}
                  >
                    Start a different request
                  </Button>
                </section>
              ) : (
                <PageSection
                  title="Describe the issue"
                  className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-card sm:p-6 lg:p-7"
                  description="Review the exact message before sending. An order reference adds context without limiting the agent to that order."
                >
                  {submission.kind === "rejected" && (
                    <ErrorState title="Request rejected" description={submission.message} />
                  )}
                  <div className="mt-5 space-y-5">
                    <div className="grid min-w-0 gap-1 rounded-md bg-muted/60 px-3 py-2.5 text-muted-foreground sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
                      <p className="inline-flex items-center gap-2 text-xs font-medium">
                        <ScanLine aria-hidden="true" className="size-4" /> Customer context
                      </p>
                      {profile.isPending ? (
                        <p className="text-sm text-muted-foreground">Loading linked customer…</p>
                      ) : profile.isSuccess && !identityMismatch ? (
                        <p className="min-w-0 text-sm wrap-anywhere">
                          {profile.data.name} · {profile.data.email}
                        </p>
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          Linked profile unavailable. Your signed-in account remains the
                          authoritative identity.
                        </p>
                      )}
                    </div>
                    <div className="space-y-2">
                      <p className="text-sm font-medium">What do you need help with?</p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {[
                          { category: "Damaged or defective item", icon: PackageOpen },
                          { category: "Missing delivery", icon: Truck },
                          { category: "Refund or payment issue", icon: CreditCard },
                          { category: "Order information", icon: ClipboardList },
                        ].map(({ category, icon: Icon }) => (
                          <Button
                            key={category}
                            className="min-h-11 justify-start whitespace-normal rounded-lg bg-muted/40 px-3 py-2 text-left text-[0.8125rem] font-medium shadow-none transition-colors hover:border-input"
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setIssue((current) => (current.trim() ? current : category + ": "));
                              setError(null);
                            }}
                          >
                            <Icon aria-hidden="true" className="text-muted-foreground" /> {category}
                          </Button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label htmlFor="resolution-order" className="block text-sm font-medium">
                        Related order (optional)
                      </label>
                      <select
                        id="resolution-order"
                        className="mt-2 h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring"
                        value={selectedId}
                        onChange={(event) => setSelectedId(event.target.value)}
                      >
                        <option value="">No related order</option>
                        {selectedId &&
                          selected &&
                          !orders.data?.some((row) => row.id === selectedId) && (
                            <option value={selectedId}>{selected.order_number}</option>
                          )}
                        {orders.data?.map((row) => (
                          <option value={row.id} key={row.id}>
                            {row.order_number} · {formatExactMoney(row.total_amount_exact)}
                          </option>
                        ))}
                      </select>
                      <p className="mt-1 text-xs text-muted-foreground">
                        The 50 most recent authorized orders are loaded. An order opened from Order
                        Details is checked through its authorized detail endpoint.
                      </p>
                      {selected && !orderInvalid && (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted px-3 py-2 text-sm">
                          <span className="font-medium">{selected.order_number}</span>
                          <span>
                            {selected.status.replaceAll("_", " ")} /{" "}
                            {formatExactMoney(selected.total_amount_exact)}
                          </span>
                        </div>
                      )}
                      {orderInvalid && (
                        <p role="alert" className="mt-1 text-sm text-destructive">
                          This order is unavailable in your account. Clear the selection to
                          continue.
                        </p>
                      )}
                      {orders.isError && (
                        <p className="mt-1 text-sm text-muted-foreground">
                          Order choices could not be loaded. You may describe the issue without
                          selecting an order.
                        </p>
                      )}
                    </div>
                    <div>
                      <label htmlFor="resolution-issue" className="block text-sm font-medium">
                        Issue description
                      </label>
                      <textarea
                        id="resolution-issue"
                        value={issue}
                        onChange={(event) => {
                          setIssue(event.target.value);
                          setError(null);
                        }}
                        aria-invalid={!!error}
                        aria-describedby={
                          error ? "resolution-issue-error" : "resolution-issue-help"
                        }
                        rows={5}
                        className="mt-2 min-h-40 w-full min-w-0 resize-y rounded-lg border border-input bg-background px-4 py-4 text-base leading-7 shadow-card placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
                        placeholder="Describe what happened and what help you need."
                      />
                      {error ? (
                        <p
                          id="resolution-issue-error"
                          role="alert"
                          className="mt-1 text-sm text-destructive"
                        >
                          {error}
                        </p>
                      ) : (
                        <p
                          id="resolution-issue-help"
                          className="mt-1 text-xs text-muted-foreground"
                        >
                          1–4,000 characters after the optional order reference is included. Your
                          text is never silently shortened.
                        </p>
                      )}
                    </div>
                    {unavailable && (
                      <p role="status" className="text-sm">
                        Resolution submission is unavailable for this account or the service is not
                        ready.
                      </p>
                    )}
                    <div className="flex justify-end pt-1">
                      <Button
                        type="button"
                        disabled={
                          unavailable ||
                          (!!selectedId && !selected) ||
                          submission.kind === "pending"
                        }
                        onClick={beginReview}
                        className="w-full sm:w-auto"
                      >
                        Review request <ArrowRight aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                </PageSection>
              )}
              {showRecent && (
                <PageSection
                  title="Recent executions"
                  description="Use actual execution identifiers to inspect records. Similar request wording cannot prove which attempt was created."
                >
                  {recent.isPending ? (
                    <LoadingState label="Loading recent executions" />
                  ) : recent.isError ? (
                    <ErrorState
                      title="Recent executions unavailable"
                      description="The records could not be loaded. Do not assume the submission failed."
                    />
                  ) : recent.data.items.length ? (
                    <ul className="space-y-2">
                      {recent.data.items.map((row) => (
                        <li
                          key={row.execution_id}
                          className="rounded-lg border border-border p-3 text-sm"
                        >
                          <Link
                            className="wrap-anywhere underline"
                            to={`/resolution/executions/${row.execution_id}`}
                          >
                            <IdentifierText value={row.execution_id} label="execution ID" />
                          </Link>{" "}
                          · {row.status}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <EmptyState
                      title="No recent executions"
                      description="No records were returned for this account. This is not proof that a timed-out request was never received."
                    />
                  )}
                </PageSection>
              )}
            </div>
            <aside
              className="grid min-w-0 content-start gap-5 self-start rounded-lg bg-muted/60 p-5 [&>section:first-child]:border-0 [&>section:first-child]:pt-0 [&_h2]:text-sm [&_p]:leading-relaxed"
              aria-label="Resolution service context"
            >
              <section className="border-t border-border pt-4">
                <h2 className="font-semibold">Agent availability</h2>
                <p className="mt-2 text-sm">
                  {runtime.isPending
                    ? "Checking runtime…"
                    : runtime.isError
                      ? "Runtime information unavailable."
                      : `${runtime.data.execution_mode} mode · ${runtime.data.agent_execution_status.replaceAll("_", " ").toLowerCase()}`}
                </p>
                <p className="mt-2 text-xs text-muted-foreground">
                  LIVE configuration does not verify provider connectivity.
                </p>
              </section>
              <section className="border-t border-border pt-4">
                <h2 className="font-semibold">Policy index</h2>
                <p className="mt-2 text-sm">
                  {policy.isPending
                    ? "Checking policy availability…"
                    : policy.isError
                      ? "Policy availability unknown."
                      : policy.data
                        ? readinessDescription(policy.data)
                        : "Policy access unavailable."}
                </p>
                <p className="mt-2 text-xs text-muted-foreground">
                  An available index does not guarantee a successful agent outcome.
                </p>
              </section>
              <section className="border-t border-border pt-4">
                <h2 className="font-semibold">Service readiness</h2>
                <p className="mt-2 text-sm">
                  {readiness.isPending
                    ? "Checking database…"
                    : readiness.isSuccess
                      ? "Database ready."
                      : "Database readiness unavailable."}
                </p>
              </section>
            </aside>
          </div>
          <Dialog
            open={review !== null}
            onOpenChange={(open) => {
              if (!open && !pending.current) setReview(null);
            }}
          >
            <DialogContent className="max-h-[90dvh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Confirm resolution request</DialogTitle>
                <DialogDescription>
                  Review the exact text before the agent begins. It may inspect authorized records
                  and perform authorized operations. Sensitive actions may pause for human approval.
                  Financial effects in this enterprise implementation are simulated.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-2 text-sm">
                <p className="font-medium">Text sent to the agent</p>
                <p className="max-h-52 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-md border border-border bg-muted p-3">
                  {review?.request}
                </p>
                {review?.orderLabel && (
                  <p>
                    Related order reference: {review.orderLabel}. This reference is part of the
                    text, not a server-enforced scope.
                  </p>
                )}
              </div>
              <div role="status" aria-live="polite">
                {submission.kind === "pending"
                  ? "Submitting resolution request. Leaving this page may not stop the backend execution."
                  : ""}
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={submission.kind === "pending"}
                  onClick={() => setReview(null)}
                >
                  Back to form
                </Button>
                <Button disabled={submission.kind === "pending"} onClick={() => void confirm()}>
                  {submission.kind === "pending" ? "Submitting…" : "Confirm and submit"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}
    </PageContainer>
  );
}
