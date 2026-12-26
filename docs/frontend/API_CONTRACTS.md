# Verified FastAPI Contracts

F11.2 regenerated types for the typed audit and verification transport. Deliberately removed internal fields are listed in [Security Assessment](../SECURITY_ASSESSMENT.md); React evidence views consume the remaining supported references and exact decimal strings.

## Audit method and conventions

The inventory below comes from all registered FastAPI routers and an OpenAPI schema generated with an isolated `sqlite:///:memory:` setting and demo mode. There are **34 method/path operations**. No API request was sent during contract generation. `application/json` is used for JSON bodies and responses unless a route returns `204`.

All `/api/v1/*` operations except public `POST /api/v1/auth/login` and `POST /api/v1/auth/signup` require `Authorization: Bearer <access_token>` through `HTTPBearer`. `/health` and `/health/ready` are also public. Missing, expired, revoked, invalid, or inactive-user credentials return `401`. `require_roles` failures return `403`. Customer-scope misses are generally hidden as `404`. Request validation failures return FastAPI's `422` shape (`detail` list); authentication validation omits the submitted input. Explicit `HTTPException` errors use `{"detail":"..."}`; application service exceptions handled globally use `{"error":{"code","message","details"}}`.

Unless stated otherwise, endpoints have no filtering or sorting parameters and no idempotency key. Pagination is absent except where noted. Signup creates only a fresh customer profile and account; enterprise resource mutations are agent tools behind authenticated execution submission and approval.

## Health and readiness (2)

| Method and path | Purpose; auth | Request/parameters | Response and status | Errors / pagination, filters, sorting | Mutation / React consumer |
|---|---|---|---|---|---|
| `GET /health` | Process liveness; public | None | `200 {status:"healthy", application, version}` (`HealthResponse`) | No auth errors; no pagination/filter/sort | No; web-server health probe |
| `GET /health/ready` | Database readiness; public | None | `200 {status:"ready", database:"connected"}` or `503 {status:"unhealthy", database:"unconfigured"|"disconnected"}` (`ReadinessResponse`) | `503` hides underlying exception details | Read-only; deployment health only, not customer overview |

## Authentication (4)

| Method and path | Purpose; auth / role | Request/parameters | Response and status | Expected errors / query features | Mutation / React consumer |
|---|---|---|---|---|---|
| `POST /api/v1/auth/login` | Sign in; public | `LoginRequest {email: string 3..320, password: string 1..1024}`; email normalized lowercase/trimmed | `200 TokenResponse {access_token, token_type:"bearer", expires_at}` | `401` invalid credentials, `429` rate limited (check `Retry-After`), `503` missing/invalid signing setup, `422` validation; no pagination | Creates stateless access token; Login page |
| `POST /api/v1/auth/signup` | New customer registration; public when enabled | `SignupRequest {name: string 1..255, email: string 3..320, password: string 12..1024}` | `201 UserResponse` | `403` disabled, `409` existing email, `422` validation, `429` rate limited, `503` unavailable | Creates an isolated customer profile/account with server-assigned CUSTOMER role; Signup page redirects to login |
| `GET /api/v1/auth/me` | Current profile; any active authenticated role | Bearer token | `200 UserResponse {id, email, role, customer_id|null}` | `401`; no pagination | No; boot/session identity |
| `POST /api/v1/auth/logout` | Revoke all current user's tokens; any active authenticated role | Bearer token; no body | `204` empty body | `401`; no pagination | Yes, increments account `token_version`; logout action |

### OpenAPI type-generation notes (F2)

The generated TypeScript contracts in `web/src/api/generated/` come from the isolated DEMO-mode FastAPI OpenAPI document. The auth request and success response schemas are generated, and auth path literals are checked against generated operation URL types. The `UserResponse.role` schema remains `string`; the frontend validates the documented/database-supported `CUSTOMER`, `APPROVER`, and `ADMIN` values in a small runtime adapter. The OpenAPI document does not include explicit models for runtime `401`, `403`, login `429`, or signing-config `503` responses. The API client handles those runtime statuses with safe normalized error categories. These gaps do not change the backend contract.

## Runtime and dashboard (3)

