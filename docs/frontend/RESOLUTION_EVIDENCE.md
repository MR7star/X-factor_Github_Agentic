# F7.3 Resolution Evidence and Recovery Presentation

## Existing HTTP contracts and authorization

| Operation | Scope | Evidence used here | Limits |
| --- | --- | --- | --- |
| `GET /api/v1/executions/{execution_id}` | Customer owner; assigned approver; administrator | Persisted status, request, final agent response, creation/update times and approval ID | The response is an agent execution overview, not an independent verification result. |
| `GET /api/v1/audit/executions/{execution_id}` | Independently checks the same execution customer scope | Ordered event timeline, policy reference identifiers, operation events, approval events and recovery events | Event metadata is sanitized. The response contains broader approval and verification structures; the UI projects only supported fields. No raw tool arguments or outputs are exposed. |
| `GET /api/v1/verification/executions/{execution_id}` | Independently checks the same execution customer scope | All persisted verification attempt records, their status, type, reason, timestamp, operation ID and allow-listed evidence fields | The route returns a generic dictionary rather than a generated typed response model. Check evidence has no per-check passed/failed booleans. |
| `GET /api/v1/policy/documents` and `GET /api/v1/policy/documents/{document_id}` | Any active authenticated role | Current active policy library for optional navigation | Current content is not proof of the policy passage used by a historical execution. A historical policy identifier is not a document UUID. |
| Authorized enterprise explorers | Customer owner; assigned approver; administrator, with administrator-only catalog/inventory resources | Optional current refund inspection by recorded payment ID | Explorer data is current state, never a reconstructed historical result. |

For the three execution-specific GETs, an anonymous caller receives 401; another customer and an unassigned approver receive a concealed 404; the owner, assigned approver and administrator receive authorized records. The browser does not fetch unrestricted records and filter them locally. The customer-only submission and approval workflows are unchanged. No new backend route, model or migration was added.

## Evidence presentation

The execution card states the persisted status and agent-generated response. The recorded activity timeline retains the backend's `sequence_number` order, repeated events, unknown-type fallback, sanitized metadata disclosure and UTC times. The resolution evidence panel explicitly separates execution status, operation events and independent verification. A failed, unresolved, escalated, cancelled or limit-reached status does not establish that no intermediate operation occurred.

`POLICY_EVIDENCE_RETRIEVED` events retain policy, version, section and chunk identifiers in retrieval order. When a persisted verification record contains a matching policy result, the panel also shows its recorded excerpt and similarity score as plain text; it does not convert the score into a confidence percentage. A timeline-only reference has no passage, score or effective date, so those fields stay absent. The current library link prefilters by the recorded policy identifier but is labeled as **current** content; it makes no semantic search, embedding request, ingestion or index rebuild. Historical and current policy versions may differ.

`OPERATION_ATTEMPTED` and `OPERATION_COMMITTED` are presented separately. A committed event includes only its recorded operation type, UUID and event time; it is not automatically marked independently verified. A refund verification record with a recorded payment ID can link to the existing scoped Refund Explorer, labeled as current state. There is no automatic related-record fetch. Financial minor-unit numbers in generic verification evidence may exceed JavaScript's safe integer range and are withheld; no arbitrary audit metadata is converted into an exact amount or total. The interface does not invent a currency.

The independent verification section preserves every returned attempt in backend order (`verified_at`, then `attempt_number`). It distinguishes `VERIFIED`, `FAILED`, `INCONCLUSIVE`, `NOT_APPLICABLE`, unknown outcomes, no records and service failure. It displays the verification ID, operation ID, type, attempt, recorded timestamp and reason code. Its disclosure permits only known fields such as persisted refund/payment/replacement references, row counts and replacement quantities. Evidence arrays can contain raw current-state snapshots, idempotency keys and numeric money fields; those are not rendered. A record is an outcome for that verification attempt, not a blanket guarantee about all execution steps. No record is not labeled pending.

