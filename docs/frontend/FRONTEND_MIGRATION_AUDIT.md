# Frontend Migration Audit (F0)

## Executive summary

X-Factor is a Python 3.12 modular monolith. FastAPI owns authentication, role and customer-scope authorization, the agent execution boundary, enterprise services, policy retrieval, approvals, recovery, independent verification, and audit history. `frontend/` is a Streamlit application that calls FastAPI over HTTP; it is not a React codebase. The React application should live in a new `web/` directory so Python package imports and the current Streamlit container remain intact during parity work.

An isolated OpenAPI generation using `DATABASE_URL=sqlite:///:memory:`, `EXECUTION_MODE=DEMO`, and an ephemeral signing key found **32 implemented HTTP operations**. No provider call or database connection was made for the schema inspection. The endpoint-by-endpoint contract is in [API_CONTRACTS.md](API_CONTRACTS.md).

At inspection, the checked-out branch was `main` at `318a570`, 12 commits ahead of `origin/main`; the starting worktree was clean.

This is a repository audit and proposal only. No backend, Streamlit, database, index, Docker, CI, dependency, or environment file was changed. The supplied context says the prior backend suite had 204 passing tests and 88% coverage; that suite was not rerun for F0. The isolated OpenAPI inspection succeeded.

## Repository facts verified

- FastAPI is created in `backend/app/main.py`; its factory wires health, auth, execution, approval, enterprise resource, policy, audit, dashboard, and runtime routers.
- The existing UI entry point is root `app.py`; page modules are in `frontend/pages/`, with an HTTP helper in `frontend/api.py` and shared session/error helpers in `frontend/ui.py`.
- Authentication is bearer-token based. The login response contains an access token and expiry; there is no refresh endpoint or cookie authentication.
- Customer, approver, and admin authorization is enforced server-side through `current_user`, `require_roles`, and customer-scope checks. Some authenticated resource reads are not customer-scoped; see the security findings below.
- Execution requests await `AgentService.run`. Durable checkpoints and audit events are persisted, but the API has no SSE, WebSocket, event stream, or background-submission endpoint.
- The graph runs validate request/customer context → decide → validate proposed tools → execute tools → classify/recover failures → evaluate outcome → finalize. Tool execution requires trusted application customer context; mutation authority is bound to policy evidence and an exact approval grant. Independent verification runs before a mutation objective can be reported complete.
- A pending human decision is represented in the agent as `REQUIRES_APPROVAL`, while persistence changes the execution row to `PAUSED_FOR_APPROVAL`. Approving leaves that persisted execution paused until the customer calls `/resume`; rejecting or expired decisions escalate the execution. This persisted `PAUSED_FOR_APPROVAL` value is in the database constraint but is not a member of the public `ExecutionStatus` enum.
- Stored execution statuses are `RUNNING`, `PAUSED_FOR_APPROVAL`, `COMPLETED`, `FAILED`, `NEEDS_CLARIFICATION`, `REQUIRES_APPROVAL`, `UNRESOLVED`, `LIMIT_REACHED`, `ESCALATED`, and `CANCELLED`. Public API views return status as a string. A frontend must tolerate the storage/API status drift and unknown future values.
- Approvals have list/detail/approve/reject endpoints; execution resumption and cancellation are separate customer endpoints. `AgentService.recover_interrupted` exists internally, but no route exposes it.
- The audit history exposes observable events, approval records, recovery attempts, and independent verification results. The execution response does not expose provider continuation data, tool observations, private reasoning, or verification details.
- `Dockerfile.frontend` is currently a Python/Streamlit image. `Dockerfile.backend` runs Uvicorn and checks `/health/ready`. `compose.yaml` serves Streamlit at loopback port 8501 and uses a private Docker network. CI defines backend tests, isolated Alembic checks, and Docker image builds.
- No CORS middleware or CORS allow-list is present. Streamlit's server-side API client uses `API_BASE_URL`; a browser React client cannot resolve the Compose-only host name `backend`.
- `requirements-frontend.txt` contains Streamlit. The project and lock files are Python-only; no Node manifest or frontend dependency lock exists.
- Relevant implementation boundaries are `backend/app/services/` (customer/order/inventory/payment/replacement transactions), `backend/app/agent/` (graph, tool execution, durable persistence, approval/recovery), `backend/app/policy/` (document ingestion, embeddings, FAISS index/search and deterministic eligibility), `backend/app/verification/` (read-only/refund/replacement reconciliation), and `backend/app/audit/` (ordered append-only audit events and scoped reads).
- SQLAlchemy enterprise records are Customer, Product, Order, OrderItem, Warehouse, Inventory, Payment, Refund, and Replacement. PolicyDocument owns PolicyChunk rows; AppUser has one optional linked customer and an explicit customer-scope association for approvers. AgentExecution owns ApprovalRequestRecord, ExecutionAuditEvent, and VerificationRecord history. Money is stored as integer minor units and exposed to Python as `Decimal`; timestamps are normalized to UTC.