| Method and path | Purpose; auth / role | Request/parameters | Response and status | Errors / query features | Mutation / React consumer |
|---|---|---|---|---|---|
| `GET /api/v1/runtime` | Non-secret typed provider/mode/index metadata; any authenticated role | None | `200 RuntimeInfoResponse`: `application_version`, `execution_mode: DEMO|LIVE`, `agent_execution_status: available|configured_unverified|unavailable`, reasoning and embedding provider/model, `reasoning_configuration`, `embedding_configuration`, connectivity (`not_applicable|unknown`), `embedding_dimension|null`, `policy_index_status`, `policy_index_ready`, and deprecated `live_ai` | `401`; no filters. Any live provider connectivity remains `unknown`; provider checks make no external calls | No; settings/runtime card |
| `GET /api/v1/dashboard/summary` | Scoped persisted-record counters; any authenticated role | None | `200 DashboardSummaryResponse {executions, pending_approvals, orders, payments, refunds}`; each count is a nonnegative integer | `401`; no pagination/filter/sort. Customer and approver counts are scoped; admin is global. Empty state returns zeroes | No; Overview. No recent-activity feed or customer/inventory totals |
| `GET /api/v1/dashboard/analytics` | Scoped read-only execution and verification aggregates; any authenticated role | `range_days` integer query; allowed values `7`, `30`, or `90`; default `30` | `200 DashboardAnalyticsResponse`: UTC window, total, exact persisted execution status counts, daily created-record buckets, up to 10 recent safe records, and verification-attempt outcome counts | `401`, `422` for an unsupported range. Customer/approver/admin scope is applied before aggregation; empty approver scope is zero. No pagination or custom dates | No; lazy Overview analytics module |

`GET /api/v1/policy/readiness` remains authenticated and keeps `status: ready|unavailable` plus lowercase `retrieval_mode: demo|live`; it adds `index_status`, `index_ready`, embedding provider/model/dimension, credential-configuration state, and connectivity. Runtime and policy readiness invoke a shared two-second cached full index validation; actual search revalidates before use. Index states distinguish `ready`, `unconfigured`, `empty`, `missing`, `corrupt`, `stale`, and `incompatible`. A status request never creates embeddings, contacts a provider, or rebuilds an index.

`GET /health` is public process liveness and returns configured name/version without database/provider access. `GET /health/ready` is public database-only readiness, is read-only, and returns `503` when unconfigured/unavailable. Missing file-backed SQLite paths are not created during the probe. AI or policy degradation does not take the whole service out of readiness.

### F4.1 dashboard field mapping

| UI metric | Endpoint / field | Meaning and scope | Empty/error behavior |
|---|---|---|---|
| Executions / My executions | `GET /api/v1/dashboard/summary` → `executions` | Persisted execution count; customer-owned, approver-assigned scope, or admin aggregate | Zero is shown as `0`; failed summary shows unavailable |
| Pending approvals | Same endpoint → `pending_approvals` | Executions persisted as `PAUSED_FOR_APPROVAL`; not all approval decisions | Zero is shown as `0`; failed summary shows unavailable |
| Orders | Same endpoint → `orders` | Persisted orders under identical role scope | Zero is shown as `0`; failed summary shows unavailable |
| Payments | Same endpoint → `payments` | Persisted payments under identical role scope | Zero is shown as `0`; failed summary shows unavailable |
| Refunds | Same endpoint → `refunds` | Persisted refunds under identical role scope | Zero is shown as `0`; failed summary shows unavailable |

The React overview keeps these five existing counters and adds analytics as an independent query. It does not calculate amounts, revenue, customer totals, success rates, or duration. Runtime comes from authenticated `/api/v1/runtime`; policy status comes from authenticated `/api/v1/policy/readiness`; service status comes from public `/health` and `/health/ready`. Only administrators see provider/model runtime detail. The admin panel displays `execution_mode`, reasoning provider/model/configuration/connectivity, embedding provider/model/dimension/configuration/connectivity, and `agent_execution_status`. `LIVE` means selected mode only; unknown connectivity remains explicitly unverified. Health fetches use a fixed same-origin allowlist and omit bearer headers.

### F4.2 analytics field semantics

`range_days` is restricted to `7`, `30`, or `90`. `start_at` is midnight UTC on the first included calendar date; `end_at` is the query's current UTC time. The interval is half-open `[start_at, end_at)`, includes the current partial UTC day, and excludes future timestamps. `activity[]` contains every UTC date in order, including successful zero-count dates, and `created_count` counts execution records by `AgentExecution.created_at`. `total_executions` and `status_distribution[]` use that same creation-time window and report each record's current status, not a historical status transition. Status counts and daily buckets sum to the same total.

