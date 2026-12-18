# F7.1 Autonomous Resolution Workspace

## Contract and permissions

All routes below require an active bearer token. The server reloads the account and derives the trusted customer context from its linked customer record; no browser-supplied customer ID or order ID authorizes an operation.

| Operation | Customer | Assigned approver | Administrator | Contract |
| --- | --- | --- | --- | --- |
| `POST /api/v1/executions` | Linked customer only | Denied | Denied | JSON `request` trimmed, 1–4,000 characters; optional `Idempotency-Key`, 8–128 safe characters. `201` on first creation; exact replay `200` with `Idempotency-Replayed: true`; same key with different request `409`. Synchronous agent run can return a terminal or paused persisted status. |
| `GET /api/v1/executions?limit=&offset=` | Own | Assigned scopes | All | `ExecutionPage`; limit 1–100, default 25; offset at least 0. F7.1 uses limit 10 only after an uncertain submission. |
| `GET /api/v1/executions/{id}` | Own | Assigned scopes | All | `ExecutionView`; nonexistent and unauthorized both `404`. |
| `GET /api/v1/executions/{id}/approval` | Own | Denied | Denied | Approval ID, status and expiry for an owned execution. Not used by F7.1. |
| `POST /api/v1/executions/{id}/resume` | Own | Denied | Denied | Requires a bound approved action, compatible persisted provider and a durable lease. No F7.1 UI action. |
| `POST /api/v1/executions/{id}/cancel` | Own | Denied | Denied | Can cancel only an eligible pending execution. No F7.1 UI action; leaving the page is not cancellation. |
| Approval list/detail/decisions | Denied | Assigned scopes, no self-approval | All | Exact persisted approval and decision contracts remain unchanged. F7.1 makes no decision. |
| Audit and verification by execution ID | Own | Assigned scopes | All | Scoped, read-only records remain available to later stages. F7.1 does not display their detailed contents. |

`ExecutionView` has `execution_id`, `customer_id`, persisted `status`, `request`, `current_step`, `iterations`, `tool_calls`, created/updated timestamps, optional `approval_id` and optional `final_response`. The UI displays basic context and safe text. It does not dump checkpoints, traces, reasoning or raw JSON. Validation failures use `422`; authentication/role failures use `401`/`403`; inaccessible detail uses concealed `404`; idempotency conflict uses `409`; service failures use `503`. A network/timeout/invalid response or service error after submission has an uncertain outcome because execution may already have persisted.

| Persisted status | Meaning in F7.1 | Refresh |
| --- | --- | --- |
| `RUNNING` | Nonterminal persisted work | Explicit detail GET only |
| `PAUSED_FOR_APPROVAL` | Awaiting authorized human decision and later customer resume | Explicit detail GET only; no auto resume |
| `REQUIRES_APPROVAL` | Agent proposal requires trusted approval; retained as a safe paused presentation if observed | Explicit detail GET only |
| `COMPLETED` | Backend reports completion after its verification boundary | Terminal; user should inspect actual enterprise records |
| `FAILED`, `UNRESOLVED`, `LIMIT_REACHED`, `NEEDS_CLARIFICATION`, `ESCALATED`, `CANCELLED` | Distinct terminal or handed-off outcomes | Explicit detail GET may still retrieve updated metadata |
| Unknown | Neutral fallback; no invented success or progress | Explicit detail GET |

The backend execution route runs the bounded LangGraph service synchronously. It persists an initial execution and durable checkpoints. Approval pauses return without a mutation; authorized approver decisions do not themselves resume the agent. Resume uses a lease and provider compatibility checks. Recovery and enterprise operation idempotency are separate from submission idempotency. No streaming or background-worker contract is assumed. The existing cancel route is restricted to eligible pending executions; F7.1 does not expose it because cancellation timing needs its own workflow.

## Customer workflow

`/resolution` is a customer-only lazy route. Customer Order Detail links to `/resolution/order/{orderId}`. The path ID is independently retrieved through the existing authorized order detail endpoint before it can be used. The selector shows at most 50 authorized orders, matching the current order-list limit and sort. The backend accepts only natural-language request text, so the selected order number is visibly prefixed to the text reviewed in confirmation. Selection is not a server-enforced agent scope. The form rejects blank and over-4,000-character composed requests without truncation or discarding the issue text.

The confirmation displays the exact submitted text and explains record inspection, authorized operations, possible human approval and simulated financial effects. No execution starts on page load, selection, editing, navigation, dashboard display or command-palette use. A synchronous in-flight ref blocks repeated confirmation events, and each reviewed attempt receives a UUID `Idempotency-Key`. The backend has a unique `(customer_id, submission_key)` constraint and exact-request replay semantics. The frontend does not auto retry POST on focus, reconnect or timeout. It does not claim that button locking alone provides exactly-once execution.

After a lost response, the page says the outcome is unknown, blocks another accidental submit, and offers a user-triggered view of ten recent scoped execution IDs. Similar text is not treated as correlation. The idempotency key is held in component memory for that attempt and is not stored in a URL or browser storage; after a reload, the UI cannot definitively match a lost response to a record. Starting a different request is a deliberate user action. HTTP request cancellation or leaving the page cannot be interpreted as stopping the backend agent.