The code and OpenAPI schema do not verify the supplied claims about a successful live Gemini run, five policies/20 indexed chunks in a persistent database, provisioned accounts, browser login history, remote CI, or live mutation exercises. Those require runtime/operational evidence. F0 intentionally did not inspect or modify persistent application data and did not contact a provider.

## Authentication and authorization

Login normalizes email, verifies an Argon2 password hash, checks `is_active`, then returns a signed HS256 JWT with `sub`, `iat`, `exp`, token version, issuer, and audience. The default expiry is 30 minutes (configurable 1–1,440). Production requires a unique signing key of at least 32 characters. Every protected request checks signature/claims, active account, and current `token_version`. Logout increments that version and revokes all of the user's existing access tokens; there is no refresh endpoint or server session. Login throttling allows five failures per IP + hashed normalized email over 15 minutes in a bounded process-local map and responds `429` with `Retry-After`.

| Role | Verified backend permissions |
|---|---|
| `CUSTOMER` | Submit resolutions; list/detail only own executions and resources; fetch own profile and approval status; resume/cancel own eligible execution. Cannot read or decide approval queue. |
| `APPROVER` | Scoped reads for assigned customer IDs; list/detail and decide pending approvals in scope; cannot approve own initiated execution. Cannot submit, resume, or cancel via customer-only execution endpoints. |
| `ADMIN` | Global dashboard/execution/resource read and approval list/detail/decision, plus audit/verification access by `can_access_customer`. No endpoints for user/role/scope management, resource edits, provider settings, or policy ingestion. |

The frontend must treat these server permissions as authoritative. Proposed browser behavior and memory-only token constraints are detailed in [FRONTEND_ARCHITECTURE.md](FRONTEND_ARCHITECTURE.md).

## Component inventory and responsibilities

| Repository area | Current responsibility | React migration treatment |
|---|---|---|
| `backend/app/main.py`, `backend/app/api/routes/` | FastAPI app factory, middleware, exception handling, router registration | Preserve; consume route contracts, do not reproduce business logic |
| `backend/app/api/schemas/`, `backend/app/schemas/` | Login/execution request/response and enterprise tool validation | Preserve; improve public response models only as separate backend work |
| `backend/app/auth/` | Bearer JWT validation, role/customer scopes, login limiting, password security | Preserve; cookie/refresh support is a separate security design |
| `backend/app/services/` | Transactional enterprise reads and simulated operations (inventory, payments, replacements, customer/order) | Preserve; server continues to own authorization, exact money, idempotency, and transactions |
| `backend/app/agent/` | Model adapters, LangGraph nodes/state, tool catalog/executor, approvals, retries, checkpoints, execution service | Preserve; expose only API-supported observable status/events |
| `backend/app/policy/` | Markdown ingestion/chunking, provider embeddings, provider-specific FAISS indexes, search and policy evaluation | Preserve; render citations and excerpts as untrusted text |
| `backend/app/verification/`, `backend/app/audit/` | Independent operation reconciliation and redacted ordered timeline | Preserve; use as evidence/verification displays |
| `backend/app/models/`, `backend/app/db/`, `alembic/` | SQLAlchemy persistence, constraints, transaction/session handling and migrations | Preserve; frontend never connects directly to SQLite |
| `backend/tests/` | Backend agent, tools, DB, providers, smoke validators, health, policy, recovery, app/security tests | Retain unchanged as backend regression suite |
| `frontend/`, `app.py` | Python Streamlit UI and `urllib` API client | Keep until parity gate; new React app in `web/` |
| `backend/*_demo.py`, `main.py`, `backend/seed_demo.py`, `backend/provision_account.py` | CLI demonstrations, local seed/account provisioning | Preserve hackathon/demo CLI and administrative workflows; no web admin substitute exists |
| `docs/`, `.env.example`, `pyproject.toml`, `requirements*.txt` | Operations/security/API/testing docs and Python configuration/dependencies | Keep current Python configuration; add frontend docs and later separate Node manifest |
| `Dockerfile.backend`, `Dockerfile.frontend`, `compose.yaml`, `.github/workflows/ci.yml` | Python backend, Streamlit UI, SQLite/index volumes, test/migration/docker-build job | Preserve in F0; later add separate React build/static proxy and CI job |