`recent_executions[]` uses the same filter and is ordered by `created_at DESC, execution_id DESC`, limited to 10, with only ID, status, creation time, and update time. It intentionally has no detail link. `verification_attempts` and `verification_outcomes[]` count persisted `VerificationRecord` attempts by `verified_at` during the window, joined to `AgentExecution` for the caller's scope. A single execution can contribute more than one attempt; these are not verified-execution counts. Separate approval-record analytics are deferred; `pending_approvals` remains the F4.1 count of executions currently `PAUSED_FOR_APPROVAL`.

The schema has no reliable terminal timestamp, so completion duration and processing latency are unsupported. A success-rate denominator is not defined for paused, cancelled, failed, unresolved, and nonterminal records, so no rate is returned. PostgreSQL support will need an explicit UTC calendar-date expression instead of the current SQLite `date()` grouping and a database-specific query-plan review.

The header and dashboard interpret a readiness HTTP `503` as database degradation because the backend responded with an explicit database-unavailable result. They report backend unreachable only when both health checks fail at the network layer. A non-`503` HTTP error or a single failed status request is shown as a status-check failure; successful `/health/ready` is sufficient evidence that the application and database readiness check responded. Raw exception details are not rendered.

F4.0 preserves every route and legacy response key. Runtime provider/model fields now report the selected LIVE identity even when its required key is missing; the added configuration fields disambiguate that case from DEMO. The legacy `live_ai` field remains but is deprecated and means only `execution_mode == LIVE`. Streamlit's overview and policy page were updated to use the explicit mode, connectivity, configuration, and index-status fields. Dashboard counts retain their prior wire keys and meaning.

## Enterprise resources (9)

`CUSTOMER` sees its customer-owned orders/payments/refunds/replacements. `APPROVER` sees those records for assigned `user_customer_scopes`. `ADMIN` sees them globally. The `/me` profile route is `CUSTOMER`-only. F5.0 restricts global products, inventory, and warehouses to ADMIN; customers retain product fields embedded in their authorized orders. See the [complete endpoint and monetary audit](../RESOURCE_AUTHORIZATION_AND_MONEY.md).

| Method and path | Purpose; auth / role | Request/parameters | Response and status | Expected errors / pagination, filtering, sorting | Mutation / React consumer |
|---|---|---|---|---|---|
| `GET /api/v1/resources/me` | Own customer profile; `CUSTOMER` with linked customer ID | None | `200 {id,name,email,phone,created_at,updated_at}` | `401`, `403` wrong role/unlinked, `404` missing record | No; customer profile panel |
| `GET /api/v1/resources/orders` | Scoped order list with line items; any authenticated role | Query `limit` integer 1..100, default 50 | `200` array of `{id,order_number,customer_id,status,total_amount,total_amount_exact,created_at,updated_at,items:[{id,product_id,sku,name,quantity,unit_price,unit_price_exact,subtotal,subtotal_exact}]}` | `401`, `422`; SQL limit after scope; ordered `created_at DESC, id DESC`; no offset/filter | No; Orders table |
| `GET /api/v1/resources/orders/{order_id}` | Scoped order details; any authenticated role | UUID path `order_id` | `200` same order object plus items | `401`, scope-hidden/missing `404`, invalid UUID `422` | No; Order detail |
| `GET /api/v1/resources/payments` | Scoped payment list; any authenticated role | None | `200` array `{id,order_id,order_number,amount,amount_exact,status,payment_reference,created_at}` | `401`; all matching rows, `created_at DESC`; no filter/page | No; Payments table |
| `GET /api/v1/resources/refunds` | Scoped refund list; any authenticated role | None | `200` array `{id,payment_id,order_id,amount,amount_exact,status,refund_reference,reason,created_at}` | `401`; all matching rows, `created_at DESC`; no filter/page | No; Refunds table |
| `GET /api/v1/resources/products` | Active catalog; `ADMIN` only | None | `200` array `{id,sku,name,description,unit_price,unit_price_exact,is_active}` | `401`, `403`; active only, ordered by name; no filter/page | No; Products table |
| `GET /api/v1/resources/inventory` | Inventory by product/warehouse; `ADMIN` only | None | `200` array `{product_id,sku,product_name,warehouse_id,warehouse,available,reserved}` | `401`, `403`; ordered product ID then warehouse ID; no filter/page | No; Inventory table. ADMIN-only operational data |
| `GET /api/v1/resources/warehouses` | Warehouse list; `ADMIN` only | None | `200` array `{id,name,location,created_at}` | `401`, `403`; ordered by name; no filter/page | No; warehouse selector/details |
| `GET /api/v1/resources/replacements` | Scoped replacement records; any authenticated role | None | `200` array `{id,order_id,order_number,order_item_id,quantity,created_at}` | `401`; customer scope applied unless admin; `created_at DESC`; no filter/page | No; Replacement history |

