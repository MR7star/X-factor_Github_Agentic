# Human Approval Center

Phase B's isolated replacement flow exercises browser approval and customer resume, while its refund flow uses an exact-payload operator approval before customer resume. Existing lost-response and conflict tests remain part of the complete suite; see [End-to-end Verification](../END_TO_END_VERIFICATION.md).

Approvers open **Human Approval Center** from the sidebar, dashboard or command palette. The server restricts them to assigned customers. Administrators use the same workspace with their global approval scope. Customers use the approval section in their own execution detail. The paused execution metric can link to the queue and counts executions in `PAUSED_FOR_APPROVAL`.

## API inventory

All paths begin with `/api/v1`. The authenticated server identity determines the decision actor. Approver and administrator decisions retain the existing self-decision restriction. Missing or out-of-scope records are concealed.

| Operation | Authority | Contract and behavior |
| --- | --- | --- |
| `GET /approvals` | Assigned approver, administrator | `ApprovalQueueView[]`. Returns unexpired pending records in creation order. Read only. |
| `GET /approvals/{approval_id}` | Assigned approver, administrator | `ApprovalQueueView` with recorded status, timestamps, immutable operation, decision actor and reason. 404 conceals unavailable records. |
| `POST /approvals/{approval_id}/approve` | Assigned approver, administrator | `DecisionRequest` and `ApprovalDecisionView`. Records approval and audit activity. The execution stays paused. |
| `POST /approvals/{approval_id}/reject` | Assigned approver, administrator | Same request and response. Records rejection and escalates the execution. |
| `GET /executions/{execution_id}/approval` | Owning customer | `ExecutionApprovalView` with nullable reference, status and UTC expiry. Exact amount, quantity and decision reason are absent from this response. |
| `POST /executions/{execution_id}/resume` | Owning customer | No body. Returns `ExecutionView`. Requires the backend-bound approval, compatible checkpoint and lease. May commit a simulated operation and run independent verification. Generic 409 covers existing state conflicts. |
| `POST /executions/{execution_id}/cancel` | Owning customer, execution paused | No body, 204 on successful cancellation. A 404 can indicate loss of access or an ineligible execution. The UI reconciles through scoped reads. |

Both decision writes accept only an optional trimmed reason of at most 1,000 characters. Repeated or conflicting decisions return 409. The first decision at or after expiry can return HTTP 200 with `EXPIRED`. The UI uses the returned status and refreshes authoritative detail. A device clock check can disable a control as a precaution. Expiry in the persisted state remains a server decision.

## Queue, detail and confirmation

The queue has no historical inventory, pagination, server filters, or secondary tie-break. It preserves response ordering. Search matches loaded approval, execution and customer references or operation text. The operation filter, clear action, and displayed and loaded counts work without adding a network request. Detail uses a separate scoped read and links to the execution evidence view. A denied read conceals and evicts protected records.

The detail and decision confirmation show only allowed parameters. Refunds show the exact two-decimal string and payment reference. Replacements show the order-item reference and quantity. Text, including the reason, is displayed literally. Positive, negative, expired, cancelled and unrecognized responses get different recorded-state feedback. Approval and independent verification are separate.

The customer confirmation uses the approval and execution references. Matching audit evidence can identify the type of operation. The server binds exact operation parameters. After rejection or expiry clears the active reference, a persisted audit event can still explain the outcome. The page preserves existing policy, activity, operation and verifier evidence.

## Duplicate prevention and response loss

Synchronous guards are keyed by session and resource. They cover both operator decisions on an approval and both customer controls on an execution. They survive route remounts. The client checks current records before sending the confirmation and compares the session generation before each write and when processing its response. Queries consume abort signals. Session replacement drops protected views and cache data. A response from a replaced session cannot publish a new session notification.

The app sends each confirmed mutation once. A conflict refreshes authorized state. A timeout, lost response or ambiguous 5xx leaves the outcome unknown. Operators can refresh approval detail to see a terminal decision and its recorded actor. Customers can refresh execution, approval, audit and verification records. A paused or indeterminate record after an ambiguous customer operation keeps the controls unavailable. If reads cannot establish the outcome, the screen directs the user to authorized support. Leaving the page does not cancel an accepted server operation.

## Verification and boundaries

The browser harness migrates temporary SQLite and indexes fictional policies using temporary FAISS. It uses DEMO reasoning and fake embeddings with blank genuine provider keys. The deterministic expiry fixture sets the expiry in the isolated database, then the genuine API evaluates it. The real-loss tests forward the POST and then discard the response. The exact maximum refund display and a resume 503 use controlled responses.

The workflow uses the existing 33 operations, F8.0 lifecycle, approval consumption, resume leases, transaction behavior, exact arithmetic, auditing and independent verification. The operator center provides no reassignment, batch or override action. Customer requests have no global approval queue. This stage leaves cross-host concurrency and formal accessibility certification outside the verified scope. See the [verification record](IMPLEMENTATION_ROADMAP.md).

## Capture manifest

The browser tests write the following PNG files to `web/test-results/f8.1/`. The exact refund capture substitutes a controlled response to show the maximum amount. The response loss captures follow genuine committed operations with a deliberately discarded transport response.

| Capture | Capture | Capture |
| --- | --- | --- |
| `01-approver-queue-dark` | `09-approve-confirmation` | `17-customer-approved` |
| `02-approver-queue-light` | `10-reject-confirmation` | `18-resume-confirmation` |
| `03-administrator-queue` | `11-approved` | `19-cancel-confirmation` |
| `04-queue-filter` | `12-rejected` | `20-resume-response-lost` |
| `05-empty-queue` | `13-expired` | `21-independently-verified` |
| `06-approval-detail` | `14-conflict` | `22-mobile-queue` |
| `07-exact-refund-controlled` | `15-decision-response-lost` | `23-mobile-detail-confirmation` |
| `08-replacement-summary` | `16-customer-pending` | `24-concealed` |

## F9.1 history integration

Operator decisions and customer resume or cancellation invalidate session scoped [Execution History](EXECUTION_HISTORY.md) pages. Approval and continuation remain separate actions.