## Existing frontend inventory

| Existing file | Responsibility | Reuse assessment |
|---|---|---|
| `app.py` | Login form, `/auth/me` session revalidation, Streamlit multipage registration, conditional approval navigation | Behavior reference only; replace with React routing and shell after parity |
| `frontend/api.py` | `urllib` JSON client, bearer header, 15-second timeout, HTTP/network error normalization | Contract reference; replace with typed `fetch` client and centralized errors |
| `frontend/ui.py` | Streamlit token lookup, page heading, logout and error rendering | Streamlit-specific; replace |
| `frontend/pages/overview.py` | Runtime information and five dashboard counters | Rebuild against runtime and summary endpoints |
| `frontend/pages/workspace.py` | Request form, generated idempotency key, submit, execution lookup, approved resume | Rebuild; preserve key semantics and avoid claiming progress before API results |
| `frontend/pages/approvals.py` | Pending queue, approval payload/evidence, reason, approve/reject | Rebuild with explicit confirmation and server-returned decision state |
| `frontend/pages/enterprise.py` | JSON expanders for account, orders, payments, refunds, replacements, products, inventory, warehouses | Rebuild as scoped tables/detail panels; current endpoint coverage is uneven |
| `frontend/pages/policy.py` | Readiness, category search, active document list | Rebuild with explicit unavailable/no-match states and evidence citations |
| `frontend/pages/history.py` | First 50 executions, execution details, optional audit timeline | Rebuild with API pagination; no search/status filters currently exist |
| `frontend/pages/audit.py` | Audit timeline and verification result lookup | Rebuild using JSON contracts and safe evidence presentation |

The Python `frontend` package must remain in place through the migration. The existing design has no reusable React components, typed frontend models, browser test harness, or frontend state-management layer.

## Reusable backend capabilities

Preserve the FastAPI application factory and its route/service boundaries. React can consume the existing contracts for login/logout/current user, dashboard summary, resource reads, policy search, execution submit/list/detail/resume/cancel, approvals, audit, verification, runtime, and health. Use the detailed inventory in [API_CONTRACTS.md](API_CONTRACTS.md); do not create frontend assumptions about unavailable operations.

The backend already provides meaningful safeguards that the UI must reflect rather than duplicate: server-side ownership and role checks, scoped approver access, idempotent execution submission, exact approval payload binding, operation replay protection, approval expiry, independent verification, and redacted audit metadata. Frontend route guards are navigation controls only.

## Findings requiring attention before or during implementation

### Security and API-contract findings