There are no customer list/search, product detail, inventory-adjustment, payment-create, refund-create, replacement-create, or warehouse-management HTTP endpoints. An agent may request a simulated refund/replacement as part of `POST /api/v1/executions`; that is a distinct workflow, not a direct resource endpoint.

## Agent executions and recovery (6)

Execution list parameters: `limit` 1..100 default 25 and `offset` >=0 default 0. It sorts `created_at DESC`; it has no status/search/sort filters. `ExecutionView` is `{execution_id,customer_id,status,request,current_step,iterations,tool_calls,created_at,updated_at,approval_id|null,final_response|null}`. Status is a string. Values observed in contracts/storage include `RUNNING`, `PAUSED_FOR_APPROVAL` (persisted state), `COMPLETED`, `FAILED`, `NEEDS_CLARIFICATION`, `REQUIRES_APPROVAL`, `UNRESOLVED`, `LIMIT_REACHED`, `ESCALATED`, and `CANCELLED`.

| Method and path | Purpose; auth / role | Request/parameters | Response and status | Expected errors / idempotency | Mutation / React consumer |
|---|---|---|---|---|---|
| `POST /api/v1/executions` | Submit customer resolution; `CUSTOMER` with linked customer ID | `ExecutionCreate {request:string, trimmed, 1..4000}`; optional `Idempotency-Key` header 8..128 safe characters (`A-Z a-z 0-9 . _ : -`) | `201 ExecutionView`; identical replay returns `200` plus `Idempotency-Replayed:true` | `401`, `403` unlinked/wrong role, `409` same key/different request, `422`, `503` safe service failure | Yes; key scoped by customer and request. Resolution Workspace |
| `GET /api/v1/executions` | History; any authenticated role | `limit`, `offset` above | `200 ExecutionPage {items,limit,offset,total}` | `401`, `422`; role scope: own customer, assigned approver customers, all for admin; no status/search filters | No; Execution History |
| `GET /api/v1/executions/{execution_id}` | Execution detail; any authenticated role | UUID path | `200 ExecutionView` | `401`, scope-hidden `404`, invalid UUID `422` | No; workspace/history detail |
| `GET /api/v1/executions/{execution_id}/approval` | Customer approval state; `CUSTOMER` owner only | UUID path | `200 {approval_id|null,status|null,expires_at|null}` | `401`, `403` unlinked, `404` other/missing execution or approval, `422` | No; approval checkpoint |
| `POST /api/v1/executions/{execution_id}/resume` | Resume an approved operation; `CUSTOMER` owner only | UUID path; no body/key | `200 ExecutionView` | `401`, `403`, `404`, `409` no approved action or invalid current state, `422`, `503` | Yes; not idempotency-keyed. Refetch detail/approval on unknown network result before retry. Workspace |
| `POST /api/v1/executions/{execution_id}/cancel` | Cancel eligible owned execution; `CUSTOMER` owner only | UUID path; no body/key | `204` empty | `401`, `403`, `404` not found/not cancellable, `422` | Yes; not idempotency-keyed. Workspace |

The response omits tool observations, verification records, private reasoning, and the complete checkpoint. `current_step`, counters, status, and eventual final response are safe observable fields. A submitted request is awaited by the API; the browser receives no execution ID until that request returns.

## Approval center (4)

Only `APPROVER` and `ADMIN` can list, inspect, or decide. Approvers are scoped to assigned customers; Admin is unrestricted. A user cannot approve their own initiated execution. Lists include pending records only and have no pagination or filters.

Approval object: `{approval_id,execution_id,customer_id,operation,payload,policy_evidence_references,status,created_at,expires_at,decision_at,approver_id,decision_reason}`. `DecisionRequest {reason:string, trimmed, max 1000, default ""}`.