The basic outcome links to `/resolution/executions/{id}`, which reads the persisted record with a session-keyed, abortable query. The detail route allows backend-scoped customer, approver and administrator reads, while only customers see the submission destination. It has explicit status refresh with no automatic polling. No POST is replayed on route remount or refresh. Account replacement clears query cache and keys component state by session; late previous-session responses are rejected by the central client and unmounted UI. Authorization loss hides protected content. Requests/results are kept out of localStorage, sessionStorage, query strings, command search and global notifications. Agent text renders as ordinary React text, never HTML or Markdown.

The workspace shows authenticated customer profile, DEMO/LIVE runtime mode, agent availability, policy-index readiness and database readiness. Only authoritative unavailability (unlinked/mismatched identity, agent unavailable or database `503`) disables review. An optional panel failure does not invent a backend prerequisite. LIVE configuration and ready policy index do not prove provider connectivity or execution success.

## Deterministic integration and limits

The isolated Playwright harness migrates a temporary SQLite database, creates fictional accounts and orders, copies two existing fictional demonstration policies into a temporary corpus, and builds a local FAISS index. It asserts `DemoProvider` and `FakeEmbeddingProvider` and empty OpenAI/Gemini keys. The existing fictional Customer A owns a delivered order with simulated payment and stock; reusing it preserves the explorer fixtures' expected counts. Actual FastAPI POSTs run LangGraph and persist checkpoints/approval requests; a harness-only read endpoint checks temporary inventory, replacement, approval and execution rows. Browser monitoring checks for unexpected off-origin requests. These safeguards establish that this integration uses deterministic local providers; they do not test LIVE connectivity.

The DEMO provider detects replacement-related terms in request text. A read-only fixture therefore asks about the most recent order without those terms. This provider behavior is preserved, not changed for frontend tests. The approval-paused scenario creates a temporary execution and approval without reserving inventory. Enterprise mutations, if any future fixture exercises them, require an explicit before/after temporary database assertion. No persistent database, FAISS index, payment gateway, or live enterprise data is used.

F7.1 defers detailed timelines, tool calls, policy evidence panels, approval decisions, automatic resume, cancellation UI, streaming, history center, verification center and audit center. The order list is capped at 50 with no server search; a prelinked order outside that page can still be validated by detail GET. No formal accessibility certification or LIVE provider verification is claimed. Final test totals, coverage, bundle measurements and screenshot locations are recorded in the [implementation roadmap](IMPLEMENTATION_ROADMAP.md).

## F7.2 recorded activity

The existing `GET /api/v1/audit/executions/{execution_id}` endpoint returns a customer-scoped `ExecutionAuditHistory`: a summary, timeline events ordered by persisted `sequence_number`, tool-related event subset, policy references, approval metadata, recovery events, verification results, and final status. The route checks the same customer/assigned approver/admin scope and conceals unavailable records with 404. The frontend fetches this separately from the execution detail GET, keyed by session and execution ID, and refreshes both only on explicit user action.

Audit event metadata is passed through a backend recursive safe-value filter that removes keys associated with arguments, prompts, content, tokens, credentials, and raw output. The audit currently records tool name, success boolean, evidence ID and selected policy references, but not tool input/output payloads or timestamps per invocation. The UI therefore shows recorded event labels, sequence, actor, timestamp, and allow-listed tool/outcome/reference fields. It does not present checkpoint messages, raw agent reasoning, approval payloads/decisions, or fabricate a LangGraph path. Empty and unavailable history are distinguished from proof that no operation occurred. Recovery and verification messages appear only when their corresponding event types exist.

Tool argument and output inspection, detailed workflow graph, exact trace monetary rendering, and record navigation are unsupported by the current safe audit response and remain deferred pending a separately authorized backend contract. Execution GET includes only status, request, current step, iteration/tool-call counts, timestamps, approval ID and final response; it does not establish provider identity or per-tool durations. The trace endpoint may include decision lifecycle events, but the F7.2 view does not expose approval decisions.

F7.3 adds read-only historical policy identifiers, operation events, independent verification attempts and recorded recovery events to this same execution detail route. It obtains verification through the separately authorized existing verification GET and distinguishes agent completion from persisted verifier outcomes. The isolated approved-replacement fixture exercises real approval, resumption, stock reservation and independent verification; browser evidence inspection itself remains GET-only. See [the F7.3 audit](RESOLUTION_EVIDENCE.md).

## Customer approval controls

A customer follows the execution record link to read approval status, confirm a resume after approval or cancel an eligible paused execution. A failed or lost response is reconciled from authoritative execution, approval and evidence reads. The backend retains its approval and lease checks. See the [workspace guide](HUMAN_APPROVAL_CENTER.md).

## F9.1 history integration

Recent execution inspection shares a session scoped first page list query with [Execution History](EXECUTION_HISTORY.md). A successful submission invalidates history pages.