1. **P1 — global inventory/resource reads cross customer scope.** `GET /api/v1/resources/inventory`, `/products`, and `/warehouses` require authentication but do not apply customer or approver scopes. This was the F0 authorization behavior. F5.0 resolves it with backend ADMIN-only guards for all three routes; the user explicitly selected administrator-only catalog visibility. Authorized order product fields remain available. See [the F5.0 audit](../RESOURCE_AUTHORIZATION_AND_MONEY.md). Do not conceal this by filtering only in React.
2. **P1 — customer access tokens are JavaScript-readable bearer credentials.** Current behavior is the Streamlit server storing the token in `st.session_state`; a browser SPA would store it in JS memory to preserve current bearer semantics. Any XSS in the SPA can act as the user until expiry/revocation. Do not use `localStorage` or `sessionStorage`. HttpOnly cookie auth would be a backend contract change requiring CSRF controls, cookie lifecycle, explicit CORS/credential configuration, and integration tests.
3. **P2 — login throttling is process-local.** Five failures per hashed email/client host within a 15-minute window are stored in memory. It resets on restart and is not shared by replicas; rate limits at an edge/reverse proxy or shared store are future hardening options. No Redis is proposed for this stage.
4. **Resolved in F4.0 — runtime and policy readiness now share the same FAISS validation.** The confirmed pre-F4.0 mismatch was that `/api/v1/policy/readiness` only checked provider/document presence while `/api/v1/runtime` validated the index. Both typed responses now report the same bounded-cache result from `PolicyVectorIndex._load`, including missing, corrupt, stale, incompatible, and empty states. Each actual search still validates directly before use.
5. **P2 — most resource endpoints return ad hoc dictionaries, not named Pydantic response models.** Their wire shapes are documented below from route code; OpenAPI does not provide reusable response schemas for them. A future backend contract pass could add response models and stable generated TypeScript types.
6. **P2 — money is stored exactly but resource JSON is numeric.** SQLAlchemy stores integer minor units and exposes `Decimal`; several resource handlers return those values in untyped dictionaries, which FastAPI serializes as JSON numbers. JavaScript cannot represent every integer/decimal exactly. For sensitive totals, display may be formatted from received values, but a stable money wire contract should use decimal strings or explicit integer minor units before calculations/client-side totals are added.
7. **P2 — approval response shapes differ between reads and decisions.** Queue/detail use `policy_evidence_references` and `approver_id`; approve/reject return `ApprovalView` with `policy_evidence_refs` and `trusted_approver_id` plus consumption fields. The frontend should refetch queue/detail after a decision rather than normalize based on one response contract; a response schema cleanup would help generated clients.
8. **P2 — expired approval rows may remain in the pending list until an expiry path runs.** The HTTP queue selects `status == PENDING` without filtering `expires_at`; expiry/escalation exists in approval service methods, but no scheduler or expiry endpoint is registered. Display expiry timestamps and handle decision/resume conflicts; consider a backend expiry contract before presenting expired rows as actionable.
9. **P2 — resume and approval decisions are synchronous, non-idempotent HTTP operations.** Disable repeat submission while pending, treat network timeouts as unknown outcomes, then refetch authoritative state. Do not blindly retry mutation-style POSTs.

### Compatibility and operations

- The current API is same-origin only by deployment choice; CORS is not configured. Use a Vite dev proxy and a production reverse proxy to keep `/api` same-origin.
- SQLite is a single-node local persistence choice. Docker persists DB and index data in named volumes; container replicas cannot safely share this SQLite write path as a scalable job store.
- Current Compose defaults to deterministic `DEMO` mode and exposes only the Streamlit port on loopback. Its frontend container reaches the backend by service DNS because requests originate on the server. A React browser requires same-origin reverse proxy routing or explicit CORS and a reachable backend origin.
- Docker and remote CI state are not certified by this audit. The workflow config includes Docker build steps, but this task did not run Docker or query remote CI.

## Migration recommendation

Build React alongside Streamlit in `web/`, initially as a same-origin browser client using the existing bearer contract, memory-only access-token state, and re-login after refresh. Migrate read-only surfaces first, then execution, approvals, and audit/verification. Use only server-confirmed execution statuses and records. Keep Streamlit available until the checklist in [FEATURE_PARITY_MATRIX.md](FEATURE_PARITY_MATRIX.md) and retirement gates in [IMPLEMENTATION_ROADMAP.md](IMPLEMENTATION_ROADMAP.md) pass.

## Execution lifecycle and observable detail

```mermaid
stateDiagram-v2
  [*] --> RUNNING: customer POST /executions
  RUNNING --> RUNNING: reasoning, validated tools, bounded retries/checkpoints
  RUNNING --> PAUSED_FOR_APPROVAL: exact operation requires trusted approval
  PAUSED_FOR_APPROVAL --> PAUSED_FOR_APPROVAL: approval granted; wait for customer resume
  PAUSED_FOR_APPROVAL --> RUNNING: customer POST /resume
  PAUSED_FOR_APPROVAL --> ESCALATED: rejected or decision expires
  RUNNING --> COMPLETED: outcome independently verified
  RUNNING --> NEEDS_CLARIFICATION: invalid/ambiguous request
  RUNNING --> UNRESOLVED: evidence insufficient or operation record absent
  RUNNING --> ESCALATED: provider/recovery/verification requires review
  RUNNING --> FAILED: permanent failure or verification exception
  RUNNING --> LIMIT_REACHED: configured runtime/iteration/tool/recovery limit
  RUNNING --> CANCELLED: eligible customer cancellation
```