| Method and path | Purpose; auth / role | Request/parameters | Response and status | Expected errors / features | Mutation / React consumer |
|---|---|---|---|---|---|
| `GET /api/v1/approvals` | Pending approval queue; approver/admin | None | `200` array of approval objects | `401`, `403`; pending only, ordered created time; no pagination/filter | No; Approval Center |
| `GET /api/v1/approvals/{approval_id}` | Approval detail; approver/admin and customer scope | UUID path | `200` approval object | `401`, `403`, scope-hidden `404`, `422` | No; approval detail |
| `POST /api/v1/approvals/{approval_id}/approve` | Record approval decision; approver/admin and scope | UUID path, `DecisionRequest` | `200 {approval_id,execution_id,customer_id,operation,payload,policy_evidence_refs,status,created_at,expires_at,decision_at,trusted_approver_id,decision_reason,consumed_at,consumption_reference}` (`ApprovalView`) | `401`, `403`, `404`, `409` expired/non-pending/invalid state, `422` | Yes; no idempotency key. Approve confirmation, then refetch |
| `POST /api/v1/approvals/{approval_id}/reject` | Record rejection; approver/admin and scope | UUID path, `DecisionRequest` | `200` same `ApprovalView` JSON as approve | `401`, `403`, `404`, `409`, `422` | Yes; no idempotency key. Reject confirmation, then refetch |

Approval payloads are canonical operation details bound to the exact operation and policy references. Treat amounts, quantities, IDs, and expiry as review data, not editable grants. A decision only records approval/rejection; a customer must call the resume route for an approved action to execute.

Read/list payloads use `policy_evidence_references` and `approver_id` while the decision response uses `policy_evidence_refs` and `trusted_approver_id` (and includes consumption fields). This wire-shape inconsistency is current behavior; refetch the detail/list after a decision.

## Policy intelligence (4)

All authenticated roles can read the global active policy corpus and search it; current route code does not filter policy visibility by customer. `PolicySearchInput` is `{query:string, trimmed, 3..1000, category?: refund|replacement|inventory|returns|payment_disputes|approvals|escalation|exceptions, result_count?:integer 1..10 default 5}`. The configured top-k and similarity threshold also bound results.

| Method and path | Purpose; auth / role | Request/parameters | Response and status | Expected errors / pagination/filter | Mutation / React consumer |
|---|---|---|---|---|---|
| `GET /api/v1/policy/readiness` | Validated policy-index availability; any authenticated role | None | `200 PolicyReadinessResponse {status,retrieval_mode,index_status,index_ready,embedding_provider,embedding_model,embedding_dimension,embedding_configuration,embedding_connectivity}` | `401`; no filter. `retrieval_mode` remains lowercase for compatibility; unavailable policy retrieval does not make database readiness fail | No; Policy page |
| `GET /api/v1/policy/documents` | Active document metadata; any authenticated role | None | `200` array `{id,policy_identifier,title,version,source,effective_date,category}` | `401`; active only, policy identifier then version descending; no pagination/filter | No; policy catalog |
| `GET /api/v1/policy/documents/{document_id}` | Active document sections; any authenticated role | UUID path | `200 {policy_identifier,title,version,source,effective_date,category,sections:[{section_identifier,section_title,text}]}` | `401`, `404`, `422`; inactive documents appear not found | No; policy detail |
| `POST /api/v1/policy/search` | Semantic retrieval; any authenticated role | `PolicySearchInput` JSON | `200 {retrieval_status:"matched"|"no_match"|"unavailable",results:[{policy_identifier,title,version,section_identifier,section_title,score,source,excerpt,chunk_identifier}]}`; unavailable may include `message` | `401`, `422`; optional category; `result_count` bounded; no offset/sort | Read-only; Policy Intelligence. Display citations and no-match/unavailable distinctly |

## Audit and independent verification (2)

| Method and path | Purpose; auth / role / scope | Request/parameters | Response and status | Errors / pagination and sorting | Mutation / React consumer |
|---|---|---|---|---|---|
| `GET /api/v1/audit/executions/{execution_id}` | Customer-scoped execution audit history; authenticated, owner/assigned approver/admin | UUID path | `200 ExecutionAuditHistory`: `{summary,timeline,tool_invocations,policy_evidence_references,approvals,recovery_attempts,verification_results,final_status}`. Timeline event has IDs, sequence, type, actor category, redacted metadata, correlation/operation IDs and time. Summary has status/step/counters/times | `401`, scope-hidden/missing `404`, `422`; sequence-number ascending; no pagination | No; Verification & Audit |
| `GET /api/v1/verification/executions/{execution_id}` | Verification attempts; authenticated, owner/assigned approver/admin | UUID path | `200 {execution_id,results:[{verification_id,execution_id,operation_id,verification_type,status,evidence,reason_code,policy_references,approval_references,attempt_number,verified_at}]}` | `401`, scope-hidden/missing `404`, `422`; ordered verified_at then attempt; no pagination | No; Verification detail |

