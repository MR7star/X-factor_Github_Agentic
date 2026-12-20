# Streamlit to React Feature Parity Matrix

Phase B verifies React's existing resolution, approval, history, verification and audit workspaces against actual isolated DEMO services. Streamlit remains in place until F12. See [End-to-end Verification](../END_TO_END_VERIFICATION.md).

“Current” describes what the Streamlit pages do today. “API support” describes existing FastAPI capabilities. React status records the staged migration. Items marked as backend work must not be represented by frontend-only filtering or fabricated data.

## F3.2 role-aware shell

F3.2 implements role-specific Overview copy and navigation metadata only. The sidebar links to the existing Overview and Account screens. Other supported-but-not-built features appear as noninteractive “Planned” cards; unsupported capability cards are omitted. Their direct URLs are guarded and return an unavailable page without business API requests. This is shell/navigation parity, not business workflow parity.

| Role     | Active navigation               | Planned capability previews                                                                                                                              | Guarded unsupported routes                                                                           |
| -------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| CUSTOMER | My Overview, My Account         | New Resolution, My Requests, My Orders/Payments/Refunds, Policy Intelligence, Verification                                                               | Approvals, enterprise/global data, execution monitoring, audit, settings/help, runtime               |
| APPROVER | Approval Overview, My Account   | Approval Queue, scoped orders/executions, Policy Intelligence, Verification, Audit                                                                       | Assigned-customer listing, customer resolution submission, product/inventory, settings/help, runtime |
| ADMIN    | Operations Overview, My Account | Execution Monitoring, Approval Management, Orders, Products, Inventory, Payments, Refunds, Policy Intelligence, Verification, Audit, Runtime Information | Customer listing/search and unsupported settings/help                                                |

Role checks are only frontend presentation and navigation controls. The API remains responsible for ownership, approver customer scope, and every read or mutation. Product/inventory is not shown to customers under the F5.0 administrator-only backend policy. No feature statistics or fabricated records are shown.