The graph uses `validate_request`, `decide`, `validate_calls`, `execute_tools`, `classify_failure`, `evaluate_outcome`, and `finalize`. The service creates a durable execution/checkpoint and audit start record, then awaits graph execution. Tool operations produce persisted observations/audit events; mutation steps are transactional/idempotent. A request needing approval persists a canonical payload hash, operation, policy references, expiry, and checkpoint before returning. An approver decision does not itself run the operation; the customer must resume. The exact approval grant is reconstructed from the trusted persisted decision and consumed once. Independent verification checks committed records and ownership/amount/quantity before a successful response is rendered. If verification fails/inconclusive, the agent does not claim verified success.

The API exposes only execution status, current step, counters, request, approval ID and final response through `ExecutionView`. Detailed tool/audit/recovery/verification records become available via audit/verification reads after an execution ID is known. It does not expose private chain-of-thought, prompts, raw model messages, continuation metadata, or full checkpoint. Cancellation exists as a customer endpoint. Generic interrupted recovery is implemented only in `AgentService.recover_interrupted`, with no HTTP route. There is no background worker or expiry scheduler route identified in this repository.

### Real-time feasibility

| Mechanism | Current state | F0 recommendation |
|---|---|---|
| Synchronous response | Implemented: the async submit/resume route awaits the graph; the connection remains open until completion or approval pause | Use initially. Show an honest request-pending/loading state; only show status after response. Handle client/network timeout as uncertain, not as proof of failure |
| Execution history/detail polling | Implemented after a caller knows the execution ID; GET list is paginated, detail is scoped | Optional modest polling only while a known record is nonterminal. It cannot bootstrap an ID before synchronous submit returns. No status query filter |
| Persisted checkpoints/audit | Internal durable checkpoint and event data; API history is readable by execution ID | Useful to render observed steps after return or on revisit; checkpoint remains internal |
| Server-Sent Events | Not implemented | Defer until background execution/event cursor has been designed; SSE is simpler than sockets for one-way progress but requires authorization, reconnect/sequence handling, and a producer that outlives the POST |
| WebSockets | Not implemented | Not justified initially; adds bidirectional connection lifecycle, reconnect, auth refresh, and scaling complexity for one-way status |
| Background execution | Not implemented | Needed before a UI can receive an ID immediately and track long work independently. Requires queued/durable job ownership, worker leases, cancellation/idempotency, status/event API, and load/timeout policy; SQLite is a constraint |

Do not animate invented progress or claim a tool/action happened until an API/audit event confirms it. Move to background jobs plus polling or SSE only as a separately approved backend stage backed by a real product need.

The F0 deliverables and later implementation plan are linked here:

- [API contracts](API_CONTRACTS.md)
- [UI/UX architecture](UI_UX_ARCHITECTURE.md)
- [Frontend architecture](FRONTEND_ARCHITECTURE.md)
- [Feature parity matrix](FEATURE_PARITY_MATRIX.md)
- [Implementation roadmap](IMPLEMENTATION_ROADMAP.md)
- [Testing strategy](TESTING_STRATEGY.md)

## Verification performed

- Inspected tracked repository structure, routes, schemas, auth dependencies, services, execution graph/persistence, Streamlit modules, deployment files, CI workflow, dependency manifests, tests, environment example, and current Git state.
- Built the application OpenAPI schema with an in-memory SQLite URL, demo mode, and ephemeral signing key. The schema contains 32 method/path operations. No database connect, migration, live provider request, or enterprise mutation was made.
- Existing full backend result (204 passed, 88% coverage) is reported by the prior audit/current project documentation; it was not rerun for F0.
- Required final doc-only link and diff checks are recorded in the completion message for this commit.

## F4.0 runtime/readiness verification — 2026-12-13

The prior policy-readiness inconsistency is corrected: runtime and policy readiness now share actual FAISS index validation, while overall readiness remains database-only. Typed runtime/policy/dashboard response schemas regenerate to the committed TypeScript contracts without drift. The full backend run passed **214 tests with 88% coverage**; frontend verification passed **84 unit/component tests**, **21 Playwright tests**, coverage, lint, typecheck, production build, format, dependency-tree, and contract-drift checks. Isolated Alembic upgrade/current/check passed at `d33f5df817a2` with no drift. The one remaining security-audit finding is the pre-existing moderate development-only OpenAPI generator advisory; the runtime audit is clear. No live AI or persistent data was used.