No independent verification mutation endpoint exists. Verification occurs inside the backend execution flow. Audit metadata is redacted, but the UI must still render evidence conservatively and avoid interpreting `INCONCLUSIVE` as success.

## Unavailable endpoint groups

These categories from the migration brief are not first-class HTTP route groups today:

| Capability | Actual availability |
|---|---|
| Customer list/search | Unavailable. A customer can fetch only `/resources/me`; admin/customer creation is CLI/provisioning, not API. |
| Product details or catalog administration | Only active product list; no detail/create/update/delete. |
| Inventory mutation | No direct API. Inventory reservation/release occurs through agent-authorized tools. |
| Payment integrations | No real payment provider or payment mutation API; payment records are demo enterprise data. |
| Refund/replacement operations | No direct endpoint; simulated agent tool operations require applicable policy and trusted approval. Read-only replacement history exists. |
| Execution event streaming | No SSE, WebSocket, or event cursor. Audit timeline becomes queryable from persisted events. |
| Generic interrupted execution recovery | Internal service method only; no route. Approved resumption is available at the customer execution endpoint. |
| Admin account/scope management | Unavailable. No account, role, customer-scope, policy ingestion, or system configuration administration API. |
| Search/filter/sort across resources | Unavailable except policy category, execution offset/limit, and order limit. |

## F5.0 exact monetary response schemas

ResourceOrder (list and detail), ResourceOrderItem, ResourceProduct, ResourcePayment and ResourceRefund are attached response schemas. Existing `total_amount`, `unit_price`, `subtotal`, and `amount` remain JSON numbers for compatibility; new required `total_amount_exact`, `unit_price_exact`, `subtotal_exact`, and `amount_exact` are nonnegative fixed-two-decimal strings. They carry no currency code. `description` on ResourceProduct remains nullable. Contracts are generated, not hand-edited. Payments/refunds have no direct detail-by-ID endpoint. The inventory/warehouse/product lists return `403` for customer and approver roles and `401` without valid authentication. Other existing error conventions remain.

## F5.1 explorer feasibility

| Capability | Classification | Existing authenticated GET contract |
| --- | --- | --- |
| Personal enterprise customer profile | Direct | `/api/v1/resources/me` has no parameters. A linked CUSTOMER can read their own ID, name, email, nullable phone, and timestamps. The explorer displays contact and ID fields and validates the currently generic generated response. Operators use `/api/v1/auth/me` for their sign-in identity. |
| Role-scoped recent orders | Direct | `/api/v1/resources/orders?limit=50` returns typed ResourceOrder records. The SQL limit accepts 1–100 and defaults to 50. Customer ownership or persisted approver scope applies before limiting. Admin has global read access. |
| Order and embedded line items | Direct | `/api/v1/resources/orders/{order_id}` accepts a UUID and returns ResourceOrder, including line item ID, product ID, SKU, name, quantity, unit price and subtotal. A missing or concealed order returns the same 404. |
| Search and status filter | Client presentation | Filter already loaded authorized records by order reference/ID, operator-visible customer ID, and persisted OrderStatus. There is no server search or status filter. |
| List ordering and amount presentation | Direct and client presentation | Preserve backend creation time descending and ID descending. Display authoritative `total_amount_exact`, `unit_price_exact`, and `subtotal_exact` strings without currency assumptions. |
| Full pagination | Separate contract required | The order response has no offset, total, page, cursor, or next link. Counts describe the loaded list only. |
| Customer directory and search | Unsupported | There is no customer list, customer detail by ID, search, or approver scope directory contract. Orders expose only a customer ID. |
| Product, stock, payment, and refund explorers | Deferred | These are separate stages. Embedded product IDs, names, SKUs, and line prices come from the authorized order response. |

The 33-operation API inventory remains current. The approval, payment and refund endpoints are outside the explorer request set.

## F5.2 administrator resource feasibility

