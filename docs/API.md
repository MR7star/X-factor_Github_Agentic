# API usage

F11.2 audit and verification reads use typed public evidence projections. Internal generic metadata, current-state snapshots, approval payloads and idempotency keys are deliberately omitted; refund evidence uses exact decimal strings. See [Security Assessment](SECURITY_ASSESSMENT.md).

The Phase B browser workflow checks the retained public audit and verification fields against actual persisted DEMO operations; see [End-to-end Verification](END_TO_END_VERIFICATION.md).

FastAPI serves interactive OpenAPI documentation at `/docs` when the API is running. The routes below use the `/api/v1` prefix unless shown otherwise. Protected requests require a bearer token.

## Authentication

`POST /api/v1/auth/login` accepts `{ "email": "river@example.test", "password": "..." }` and returns an access token plus expiry. Login failures use a generic message; throttling returns `429` and `Retry-After`. `GET /api/v1/auth/me` returns the authenticated account. `POST /api/v1/auth/logout` invalidates all existing tokens for that account by increasing its token version.

`POST /api/v1/auth/signup` creates a new customer account and its own customer record atomically; the request contains `name`, `email`, and `password` (12–1024 characters). It returns `201 UserResponse` and the user signs in separately. Existing account or customer emails return `409`; registration cannot link or claim existing enterprise records. The server assigns `CUSTOMER`, rejects extra fields, and throttles registration attempts per client host (`429` with `Retry-After`). `CUSTOMER_SIGNUP_MODE=DEMO_ONLY` is the default; set `DISABLED` to prevent all public registration or `ENABLED` to opt in for LIVE use. Email ownership verification is not currently implemented, so provision existing customers and privileged roles through the trusted operator workflow.

Example:

```powershell
$login = Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8000/api/v1/auth/login `
  -ContentType 'application/json' `
  -Body '{"email":"river@example.test","password":"<enter-local-demo-password>"}'
$headers = @{ Authorization = "Bearer $($login.access_token)" }
Invoke-RestMethod -Uri http://127.0.0.1:8000/api/v1/resources/orders -Headers $headers
```

Do not paste real credentials or tokens into shell history or shared logs.

## Execution lifecycle

- `POST /api/v1/executions` — body `{ "request": "..." }`; customer identity comes only from the token. Supports `Idempotency-Key` (8–128 safe ASCII characters). First submission returns `201`; exact replay returns `200` and `Idempotency-Replayed: true`; different content with the same key returns `409`.
- `GET /api/v1/executions?limit=25&offset=0` — scoped execution list.
- `GET /api/v1/executions/{execution_id}` — scoped execution status.
- `GET /api/v1/executions/{execution_id}/approval` — approval state for the customer execution.
- `POST /api/v1/executions/{execution_id}/resume` — resumes an approved operation as the owning customer.
- `POST /api/v1/executions/{execution_id}/cancel` — cancels a pending execution.

Execution statuses distinguish `RUNNING`, `PAUSED_FOR_APPROVAL`, `COMPLETED`, `FAILED`, `NEEDS_CLARIFICATION`, `UNRESOLVED`, `LIMIT_REACHED`, `ESCALATED`, and `CANCELLED`. A completed mutation is independently verified before completion is returned.

## Approvals

Only scoped `APPROVER` accounts and `ADMIN` accounts may access the approval queue. `GET /api/v1/approvals` lists pending requests; `GET /api/v1/approvals/{approval_id}` returns the bound operation, exact payload, policy references, and expiry. Approve or reject with `POST /api/v1/approvals/{approval_id}/approve` or `/reject` and `{ "reason": "Reviewed against policy." }`. A decision is single-use. Approvers cannot decide executions they initiated. Approval is not execution: the owning customer must resume after an approval.

## Enterprise resource reads

`/api/v1/resources` exposes authenticated views for `/me`, `/orders`, `/orders/{order_id}`, `/payments`, `/refunds`, `/products`, `/inventory`, `/warehouses`, and `/replacements`. Customer and approver views of orders, payments, refunds, and replacements apply their persisted data scopes; an out-of-scope order identifier returns `404`. `/me` is customer-only. Products, inventory, and warehouse lists are administrator-only: active product catalog visibility was not established as public, and stock/location data has no customer ownership relation. Admin reads are database-wide; no write capability is implied.

Monetary resource fields retain their existing JSON-number names for compatibility and now include exact fixed-two-decimal string companions (`total_amount_exact`, `unit_price_exact`, `subtotal_exact`, `amount_exact`). New JavaScript consumers should use the string companions for exact values and must not use legacy number fields in financial arithmetic. Currency is unspecified and is not inferred.

## Policy, audit, readiness, dashboard

