import { Link } from "react-router";
import { ArrowUpRight, ChevronDown, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IdentifierText } from "@/components/shared/identifier";
import { financialListLocation } from "@/features/financial-records/financial-location";
import {
  historicalPolicyReferences,
  operationEvents,
  recoveryEvents,
  safeVerificationChecks,
  type VerificationHistory,
} from "./execution-evidence";
import type { ExecutionTrace } from "./execution-trace";

function utc(value: string | null): string {
  if (!value) return "Timestamp not recorded";
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? "Invalid timestamp"
    : `${new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(date)} UTC`;
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid min-w-0 gap-3 border-t border-border pt-5" aria-label={title}>
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function ResolutionEvidence({
  trace,
  verification,
  status,
}: {
  trace: ExecutionTrace;
  verification: VerificationHistory | null;
  status: string;
}) {
  const policies = historicalPolicyReferences(trace, verification);
  const operations = operationEvents(trace);
  const recovery = recoveryEvents(trace);
  const approvals = trace.timeline.filter((event) =>
    [
      "APPROVAL_REQUESTED",
      "APPROVAL_GRANTED",
      "APPROVAL_REJECTED",
      "APPROVAL_EXPIRED",
      "APPROVAL_CANCELLED",
    ].includes(event.event_type),
  );
  const unresolved = [
    "FAILED",
    "UNRESOLVED",
    "LIMIT_REACHED",
    "NEEDS_CLARIFICATION",
    "ESCALATED",
    "CANCELLED",
  ].includes(status);
  return (
    <div className="space-y-6">
      <Panel title="Resolution evidence">
        <p className="text-sm text-muted-foreground">
          Execution status, recorded operations, and independent verification are separate findings.
          An agent response alone does not verify an enterprise change.
        </p>
        {unresolved && (
          <p role="status" className="text-sm">
            The persisted execution status is {status.toLowerCase().replaceAll("_", " ")}. Inspect
            recorded events and enterprise records before interpreting the outcome; this status does
            not establish that no operation occurred.
          </p>
        )}
        <p className="text-sm">
          {trace.timeline.length
            ? `${trace.timeline.length} recorded audit events returned.`
            : "No audit events returned. This is incomplete evidence, not proof that no operation occurred."}
        </p>
      </Panel>

      <Panel title="Historical policy references">
        {policies.length ? (
          <>
            <p className="text-sm text-muted-foreground">
              These identifiers were retained with this execution. A linked policy library shows the
              current corpus, which may differ from the version used here.
            </p>
            <ol className="space-y-3">
              {policies.map((ref, index) => (
                <li
                  key={`${ref.chunk_identifier ?? ref.policy_identifier}-${index}`}
                  className="min-w-0 space-y-1 border-b border-border py-3 text-sm last:border-0"
                >
                  <p className="font-medium wrap-anywhere">{ref.policy_identifier}</p>
                  {ref.version && <p>Recorded version: {ref.version}</p>}
                  {ref.section_identifier && (
                    <p className="wrap-anywhere">Section: {ref.section_identifier}</p>
                  )}
                  {ref.chunk_identifier && (
                    <p className="font-mono text-xs wrap-anywhere">Chunk: {ref.chunk_identifier}</p>
                  )}
                  {ref.score !== null && <p>Recorded similarity score: {ref.score}</p>}
                  {ref.excerpt && (
                    <p className="mt-2 whitespace-pre-wrap wrap-anywhere">{ref.excerpt}</p>
                  )}
                  <Link
                    className="mt-2 inline-block text-primary underline focus-visible:outline-2 focus-visible:outline-ring"
                    to={{
                      pathname: "/policies",
                      search: new URLSearchParams({ identifier: ref.policy_identifier }).toString(),
                    }}
                  >
                    Open current policy library
                  </Link>
                </li>
              ))}
            </ol>
          </>
        ) : (
          <p role="status" className="text-sm">
            No historical policy references were returned. Current policy search cannot reconstruct
            them.
          </p>
        )}
      </Panel>

      <Panel title="Recorded enterprise operations">
        {operations.length ? (
          <ol className="space-y-3">
            {operations.map((event) => (
              <li
                key={event.event_id}
                className="min-w-0 space-y-1 border-b border-border py-3 text-sm last:border-0"
              >
                <p className="font-medium">
                  {event.event_type === "OPERATION_COMMITTED"
                    ? "Operation committed"
                    : "Operation attempted"}
                </p>
                <p>
                  Sequence {event.sequence_number} · {utc(event.occurred_at)}
                </p>
                {typeof event.metadata.operation === "string" && (
                  <p>Type: {event.metadata.operation}</p>
                )}
                {event.operation_id && (
                  <p>
                    Operation ID: <IdentifierText value={event.operation_id} label="operation ID" />
                  </p>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <p role="status" className="text-sm">
            No enterprise operation event was returned. Tool results alone do not prove a mutation.
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          A committed event is recorded operation evidence; independent verification is reported
          separately.
        </p>
      </Panel>

      <Panel title="Recovery and exceptions">
        {recovery.length ? (
          <ol className="space-y-3">
            {recovery.map((event) => (
              <li
                key={event.event_id}
                className="min-w-0 space-y-1 border-b border-border py-3 text-sm last:border-0"
              >
                <p className="font-medium">{event.event_type.replaceAll("_", " ").toLowerCase()}</p>
                <p>
                  Sequence {event.sequence_number} · {utc(event.occurred_at)}
                </p>
                {typeof event.metadata.tool === "string" && <p>Tool: {event.metadata.tool}</p>}
                {typeof event.metadata.mode === "string" && <p>Mode: {event.metadata.mode}</p>}
                {typeof event.metadata.attempt === "number" &&
                  Number.isSafeInteger(event.metadata.attempt) && (
                    <p>Recorded attempt: {event.metadata.attempt}</p>
                  )}
              </li>
            ))}
          </ol>
        ) : (
          <p role="status" className="text-sm">
            No recovery events were returned. Their absence does not prove recovery never occurred.
          </p>
        )}
        {approvals.length > 0 && (
          <p className="text-sm">
            {approvals.length} approval lifecycle event(s) recorded. A request or grant alone is not
            a resumed or verified operation.
          </p>
        )}
      </Panel>
    </div>
  );
}

const statusLabels: Record<string, string> = {
  VERIFIED: "Verified",
  FAILED: "Verification failed",
  INCONCLUSIVE: "Inconclusive",
  NOT_APPLICABLE: "Not applicable",
};
const verificationTone: Record<string, string> = {
  VERIFIED: "text-success",
  FAILED: "text-destructive",
  INCONCLUSIVE: "text-warning",
  NOT_APPLICABLE: "text-muted-foreground",
};

export function VerificationEvidence({
  history,
  onRetry,
  refreshing,
}: {
  history: VerificationHistory;
  onRetry: () => void;
  refreshing: boolean;
}) {
  return (
    <Panel title="Independent verification">
      <p className="text-sm leading-6 text-muted-foreground">
        Each record shows the result of an independent verification attempt. Earlier attempts remain
        visible. Individual verifier check outcomes are not returned by this API.
      </p>
      {history.results.length ? (
        <ol className="space-y-4">
          {history.results.map((record) => {
            const checks = safeVerificationChecks(record);
            const paymentId =
              record.verification_type === "REFUND"
                ? checks.find((item) => item.label === "payment id")?.value
                : null;
            return (
              <li
                key={record.verification_id}
                className="grid min-w-0 gap-4 rounded-xl border border-border bg-background p-4 text-sm shadow-card sm:p-5"
              >
                <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
                  <div className="grid min-w-0 gap-1">
                    <h3
                      className={`text-base font-semibold ${verificationTone[record.status] ?? "text-foreground"}`}
                    >
                      {statusLabels[record.status] ?? "Unknown verification outcome"}
                    </h3>
                    <p className="text-sm text-muted-foreground wrap-anywhere">
                      Type: {record.verification_type} · Attempt{" "}
                      {record.attempt_number ?? "not recorded"}
                    </p>
                  </div>
                  <p className="text-xs leading-5 text-muted-foreground">
                    Recorded at: {utc(record.verified_at)}
                  </p>
                </header>
                <dl className="grid gap-3 sm:grid-cols-2">
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">Verification ID</dt>
                    <dd className="mt-1">
                      <IdentifierText value={record.verification_id} label="verification ID" />
                    </dd>
                  </div>
                  {record.operation_id && (
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">Operation ID</dt>
                      <dd className="mt-1">
                        <IdentifierText value={record.operation_id} label="operation ID" />
                      </dd>
                    </div>
                  )}
                </dl>
                {record.reason_code && (
                  <p className="rounded-md border border-border bg-card p-3 text-sm wrap-anywhere">
                    Recorded reason code: {record.reason_code}
                  </p>
                )}
                {checks.length ? (
                  <details className="group rounded-lg border border-border bg-card p-3">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded font-medium transition-colors hover:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
                      Inspect recorded verification evidence{" "}
                      <ChevronDown
                        aria-hidden="true"
                        className="size-4 shrink-0 transition-transform group-open:rotate-180"
                      />
                    </summary>
                    <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                      {checks.map((check, index) => (
                        <div key={`${check.label}-${index}`} className="min-w-0">
                          <dt className="capitalize text-muted-foreground">{check.label}</dt>
                          <dd className="font-mono wrap-anywhere">{check.value}</dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                ) : (
                  <p className="mt-2 text-muted-foreground">
                    No supported evidence fields were returned.
                  </p>
                )}
                {paymentId && (
                  <Link
                    className="inline-flex items-center gap-2 justify-self-start rounded text-primary underline underline-offset-4"
                    to={financialListLocation("refunds", { payment: paymentId })}
                  >
                    Inspect current refunds for this payment{" "}
                    <ArrowUpRight aria-hidden="true" className="size-4 shrink-0" />
                  </Link>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <p role="status" className="text-sm">
          No independent verification records were returned. Verification is not inferred to be
          pending or passed.
        </p>
      )}
      <Button type="button" variant="outline" disabled={refreshing} onClick={onRetry}>
        <RefreshCw aria-hidden="true" /> Refresh verification records
      </Button>
    </Panel>
  );
}