| Existing authenticated GET | Schema and identifiers | Ordering and coverage |
| --- | --- | --- |
| `/api/v1/resources/products` | `ResourceProduct[]` with product ID, SKU, name, nullable description, active flag, compatibility price and `unit_price_exact` | Name order. Active catalog only. |
| `/api/v1/resources/inventory` | Product ID, SKU and name, warehouse ID and name, available and reserved integer quantities. One row per unique product and warehouse pair. | Product ID then warehouse ID. Returns persisted inventory rows, including rows for products absent from the active catalog. |
| `/api/v1/resources/warehouses` | Warehouse ID, name, location and UTC creation timestamp | Name order. |

All three reads require ADMIN. Requests have no parameters. The list contracts have no limit, offset, cursor, page, total metadata, server search, or server filters. Directly supported features are the three list reads and their persisted fields. Client presentation adds local search, selection panels, loaded counts, and inventory filters for product, warehouse, and stock status. The UI preserves backend ordering. Dedicated details, server search and pagination need additional authorized backend contracts. Mutations and unsupported business metrics are deferred.

FastAPI returns `quantity_available` as `available` and `quantity_reserved` as `reserved`. These are disjoint persisted buckets. The reservation service moves units from available to reserved and release moves eligible reservations back. Reserved stock includes replacement holds. The explorer displays both quantities directly and computes no stock totals. Available means positive available quantity. Fully reserved means zero available and positive reserved. Out of stock means both are zero. When the inputs cannot establish a status, the label is Stock status unavailable. Missing, invalid, or JSON integers outside JavaScript's safe range display as unavailable. Product prices use the canonical exact two-decimal string with unspecified currency.

Product and warehouse inspection uses the loaded records. Inventory relationship links use returned UUIDs as local filters in the destination list. A related product may be absent because the catalog endpoint lists active products only. The UI shows the loaded result and lets the operator clear its filter. Warehouse inventory shows matching persisted rows from the last loaded inventory response. It makes no assertion about live physical stock. Order line items remain independent of the global catalog and inventory requests.

## F5.3 financial resource feasibility

| Authenticated GET | Typed response fields | Backend scope |
| --- | --- | --- |
| `/api/v1/resources/payments` | `ResourcePayment[]` with ID, order ID and number, local payment reference, status, UTC creation time, `amount_exact` string and legacy numeric `amount` | Payment → Order → Customer |
| `/api/v1/resources/refunds` | `ResourceRefund[]` with ID, payment and order IDs, local refund reference, reason, status, UTC creation time, `amount_exact` string and legacy numeric `amount` | Refund → Payment → Order → Customer |
| `/api/v1/resources/orders/{order_id}` | Existing typed order with IDs, order number, line items, exact total, status and timestamps | Order → Customer. Unknown and out-of-scope orders share the same `404`. |

All reads require an active bearer session. Customers receive their own records, approvers receive the records of explicitly assigned customers, and administrators read globally. An empty approver scope yields empty lists. Products, inventory and warehouses remain ADMIN-only. Financial lists omit customer IDs. Both return authorized rows in descending creation time with no guaranteed tie order, request parameters, server search, filters, limit, offset, cursor, or pagination metadata.

The lists directly support exact per-record amounts, status, UTC timestamps, local references and relationships. The client adds loaded-record inspections, counts, search and filters. Dedicated details, server search, pagination or authoritative aggregates would require new contracts. Mutations, gateway data and settlement remain deferred.

Payment amount is the stored amount for one payment. The order total represents the order and can differ from any payment. A refund amount represents one refund record, including when several reference the same payment. Payment states are `PENDING`, `AUTHORIZED`, `CAPTURED`, `FAILED`, `REFUNDED`, and `PARTIALLY_REFUNDED`. Refund states are `PENDING`, `APPROVED`, `PROCESSED`, `FAILED`, and `REJECTED`. Reason is stored text, reference and UUID identify a local record, and `created_at` records creation. These fields describe simulated operations. The response has no approval history, payment method, provider identity or settlement timestamp.

`amount_exact` carries fixed two-decimal, currency-neutral major units backed by integer cents, up to `92233720368547758.07`. The UI uses the exact string and distinguishes zero from unavailable. Persisted payments and refunds require positive amounts. The internal refundable balance considers captured amount, processed refunds, reserved pending or approved refunds, and payment eligibility. No HTTP resource exposes that balance. The explorer performs no monetary arithmetic.

## F6 policy API feasibility

