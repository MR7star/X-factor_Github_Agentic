import { eventLabel, safeEventMetadata, type AuditEvent } from "./execution-trace";

function time(value: string | null) {
  if (!value) return "Timestamp unavailable";
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf())
    ? "Timestamp unavailable"
    : new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "UTC",
      }).format(parsed) + " UTC";
}

export function ExecutionTimeline({ events }: { events: AuditEvent[] }) {
  return (
    <section aria-labelledby="execution-timeline-title" className="space-y-3">
      <div>
        <h2 id="execution-timeline-title" className="text-lg font-semibold">
          Recorded activity
        </h2>
        <p className="text-sm text-muted-foreground">
          Events appear in persisted sequence order. This record may be incomplete.
        </p>
      </div>
      {events.length ? (
        <ol className="ms-2">
          {events.map((event) => {
            const metadata = safeEventMetadata(event);
            return (
              <li
                key={event.event_id}
                className="relative border-s border-border pb-5 ps-5 last:border-transparent last:pb-0"
              >
                <span
                  className="absolute -start-[5px] top-1.5 size-[9px] rounded-full border-2 border-muted-foreground bg-card ring-4 ring-card"
                  aria-hidden="true"
                />
                <div className="flex flex-wrap justify-between gap-2">
                  <h3 className="text-sm font-medium">{eventLabel(event.event_type)}</h3>
                  <time className="text-xs text-muted-foreground">{time(event.occurred_at)}</time>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Sequence {event.sequence_number} · {event.actor_category}
                </p>
                {metadata.length > 0 && (
                  <details className="mt-1 text-sm">
                    <summary className="cursor-pointer font-medium focus-visible:outline-2 focus-visible:outline-ring">
                      Inspect recorded event metadata
                    </summary>
                    <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                      {metadata.map(({ label, value }) => (
                        <div key={label} className="min-w-0">
                          <dt className="capitalize text-muted-foreground">{label}</dt>
                          <dd className="font-mono wrap-anywhere">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <p role="status" className="text-sm">
          No audit events were returned. An empty trace does not establish that no operations
          occurred.
        </p>
      )}
    </section>
  );
}

// The first recorded occurrence establishes each displayed stage's sequence.
const stageByEvent: Readonly<Record<string, string>> = {
  EXECUTION_STARTED: "Request started",
  TOOL_PROPOSED: "Investigation",
  POLICY_EVIDENCE_RETRIEVED: "Policy evidence",
  APPROVAL_REQUESTED: "Approval request",
  APPROVAL_GRANTED: "Approval decision: granted",
  APPROVAL_REJECTED: "Approval decision: rejected",
  APPROVAL_EXPIRED: "Approval expiry",
  APPROVAL_CANCELLED: "Approval cancellation",
  OPERATION_ATTEMPTED: "Operation attempt",
  OPERATION_COMMITTED: "Committed operation",
  VERIFICATION_PERFORMED: "Verification event",
  EXECUTION_COMPLETED: "Completed execution",
};

export function RecordedStages({ events }: { events: AuditEvent[] }) {
  const stages = [
    ...new Set(
      events.flatMap((event) => {
        if (!Object.hasOwn(stageByEvent, event.event_type)) return [];
        const stage = stageByEvent[event.event_type];
        return stage ? [stage] : [];
      }),
    ),
  ];
  if (!stages.length) return null;
  return (
    <section aria-label="Recorded workflow stages" className="py-2">
      <h2 className="mb-3 text-sm font-semibold">Recorded workflow</h2>
      <ol className="ms-1 grid gap-0">
        {stages.map((stage) => (
          <li
            key={stage}
            className="relative border-s border-border pb-4 ps-5 text-sm font-medium last:border-transparent last:pb-1 before:absolute before:top-1.5 before:-start-[0.3125rem] before:size-2 before:rounded-full before:bg-foreground before:ring-4 before:ring-background"
          >
            {stage}
          </li>
        ))}
      </ol>
      <p className="mt-2 text-xs text-muted-foreground">
        Stages reflect recorded events. Expand the technical log for every event and its exact
        sequence.
      </p>
    </section>
  );
}