| Streamlit page / feature                 | Current behavior                                                                     | API contract                                                    | React parity plan                                                                                  | State / gap                                                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `app.py` login                           | Email/password form, stores bearer in `st.session_state`, then calls `/auth/me`      | `POST /auth/login`, `GET /auth/me`                              | Login route, memory token, identity bootstrap                                                      | Supported; refresh re-login is current contract                                                             |
| `app.py` nav                             | Overview/workspace/history/enterprise/policy/audit; approval item for approver/admin | Role in `/auth/me`                                              | Responsive role-aware nav; do not use nav as authorization                                         | Supported transformation                                                                                    |
| Shared logout                            | POST logout, clear local token even if API is unavailable                            | `POST /auth/logout` increments token version                    | Clear memory/query cache, then best-effort revoke                                                  | Supported                                                                                                   |
| Overview runtime                         | Mode, reasoning/embedding provider/model, index ready                                | `GET /runtime`                                                  | Runtime panel with non-secret metadata                                                             | Supported                                                                                                   |
| Overview counters                        | Execution, pending approval, orders, payments, refunds                               | `GET /dashboard/summary` scoped counts                          | Data cards, skeleton/error/empty states                                                            | Supported; analytics are a separate bounded endpoint                                                        |
| Execution activity analytics             | No historical chart or status distribution                                          | `GET /dashboard/analytics?range_days=7|30|90`                    | UTC activity chart, persisted status counts, recent records, verification-attempt counts             | Supported from scoped records; approval/duration/success-rate metrics deferred                              |
| New resolution                           | Request form max 4,000; one key reused on retry until success, then new key          | `POST /executions` with optional `Idempotency-Key`              | Request composer, duplicate-submit prevention, exact key reuse                                     | Supported                                                                                                   |
| Execution result                         | Shows status, final response or processing text, approval ID, raw JSON               | `ExecutionView` response                                        | Structured summary and next action, no raw JSON as primary UI                                      | Supported transformation                                                                                    |
| Execution detail                         | Fetch by last execution ID                                                           | `GET /executions/{id}`                                          | Route by execution ID, scoped detail                                                               | Supported                                                                                                   |
| Approval checkpoint                      | Show approval status/expiry; customer can resume after approval                      | `GET /executions/{id}/approval`, `POST /executions/{id}/resume` | Explicit status, expiry, resume confirmation; refetch on outcome uncertainty                       | Supported; no general recovery endpoint                                                                     |
| Cancel execution                         | No current Streamlit button                                                          | `POST /executions/{id}/cancel`                                  | Add only after desired cancel semantics clarified; show server-confirmed result                    | API supported, current Streamlit parity has no control                                                      |
| Enterprise account                       | JSON response from `/resources/me`                                                   | Customer-only profile route                                     | Customer profile card                                                                              | Supported only for CUSTOMER; no account editing                                                             |
| Enterprise orders                        | Scoped list; first 50 default and no detail navigation in current page               | `GET /resources/orders?limit=` and order detail                 | Table/detail drawer, load detail by UUID                                                           | Supported, no offset/search/status filters                                                                  |
| Enterprise payments/refunds              | JSON list                                                                            | `GET /resources/payments`, `GET /resources/refunds`             | F5.3 role-scoped tables and cards, exact amounts, inspection sheets, order and payment links        | Implemented read-only. Search and filters apply to unpaginated loaded results.                               |
| Enterprise replacements                  | JSON list                                                                            | `/resources/replacements`                                       | History table linked to order                                                                      | Supported read-only                                                                                         |
| Enterprise products/inventory/warehouses | JSON lists                                                                           | `/resources/products`, `/inventory`, `/warehouses`              | Reference tables                                                                                   | ADMIN-only global reads; customer order product details remain available |
| Policy readiness                         | Displays `status` from route                                                         | `GET /policy/readiness`                                         | Distinguish coarse configured status from runtime validated FAISS readiness                        | Supported with honest label; backend readiness mismatch remains                                             |
| Policy search                            | Category selector, min query guidance, JSON results, active documents                | `POST /policy/search`, `/documents`, `/documents/{id}`          | Search, evidence excerpts/citations, score, doc detail                                             | Supported; global corpus; `unavailable` and `no_match` differ                                               |
| Execution history                        | First 50 rows and selected detail                                                    | `GET /executions?limit=50`, detail                              | Paginated table with offset and detail page                                                        | Supported; server-side search/status/sort unavailable                                                       |
| Audit timeline                           | User selects execution and manually loads timeline                                   | `GET /audit/executions/{id}`                                    | Ordered timeline, safe event display                                                               | Supported, unpaginated                                                                                      |
| Independent verification                 | User selects execution and loads verification results                                | `GET /verification/executions/{id}`                             | Verification type/status/reason/evidence presentation                                              | Supported, unpaginated; never render INCONCLUSIVE as success                                                |
| Approval queue                           | Approver/admin gets pending approvals; decision reason; approve/reject               | `/approvals`, detail, `/approve`, `/reject`                     | Prioritized queue + operation/policy/customer review and confirm                                   | Supported; add in-flight lock/refetch due no decision idempotency                                           |
| Search executions                        | Not implemented in Streamlit                                                         | No search endpoint                                              | Defer until backend supports query/search                                                          | Backend extension                                                                                           |
| Status filter across full history        | Not implemented                                                                      | List endpoint lacks status filter                               | Client-only for loaded page only; label scope; proper control needs API                            | Backend extension for global filtering                                                                      |
| Customer list or switch customer         | Not implemented                                                                      | No customer list endpoint                                       | Do not expose                                                                                      | Unavailable/admin extension required                                                                        |
| Resource create/update/delete            | Not implemented                                                                      | No resource administration endpoints                            | Do not expose                                                                                      | Unavailable                                                                                                 |
| Real-time progress                       | Workspace says “processing” while submit request awaits; no event stream             | Synchronous submit and persisted history only                   | Wait honestly; after return show persisted status; optional light polling for known nonterminal ID | No in-flight progress stream                                                                                |
| Theme/settings                           | No theme or account setting page                                                     | `/auth/me`, `/runtime` read-only                                | Local light/dark preference; display-only account/runtime                                          | Theme frontend-only; account/provider setting unsupported                                                   |

## Retirement gate for Streamlit

Keep `app.py`, `frontend/`, Streamlit dependencies and `Dockerfile.frontend` until all are demonstrated:

- React customer/approver/admin sign-in, role-specific navigation, token expiry, logout revocation, and scope enforcement.
- Parity for every supported row above, including no-match/unavailable/error states.
- Backend resource authorization finding is resolved or explicitly accepted and reflected in UI visibility.
- Request idempotency, approval decisions, approved resumption, rejection, cancellation, timeout reconciliation, and customer isolation verified.
- Policy citations and independent verification states displayed from backend evidence.
- Keyboard/screen-reader/accessibility and responsive layouts reviewed.
- Unit, integration, security, and E2E tests pass using deterministic fixtures/DEMO mode with no live model quota.
- Production build and reverse-proxy/Docker readiness verified; docs and operator runbooks updated.
- A rollback window and supported old/new frontend routing plan are exercised.

Only then propose Streamlit retirement as a separately reviewed change.

## F3.3 shared interactions

F3.3 adds application-only command search, role-filtered navigation/actions, session-local notification history and real clipboard feedback, reusable confirmation/async primitives, and responsive authenticated-header controls. It adds no enterprise workflow, persistent notification service, fake business record, or global enterprise search. The current clipboard feedback is the only production event source; future modules can publish real outcomes through the session-bound interaction provider.

## F4.1 dashboard implementation note

The React Overview consumes the scoped dashboard summary and the F4.2 bounded analytics endpoint, plus runtime, policy readiness, and public health/readiness endpoints. Metric meanings are documented in [API contracts](API_CONTRACTS.md#f41-dashboard-field-mapping) and [F4.2 semantics](API_CONTRACTS.md#f42-analytics-field-semantics). Dashboard counters and analytics are backend-scoped for each role; only admin sees provider runtime detail. Customer and approver workspaces do not expose enterprise-wide counts. Request submission, approval decisions, resource explorers, and monetary totals remain deferred. The dashboard uses no inferred trends or unsupported durations.

## F5.1 explorer parity

Customer Profile and role-scoped order list/detail are functional. Customer Profile uses the linked enterprise contact fields. Orders include embedded product references and exact price strings. Search and filters cover the loaded order window. A customer directory and real pagination require additional API contracts. Catalog, stock, payment and refund destinations remain scheduled for their own stages.

## F5.2 administrator resource parity

| Resource | React destination | Read-only workflow |
| --- | --- | --- |
| Active products | `/enterprise/products` | Search the catalog, inspect loaded records and exact pricing, copy IDs, and open related inventory. |
| Inventory | `/enterprise/inventory` | Search and filter loaded stock rows, inspect quantity buckets, and find a product or warehouse by ID. |
| Warehouses | `/enterprise/warehouses` | Search names, locations and IDs. Inspect loaded records and find their inventory rows. |

Only ADMIN sees these destinations and commands. Customers and approvers continue to see authorized product fields in Order Detail. Payment and refund exploration is covered by F5.3 below.

## F5.3 financial explorer parity

| Destination | Customer | Approver | Administrator | Read-only workflow |
| --- | --- | --- | --- | --- |
| `/enterprise/payments` | My Payments | Scoped Payments | Payments | Search, filter and inspect exact amounts and IDs. Open the related authorized order or find matching refund records. |
| `/enterprise/refunds` | My Refunds | Scoped Refunds | Refunds | Search and inspect exact amounts, statuses and individual reasons. Find the matching loaded payment or open the authorized order. |

Dashboard metric links use their role-specific labels. Order Detail links to both explorers filtered by order ID. Financial mutations, settlement, refundable balances, dedicated financial details and server pagination remain deferred.

## F6 policy parity

Customers, approvers and administrators can open `/policies`, browse the shared active policy library, inspect a document, check index readiness and explicitly retrieve passages. The existing backend gives all three roles the same policy access and permits all three to read `/api/v1/runtime`; the dashboard's detailed runtime panel is currently ADMIN-only. The command palette and dashboard provide navigation only. Policy upload/edit/delete, index rebuilding, provider management, generated answers and eligibility decisions remain unavailable. [The F6 audit](POLICY_INTELLIGENCE.md) records the exact endpoint inventory and authorization matrix.

## F7.1 resolution parity

Linked CUSTOMER accounts may submit an explicitly confirmed resolution through `/resolution`, including a visible reference to an authorized selected order. APPROVER and ADMIN accounts cannot submit. All three roles may retrieve execution details only within the backend's customer/assigned/global scope; F7.1 provides a basic direct detail route, not a history center. The existing backend supports approval decisions for scoped approvers/admins and owned-customer resume/cancel, but their UI actions remain deferred. No LangGraph trace, streaming, audit center or verification center is exposed. [The F7.1 audit](RESOLUTION_WORKSPACE.md) gives the full matrix.

## F7.2 execution inspection parity

Customers inspect their own execution overview and audit events; assigned approvers inspect assigned customer executions; administrators inspect global authorized executions. The backend scopes both GETs independently. The dashboard's scoped recent IDs link to the existing detail route. Timeline and metadata disclosure are read-only. Raw tool input/output, inferred call/result pairing, decisions, resume, cancellation, full history and detailed verification remain deferred. See [the F7.2 audit](EXECUTION_VISUALIZATION.md).

## F7.3 resolution evidence parity

The three backend-authorized roles can inspect execution-specific verification records and recorded policy, operation and recovery evidence within the existing detail route. The verifier endpoint independently enforces the execution's customer scope. Historical reference identifiers can prefilter the current policy library, while current refund records are reached only through the existing scoped explorer. No evidence panel mutates an execution or enterprise record. Full verification, audit, recovery-control and approval workspaces remain deferred. See [the F7.3 audit](RESOLUTION_EVIDENCE.md).

## F8.0 approval backend parity

The existing backend supports an assigned-approver/admin queue, authorized approval detail, approve/reject decisions, owning-customer approval status and separate owning-customer resume. F8.0 verified and typed these contracts, hardened stale assignment and approval binding, and clarified expiry/conflict behavior. No React approval center or mutation control was added. Queue pagination, filtering, reassignment, multi-level approval and automatic resume remain unsupported. See [the integration contract](APPROVAL_CENTER_CONTRACT.md).

## F8.1 approval parity

| Capability | Customer | Assigned approver | Administrator |
| --- | --- | --- | --- |
| Actionable operator queue and direct detail | Unavailable | Assigned customers | Global approval scope |
| Confirm approve or reject | Unavailable | Assigned customers | Global approval scope |
| Execution approval status, resume and eligible cancellation | Own execution | Unavailable | Unavailable |
| Execution audit and verification evidence | Own execution | Assigned customers | Global execution scope |

The dashboard's paused execution count and the queue's loaded approval count have separate meanings. Historical approval search, batch decisions and reassignment stay deferred. See the [workspace guide](HUMAN_APPROVAL_CENTER.md).

## F9.1 execution history parity

Customer, assigned approver and administrator history routes are active. Server pagination and scoped totals are supported. Search and filters cover the loaded page. See [Execution History](EXECUTION_HISTORY.md).

## F9.2 independent verification parity

Customer, assigned approver and administrator users can now open the Verification Center. It discovers authorized executions through the existing paged list and reads verifier attempts only for a selected execution. Global verification listing, per-check results and verification actions remain unavailable. See [Independent Verification Center](INDEPENDENT_VERIFICATION_CENTER.md).

## F9.3 audit parity

All three roles can inspect audit events for an execution within their backend-enforced scope. The Center supports paged execution discovery and local event filtering. A global audit inventory, event export, and audit mutation controls remain unavailable. See [Audit Center](AUDIT_CENTER.md).

## F10 settings and help parity

All roles can review authenticated identity, switch the existing local theme preference, check database readiness, sign out, and read role-aware help. Only administrators request the existing runtime metadata. Account edits, password changes, and server settings persistence remain unavailable. See [Settings and Help](SETTINGS_AND_HELP.md).

## F11.1 visual parity

All three roles retain their existing authorized routes and actions. The responsive header uses the same route breadcrumb data, visually hiding it at narrow phone widths where labels had become unreadable while keeping it accessible to assistive technology; each page retains its visible heading. No API, permission, or business capability changes were made. See [Visual polish and responsiveness](VISUAL_POLISH_AND_RESPONSIVENESS.md).