The four existing authenticated policy operations are `GET /api/v1/policy/readiness`, `GET /api/v1/policy/documents`, `GET /api/v1/policy/documents/{document_id}` and `POST /api/v1/policy/search`. All three roles may use them against the shared active corpus. Library metadata, full document sections and semantic passage retrieval are directly supported; local metadata filtering is client presentation. The document and search OpenAPI success schemas are generic dictionaries, so the F6 adapter validates the actual returned fields. The exact request bodies, response fields, retrieval semantics, errors, authorization matrix and unsupported features are catalogued in [the F6 policy audit](POLICY_INTELLIGENCE.md).

## F7.1 agent execution contract

Customer-only `POST /api/v1/executions` accepts `{ "request": string }`, trimmed to 1–4,000 characters. An optional `Idempotency-Key` is scoped to the authenticated customer and exact request; first creation is `201`, replay is `200`, and conflicting reuse is `409`. The synchronous response is an `ExecutionView` whose persisted status may be paused or terminal. Scoped `GET /api/v1/executions` and `GET /api/v1/executions/{id}` support manual reconciliation and basic detail. The existing approval, resume, cancellation, audit and verification routes are not activated as F7.1 actions. [The F7.1 audit](RESOLUTION_WORKSPACE.md) documents their role matrix, lifecycle and uncertainty boundaries.

F7.2 reads `GET /api/v1/audit/executions/{execution_id}` using the existing authenticated customer/assigned-approver/admin scope. Its `ExecutionAuditHistory.timeline` is ordered by persisted sequence number and contains event ID, type, actor category, sanitized metadata, correlation/operation IDs and occurrence time. The response also contains tool-event subsets, recovery events and verification records; the UI presents only allow-listed timeline fields. Tool arguments and outputs are removed by the backend sanitizer. No API schema or route was added.

F7.3 also reads the existing `GET /api/v1/verification/executions/{execution_id}` under its independent execution-scope check. It returns `{ execution_id, results }` with persisted verification IDs, operation IDs, type, status, reason code, attempt number, timestamp and evidence arrays. The route currently declares a generic dictionary, so the React adapter validates identity and projects supported fields. Historical policy identifiers come from the audit timeline; matching verification-retained references can include an excerpt and similarity score. The current policy-library GET is a separate authenticated corpus view, not a historical reconstruction. See [the evidence contract](RESOLUTION_EVIDENCE.md).

## F8.0 approval contracts

The 33 operation paths are unchanged. Existing operator `GET /api/v1/approvals`, `GET /api/v1/approvals/{approval_id}` and decision POSTs now emit explicit generated response types; customer `GET /api/v1/executions/{execution_id}/approval` is typed as nullable approval ID/status/expiry. The queue has no pagination or filters and excludes expired `PENDING` rows. The discriminated payload exposes an exact refund amount string or positive replacement quantity. Decisions accept only optional `reason`; an extra actor field is 422. Decision response fields retain the existing `policy_evidence_refs` and `trusted_approver_id` names, while queue/detail retain `policy_evidence_references` and `approver_id`. See [the F8.1 contract](APPROVAL_CENTER_CONTRACT.md).

## F8.1 approval client

The client validates returned approval and execution references, discriminated operation parameters, and nullable status fields. Decision POSTs carry only the optional reason. Customer resume and cancellation use bodyless POSTs. An ambiguous response requires a read of persisted state and never triggers an automatic write. The seven endpoints and their role boundaries are listed in the [workspace guide](HUMAN_APPROVAL_CENTER.md).

## F9.1 execution history

The existing GET /api/v1/executions accepts limit 1–100 and nonnegative offset and returns an authorized ExecutionPage. Search and status, date and customer filters apply only to loaded rows. No API operation was added. See [Execution History](EXECUTION_HISTORY.md).

## F9.2 verification reads

`GET /api/v1/verification/executions/{execution_id}` remains the only verification-specific operation. It returns all attempts for one authorized execution in recorded time and attempt order, with no global list, server filters or pagination. Customer, assigned approver and administrator scope follows the execution's customer. The generic response is validated and projected by the frontend. See [Independent Verification Center](INDEPENDENT_VERIFICATION_CENTER.md).

## F9.3 audit reads

`GET /api/v1/audit/executions/{execution_id}` remains the only audit-specific operation. It returns the execution summary, sequence-ordered timeline, derived event subsets, approval payloads and verification results for one authorized execution. There is no global audit list or server event filter. The Center projects only supported timeline fields; the broader transport disclosure is detailed in [Audit Center](AUDIT_CENTER.md).