- `GET /health` — process liveness. Returns configured application name/version without opening the database or contacting providers.
- `GET /health/ready` — read-only database availability check; `503` means the database is unconfigured or unavailable. SQLite readiness does not create a missing file, directory, schema, or record.
- `GET /api/v1/policy/readiness`, `GET /api/v1/policy/documents`, `GET /api/v1/policy/documents/{id}`, and `POST /api/v1/policy/search` — policy state and retrieval.
- `GET /api/v1/audit/executions/{execution_id}` — scoped chronological audit history.
- `GET /api/v1/verification/executions/{execution_id}` — scoped independent verification records.
- `GET /api/v1/dashboard/summary` — scoped counts from persisted application data.
- `GET /api/v1/dashboard/analytics?range_days=7|30|90` — bounded role-scoped execution activity and verification-attempt aggregates.
- `GET /api/v1/runtime` — authenticated typed mode, provider configuration/connectivity states, model identities, embedding dimension, and validated policy-index availability. `LIVE` means live provider selection; the status route does not probe connectivity, quota, or execution success. `DEMO` is deterministic and does not call external AI.

Runtime and policy-index readiness use the same FAISS integrity and SQLite fingerprint validator. The application caches this status snapshot for at most two seconds per provider/index configuration; policy searches still validate the index before use. Status requests do not generate embeddings, rebuild indexes, or make external AI calls. `GET /api/v1/policy/readiness` keeps its existing `status` and `retrieval_mode` fields and adds detailed `index_status`, provider configuration, and connectivity fields. The legacy runtime `live_ai` field remains for compatibility and mirrors only whether `execution_mode` is `LIVE`; use `agent_execution_status` and `reasoning_connectivity` for operational interpretation.

`GET /api/v1/dashboard/summary` returns counts of persisted executions, paused-for-approval executions, orders, payments, and refunds. `GET /api/v1/dashboard/analytics` accepts only `range_days=7`, `30`, or `90` (default 30), returns the current partial UTC day plus preceding UTC calendar days in a half-open `[start_at, end_at)` window, and excludes future records. Activity buckets count execution records by `created_at`; status counts report each record's current persisted status. Recent activity is capped at 10 and excludes prompts and checkpoint state. Verification aggregates count attempt records by `verified_at`, not unique executions.

Customers see only their linked customer's records, approvers see only explicitly assigned customer scopes, and administrators see global counts. An approver with no assigned customers receives zero-valued buckets. The `PAUSED_FOR_APPROVAL` distribution remains an execution count; approval-record counts are deferred because records can have independent lifecycle states. Duration and success-rate metrics are deferred because reliable terminal timestamps and denominator semantics are not persisted. Empty successful queries return zero-filled UTC date buckets; request failures remain errors and are never converted to zero.

Compatibility note: no route or existing runtime/dashboard field was removed. When live credentials are missing, `reasoning_provider` and `embedding_provider` now retain the configured provider identity and model instead of the ambiguous `unconfigured` placeholder; the new `*_configuration` fields report `missing`. Policy readiness `status` now means the index passed retrieval validation, rather than merely that a provider and an active document exist. Streamlit continues to read the same runtime fields and now labels `LIVE MODE` with connectivity/configuration details rather than claiming `LIVE AI`. The old `live_ai` boolean remains deprecated and reflects mode selection only.

## Input and error handling

Request bodies are capped by `MAX_REQUEST_BODY_BYTES` (1 MiB by default; allowed setting 1 KiB–10 MiB). Pydantic request schemas reject malformed, extra, or oversized fields. Error messages omit SQL, provider exceptions, secrets, passwords, and token values. A `503` is used for unavailable backend capabilities; safe business-state conflicts return `409`.

Full endpoint permissions, returned fields, pagination, typed monetary schemas, and compatibility details are recorded in [the F5.0 audit](RESOURCE_AUTHORIZATION_AND_MONEY.md). Existing numeric keys are JSON numbers; required `_exact` strings are canonical for exact consumers.

## F8.0 approval contract

Approval queue and detail now have explicit typed OpenAPI responses, as do approve/reject decisions and the customer execution-approval status read. The 33 operation paths are unchanged. The queue returns only unexpired persisted `PENDING` rows within the operator's assigned-customer or administrator scope; it remains unpaginated. Decision JSON accepts only optional `reason` (trimmed, at most 1,000 characters); extra actor or role fields receive 422. The exact refund amount in a canonical approval payload is a two-decimal string. An approval decision does not resume execution; the owning customer must call the existing resume endpoint. Known pending, expired, stale and lease conflicts on resume return 409. A first decision at or after expiry persists `EXPIRED` and returns 200 with that status, so clients must inspect the response status. See [the approval lifecycle audit](APPROVAL_AUTHORIZATION_AND_LIFECYCLE.md).