Recovery presentation uses only recorded `RETRY_SCHEDULED`, `RECOVERY_ATTEMPTED` and `CHECKPOINT_RESTORED` audit events, with their actual time and supported tool, mode or attempt metadata. Repeated tool calls are not considered recovery. The current deterministic browser scenario produced no recovery event; a controlled frontend response exercises rendering and is identified as synthetic. Missing events do not prove that recovery never happened. Approval lifecycle events are counted as recorded references; a request, grant, resumption and verified operation remain distinct.

## Query and safety behavior

The detail, audit and verification GETs have separate session-aware, abortable TanStack Query keys and independent loading/error states. Ordinary verification failure leaves the authorized overview and timeline visible with a local read-only retry. Ordinary audit failure leaves the overview and verification section visible. A 403/404 from any of the three identically scoped endpoints conceals the page, disables reads and evicts all three cached records; a later service failure cannot restore them. Manual refresh reissues three GETs and never submits, resumes, retries an agent, invokes a tool or initiates verification. Account replacement remounts the page and clears old-session cache and disclosure state. No evidence is stored in browser storage.

All displayed strings use React text rendering. Nested API objects, raw agent state, checkpoint JSON, arbitrary URLs and private model reasoning are not rendered. Synthetic script-shaped evidence stayed literal in unit and browser tests. Timestamps are shown in UTC when recorded; missing or invalid times are labeled unavailable. No provider latency, recovery duration, evidence completeness percentage, confidence score or undocumented failure explanation is calculated.

## Isolated verification and limitations

The browser harness migrates a temporary SQLite database, uses a temporary FAISS index, fictional accounts, `DemoProvider`, `FakeEmbeddingProvider` and blank genuine provider keys. An actual approved replacement used the existing approver decision and customer resume HTTP routes only during fixture creation. In the complete 65-case browser run, available stock changed **12→11**, reserved stock **3→4**, replacements **0→1**, approvals **2→3**, and executions **6→7**. The counts include earlier fixture operations in the same temporary suite; a focused two-case run started from approvals **0→1** and executions **3→4**. The independent verifier persisted a `VERIFIED` replacement result and the audit contained `OPERATION_COMMITTED` and `VERIFICATION_PERFORMED`. Browser visualization itself made GET requests only. The test fixture operations did not touch a persistent database or index and made no genuine AI or payment-gateway request. The harness asserts the deterministic provider objects and blank external credentials; browser monitoring additionally rejects unexpected off-origin requests.

Controlled responses supplement the real integration for no policy references, multiple verification attempts, verification failure, completed execution with unavailable verification, recorded recovery, failed execution, service errors and untrusted long content. They establish presentation behavior only, not actual backend verifier or recovery behavior. The real paused execution has no verification record and no recovery event. Raw tool inputs/outputs, per-check success flags, historical policy effective dates when not persisted, and a full verification or audit center remain deferred. Formal WCAG certification is not claimed.

Verification commands, coverage, bundle measurements, dependency findings and the 22 ignored captures under `web/test-results/f7.3/` are recorded in [the implementation roadmap](IMPLEMENTATION_ROADMAP.md).

## F8.0 approval compatibility

The F7.3 evidence panels remain read-only. F8.0 preserves the separate approval, resume, operation and verification boundaries while hardening their backend contract. The actual isolated approved-replacement flow still depends on an operator decision followed by an owning-customer resume; approval alone does not establish a committed or independently verified operation. See [the backend lifecycle audit](../APPROVAL_AUTHORIZATION_AND_LIFECYCLE.md).

## Evidence after a human decision

The approval detail links to the existing scoped execution. The customer detail can use recorded approval events when the active reference has cleared and uses persisted verifier results for verification. A decision receipt, execution outcome and independent verifier result are displayed separately. See the [workspace guide](HUMAN_APPROVAL_CENTER.md).

## F9.2 verification navigation

Execution detail keeps the F7.3 evidence panel and now links to the Center for execution-scoped discovery and local attempt filtering. Both views share the same session-specific verification query and allow-listed evidence adapter. The Center adds no verifier action. See [Independent Verification Center](INDEPENDENT_VERIFICATION_CENTER.md).
