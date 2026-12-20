# Proposed React Frontend Architecture

F12 makes React the primary frontend. The old Streamlit container described in historical migration decisions below has been replaced by a Node build and Nginx static runtime; `app.py` and `frontend/` remain deprecated legacy test fixtures. See [Deployment](../DEPLOYMENT.md) for current commands and verification status.

F11.2 regenerated typed audit and verification contracts. The evidence adapters render only supported public fields, including exact refund amount strings. See [Security Assessment](../SECURITY_ASSESSMENT.md).

## Decision: a separate `web/` application

Create React in `web/`, not `frontend/`. The existing `frontend/` is an imported Python package copied by `Dockerfile.frontend`; replacing or renaming it during the migration could break `app.py`, Docker build context, tests, and the current user experience. A separate root cleanly allows parallel operation and independent Node tooling. Stage F0 creates no React files or Node manifests.

## Approved stack mapping

Use React + strict TypeScript + Vite + Tailwind CSS + shadcn/ui + TanStack Query + React Router + Recharts + Lucide React + Motion. Use Vitest, React Testing Library, and Playwright. Keep FastAPI as the only application backend; no Next.js, Firebase, Supabase, Node API server, PostgreSQL, Redis, or extra service is proposed. Pin versions and maintain a lock file when F1 is approved.

## Proposed feature-oriented structure

```text
web/
├── public/
├── src/
│   ├── app/                 # Providers, app router, error boundary
│   ├── api/                 # Fetch client, response/error parsing, API modules
│   ├── assets/
│   ├── components/
│   │   ├── ui/              # shadcn primitives and design tokens
│   │   ├── layout/          # Shell, sidebar, top bar, responsive nav
│   │   └── shared/          # Status, money, evidence, empty/loading/error states
│   ├── features/
│   │   ├── auth/             # Login, memory auth context, protected routes
│   │   ├── overview/
│   │   ├── executions/       # Submission, detail, history, approval checkpoint
│   │   ├── approvals/
│   │   ├── enterprise/       # Customers/orders/catalog/inventory/payments/refunds
│   │   ├── policies/
│   │   ├── verification/
│   │   └── settings/
│   ├── hooks/                # Cross-feature hooks only
│   ├── lib/                  # Formatting, safe status labels, utility functions
│   ├── routes/               # Role-aware route definitions
│   ├── styles/               # Global CSS variables and themes
│   ├── types/                # Shared API/UI types
│   └── test/                 # Setup and deterministic fixtures
├── e2e/
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
└── lockfile
```

Feature modules own page composition, query hooks, local schemas, and feature tests. `api/` owns transport and endpoint serialization, not business authorization. `components/ui/` owns primitives; shared components own consistent status/evidence/error rendering. Route-level guards shape navigation after `/auth/me`; server authorization remains authoritative.

## Authenticated application shell

`app/routes.tsx` nests authenticated pages below `RequireAuth` and `AppShell`. The authentication provider and TanStack Query client sit above the router and keep their lifetimes across page transitions. Public login stays outside the shell. Overview and Account details render via the shell outlet and use shared `PageContainer` and `PageHeader` components.

`components/layout/navigation.ts` is the centralized registry for stable IDs, labels, paths, icons, groups, allowed roles, availability, descriptions, and breadcrumbs. The only active destinations today are Overview and Account. Planned entries appear as noninteractive role-specific cards. Planned and unsupported direct routes use `RequireRole` and a generic unavailable page without issuing business API requests; a role not in the route allowlist sees Access denied. The permission matrix comes from [the contract audit](API_CONTRACTS.md). Backend ownership and assigned-customer checks remain authoritative and must be reverified for each feature.

Breadcrumbs read matched route handles with explicit labels and optional destinations. The root label changes to My Overview, Approval Overview, or Operations Overview from the verified `/auth/me` role. Resource route labels are selected from the role-specific registry metadata and never render raw route parameters. The account menu uses the verified email and role from `/auth/me`, links to Account details, and calls the existing logout flow.

### F3.2 permission matrix

| Role     | Available destinations          | Planned previews                                                                                                                                         | Unavailable/unsupported                                                                                            |
| -------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| CUSTOMER | My Overview, My Account         | New Resolution, My Requests, My Orders, My Payments, My Refunds, Policy Intelligence, Verification                                                       | Enterprise customer lists, products/inventory, approvals, executions, audit, settings/help, runtime                |
| APPROVER | Approval Overview, My Account   | Approval Queue, Scoped Orders, Scoped Executions, Policy Intelligence, Verification, Audit                                                               | Assigned-customer list, customer submission, enterprise administration, products/inventory, settings/help, runtime |
| ADMIN    | Operations Overview, My Account | Execution Monitoring, Approval Management, Orders, Products, Inventory, Payments, Refunds, Policy Intelligence, Verification, Audit, Runtime Information | Customer listing/search, unsupported settings/help                                                                 |

“Available” means a screen exists in this stage. The business capabilities in the planned column remain unavailable. `/approvals` is reserved for approvers and administrators, `/enterprise/customers` for approvers and administrators, and other unavailable routes use the role sets recorded in the registry. No UI allowlist is backend authorization. The customer-facing resource routes are scoped by backend identity; approval and execution routes are scoped by assigned-customer policy. Products, inventory and warehouses are ADMIN-only at the API under F5.0; authorized order product details remain available to customers and scoped approvers.

### Lazy routes and shared shell

The authenticated shell and page modules are loaded with `React.lazy` and rendered inside `Suspense` without remounting the auth provider or query client. A shared loading state covers pending module imports. The application-level error boundary handles rejected imports and render errors with a generic message and safe return link; it does not display exception details. `PageContainer` provides responsive width and gutters; `PageHeader` supports optional responsive actions; `PageSection` provides a titled, described section with optional actions. Existing Sheet and loading/empty/error states cover the current shared shell. Enterprise tables, detail drawers, split panels, and three-panel resolution layouts remain deferred until a real feature needs them.

## API integration and state

### Transport

- Configure only public `VITE_API_BASE_URL` (or prefer relative `/api`); never put Gemini/OpenAI keys, signing keys, DB paths, or server-only provider config in Vite variables.
- Use `fetch` with JSON headers, bearer auth, `AbortSignal`, and centralized parsing for success, empty 204, FastAPI `detail`, custom `{error:{...}}`, and network failures.
- Normalize errors into safe categories: authentication expired, permission denied, not found, validation, conflict/unknown mutation result, service unavailable, and offline/network failure. Preserve safe server message/code; never show exception text or credentials.
- Pass cancellation signals when components unmount or search input changes. Do not abort an action after it may have been committed without acknowledging the uncertain result.
- Validate boundary data with generated or hand-maintained TypeScript types and runtime checks for critical enums/shape drift. Unknown status values must remain renderable.

### Authentication state

Current contract is a stateless access JWT in an `Authorization` header; login returns an absolute `expires_at`, `/auth/me` confirms the current account, and logout increments a server-side token version for that whole account. F2 implements a memory-only auth context. A browser refresh requires login again because no refresh/session endpoint exists. Tokens are not persisted in local/session storage, IndexedDB, URLs, cookies, browser history, or logs. An HttpOnly cookie is a separate backend/security proposal, not an assumed frontend behavior.

On a `401` from a request using the active token, clear in-memory auth, cancel/clear user-scoped queries, and route once to login. Failed public login does not trigger session expiry. A `403` shows an access-denied state and keeps the account authenticated. Return destinations accept only same-origin internal paths; external destinations are discarded. Role checks use the account returned by `/auth/me` and remain presentation controls; FastAPI owns authorization.

The provider state is a discriminated union of unauthenticated, authenticating, authenticated, session-expired, and authentication-error. Login validates the bearer token and server `expires_at`, then fetches `/auth/me` before exposing the authenticated state. It never derives identity or role from decoded JWT claims. Expiry timers use the backend timestamp and are rechecked on focus/visibility changes to account for suspended tabs. Every session replacement increments the API client's in-memory generation; stale responses are rejected. Logout removes the local token and cached data before attempting the account-wide server revocation. A failed revocation is reported as unconfirmed while local sign-out remains complete.

### TanStack Query and local state

Use TanStack Query for server state. Keep form drafts, dialog state, current selection, theme, and sidebar state local. F2 exports `queryKeys.authenticated(sessionId, ...parts)` so future authenticated data uses a unique key for every accepted login, including a new login by the same account. The query cache is not persisted. All queries are cancelled and the cache is cleared on login replacement, expiry, `401`, and logout. The query function must use the central API client so session-generation checks discard late responses. A short-lived error retry is limited to network, timeout, and unavailable-service failures; mutations do not retry. Current auth calls use direct `fetch` so login/logout are never retried by TanStack Query. Stable future key convention:

```text
["auth", "me"]
["dashboard", "summary"]
["runtime"]
["resources", "orders", {limit, offset}]
["resources", "order", orderId]
["resources", resourceName]
["executions", {limit, offset}]
["execution", executionId]
["execution", executionId, "approval"]
["approvals", "pending"]
["approval", approvalId]
["policy", "documents"]
["policy", "document", documentId]
["policy", "search", {query, category, resultCount}]
["audit", executionId]
["verification", executionId]
```

Use short stale times for pending approvals/runtime, longer stale times for policy document metadata, and explicit invalidation after submit/resume/cancel/approve/reject. The current API is not push-enabled; do not poll aggressively. Fetch current execution on view, after an action, and optionally at a modest interval only while an execution is known to be nonterminal. The server's synchronous submit means the browser normally does not receive its execution ID until run completion or approval suspension.

F2 generates the committed TypeScript schema and operation contracts with `@hey-api/openapi-ts` from the actual FastAPI `app.openapi()` document. `npm run api:types` runs the backend in an isolated configuration (`DEMO`, in-memory SQLite URL, and temporary policy-index directory); `npm run api:types:check` compares a fresh temporary generation with committed files. The auth client binds its paths and request/response types to these generated contracts. Do not edit `src/api/generated/` manually.

OpenAPI does not describe all backend runtime errors: login/current-user/logout return `401` (and login may return `429` or signing-config `503`) without explicit response models. The runtime role is also a plain string in `UserResponse`, even though database constraints permit only `CUSTOMER`, `APPROVER`, and `ADMIN`. F2 uses a narrow runtime account adapter to validate the role allowlist and UUID-shaped identity fields. Several business routes still return generic dictionaries, so their generated success bodies remain `unknown`-shaped. F4.0 adds named schemas for runtime provider/capability state, policy readiness, and dashboard summary; the generated TypeScript contract is the source of truth. These differences are documented in [API contracts](API_CONTRACTS.md); the transport normalizes known status codes without exposing raw bodies or traces.

The runtime contract distinguishes `DEMO` from `LIVE`, credential configuration from connectivity, and policy-index availability from overall database readiness. `LIVE` means the selected provider is used when execution is requested; provider connectivity, quota, and success are not known from a status request. A two-second per-app cache avoids full FAISS validation for every runtime/policy-status request; each actual policy search still performs current validation. `/health` does not touch the database or providers, and `/health/ready` checks database availability only. The legacy `live_ai` response field remains deprecated and indicates selected `LIVE` mode only.

### Duplicate submission and mutation handling

Generate one `Idempotency-Key` per logical execution submission and reuse it for exact retries of that exact request. Do not mint a new key after network timeout until checking the first result. The backend returns `200` with `Idempotency-Replayed:true` for an identical replay and `409` if the same key is paired with another body. Approval, resume, and cancel currently lack idempotency headers; disable controls while pending and refetch authoritative records after timeout before any user-confirmed retry.

## Authentication deployment options

| Option                                   | Compatibility                                                                | Security and trade-off                                                                                                                                                              | F0 recommendation                                                                                                        |
| ---------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| In-memory bearer token                   | Directly matches login and `HTTPBearer` routes                               | JS-accessible, so XSS can use token until expiry/revoke; refresh clears session and requires sign-in                                                                                | Use for first integration, strict CSP/output escaping/dependency hygiene, short configured expiry, no persistent storage |
| Session/local storage bearer token       | Works with current API                                                       | Persistent JS-readable secret widens XSS theft window and survives tabs/reloads; localStorage is especially durable                                                                 | Reject for default design                                                                                                |
| HttpOnly Secure cookie + refresh/session | Better protection from direct JS token reads and enables refresh restoration | Requires backend set/clear cookie, token validation from cookie, CSRF protection, `SameSite` policy, origin allowlist, credential CORS if cross-origin, session lifecycle and tests | Consider only as a separately approved backend change; same-origin reverse proxy preferred                               |

JWT expiry is checked on every request; logout increments `token_version`, revoking all current user tokens. Disabled accounts are rejected on request. Login throttling is process-local, so production edge rate limiting should complement it if deployment is multi-worker.

## Same-origin, CORS, and deployment

There is no current CORS middleware. For Vite development, configure a proxy such as `/api` and `/health` to `http://127.0.0.1:8000`; browser calls stay same-origin and Vite forwards Authorization headers. For production, serve the static Vite build and reverse-proxy `/api` and `/health` to FastAPI under one HTTPS origin. Keep FastAPI private; never use Docker hostname `backend` as the browser's base URL. If separate origins become unavoidable, separately configure explicit production origins, methods/headers including `Authorization`, `Content-Type`, and `Idempotency-Key`, and decide credential behavior. Bearer-only CORS does not need cookies; cookie auth would require `allow_credentials` plus CSRF/origin checks.

Use HTTPS in production; terminate TLS at a trusted proxy, set secure headers/CSP, do not expose secrets in static assets, and ensure proxy logs redact authorization headers and request bodies. FastAPI owns database, FAISS index, and provider secrets. Static frontend receives only public API base URL and display-safe runtime data.

The F12 Docker configuration builds React in a Node stage, copies static output into a non-root Nginx runtime, proxies API traffic to the preserved FastAPI service, persists SQLite and FAISS in separate volumes, and starts the frontend after backend readiness. Actual image and runtime validation is recorded in [Deployment](../DEPLOYMENT.md); this historical proposal is no longer the active Compose architecture.

## F3.3 interaction infrastructure

`InteractionProvider` is composed beneath `AuthProvider`; it does not introduce another auth store. The accepted session ID keys the in-memory interaction state, and session-bound publishers reject asynchronous results after logout, expiry, or account replacement. Notification history is capped at 50 items and visible toasts at four. Copying the current account email is the first real event source. Browser storage and backend notification services are not used.

The command registry consumes the F3.2 navigation definitions, filters by their role allowlists and availability, and adds only local theme and desktop-sidebar actions. A small local matcher ranks label, description, and keyword matches; arbitrary URL or text execution is prohibited. `Ctrl/Cmd+K` is ignored in editable controls and during IME/repeated key events. Radix owns Escape handling and focus containment; the palette returns focus to its header trigger after closing.

The reusable confirmation dialog blocks duplicate pending submissions and reports safe inline failure copy. The clipboard control only reports success after the browser clipboard promise succeeds. Shared async buttons expose pending state without automatic mutation retries. These are primitives only; F3.3 adds no order, payment, refund, approval, or other enterprise mutations.

See the F3.3 verification record in `IMPLEMENTATION_ROADMAP.md` for measured bundle size, tests, browser checks, screenshots, and remaining audit limitations.

## F4.1 dashboard server state

The Overview reads the authenticated summary, runtime and policy-readiness contracts with TanStack Query keys scoped by the accepted `sessionId`. The reusable metric card and admin runtime detail panel live under `src/features/dashboard/`; the route owns role selection and query lifecycle. Public liveness/readiness use the same session-bound health keys in the header and page, allowing React Query to share in-flight results. Requests pass the query abort signal through the central API client. Refresh refetches these read-only dashboard keys, prevents repeat clicks while requests are active, and reports summary retrieval time. Summary failures do not suppress runtime or health panels; missing values render unavailable rather than zero. Logout, expiry, and session replacement continue to cancel and clear the query cache through `AuthProvider`.

The public health client accepts only `/health` and `/health/ready`, resolves them against the current origin, sends no bearer token, and rejects redirects. The compact shell indicator describes backend reachability and database readiness only: readiness `503` is degraded, simultaneous network failures are unreachable, and other status failures are unconfirmed. The lazy Overview route remains separate; its small service-status helper is shared with the authenticated shell.

## F4.2 analytics data flow

`home-page.tsx` lazy-loads `AnalyticsSection` below the existing metric cards. The feature owns a native keyboard-accessible 7/30/90-day selector and a read-only TanStack Query keyed by the verified session ID and selected range. Query abort signals go through the central API client. Account replacement changes the query key and the existing auth provider clears old-session query data on logout or expiry. Analytics failures and retries are independent from summary, runtime, policy, and health requests; failed queries never render zero data. A cached prior result remains explicitly labeled as stale if a background refresh fails.

`AnalyticsSection` consumes the generated `DashboardAnalyticsResponse`, not browser-side history aggregation. Its Recharts area chart, accessible daily-data table, textual status distribution, recent records, and verification-attempt counts are loaded with the feature chunk. The backend schema and generated types are checked through the existing isolated OpenAPI generation script. Chart output and a structured table communicate the same daily counts; status labels and counts remain available without color or hover. No session state library or additional dependency was introduced.

## F5.0 monetary contract preparation

Generated resource schemas expose exact money as required strings and legacy values as numbers. New financial consumers must use the exact strings. `src/lib/money.ts` validates canonical strings and preserves every digit without Number conversion or currency assumptions; missing values display Unavailable rather than zero. This stage activates no explorer screen. [The monetary audit](../RESOURCE_AUTHORIZATION_AND_MONEY.md) documents internal/durable compatibility and historical numeric evidence limits.

## F5.1 customer and order explorer

The navigation registry activates Customer Profile for CUSTOMER and a role-specific order list under `/enterprise/orders` for each signed-in role. The protected detail child at `/enterprise/orders/:orderId` inherits the Orders breadcrumb and active sidebar item. All three pages load lazily. Dashboard order cards and the command palette use the registry destinations. No record values enter command search.

The order queries reuse the generated F5.0 contracts and the same-origin API client. Query keys include the session, list limit, or order ID. AbortSignals cancel discontinued reads and the central auth provider clears old session queries. A detail query is independent from the list cache. The profile route validates its actual fields against the generic generated contract and is restricted to CUSTOMER by the route and component. The shared RecordTable renders the same field definitions as a semantic desktop table and smaller-screen record cards. F4.2 chart code remains in the dashboard chunk.

## F5.2 administrator resource explorers

The navigation registry supplies ADMIN roles, paths, breadcrumbs and command entries for Products, Inventory and Warehouses under `/enterprise/`. The route tree loads each page separately. A shared administrator boundary applies before mounting a query. Query keys use the active session and resource kind, and all queries pass AbortSignals through the existing API client. The existing auth provider removes old session caches. The generated product type is used directly. Inventory and warehouse adapters validate the generic OpenAPI list responses against existing fields.

`ResourceExplorer` composes `RecordTable`, search, loaded counts, refresh and retry states, and one shared inspection sheet per route. Stable IDs select loaded rows and filter links across different lists. Inventory filter options are built from the loaded stock response. A received authorization failure hides cached results. An ordinary refresh failure can retain the last successful data with an explicit error message. No page preloads the other resource lists.

## F5.3 role-scoped financial explorers

Payments and Refunds have separate lazy routes. Navigation registry entries supply their role-specific labels, breadcrumbs, commands and dashboard metric links. Dashboard links reuse existing persisted counts. Order Detail links to authorized financial lists filtered by order ID.

Generated API types feed the existing same-origin client. TanStack Query keys each list by session and kind, passes AbortSignals and uses 30-second freshness without automatic retry or window-focus fetching. Search and URL filters operate on already-authorized results. The auth provider removes previous-session queries and the API client rejects late responses. A `401` or `403` replaces cached financial rows with a denied result and hides filter controls until a successful read. A subsequent service error leaves those rows hidden. Ordinary refresh failures can retain still-authorized records with a visible warning. Financial results stay in memory.

The finance pages share the F5.2 explorer controls, tables, cards, sheet and clipboard feedback. They keep role selection and financial status definitions explicit. Related payment and refund links share cached list queries, and order links use the existing protected detail request. Transfer and rendering costs grow with the unpaginated authorized dataset.

## F6 policy architecture

The `/policies` route is lazy loaded and guarded for all three roles permitted by the existing policy API. `features/policy/policy-api.ts` validates the actual fields in the generic OpenAPI response shapes; `policy-queries.ts` owns session-keyed readiness, library and selected-document reads; `policy-search.tsx` owns explicit, cancellable search state; and `policy-evidence.tsx` renders grounded passages. The dashboard and workspace share the readiness query key. The auth provider clears cached reads on session replacement, and the policy page additionally discards content on authorization loss. Search text remains in component memory with no history or URL persistence. See [the F6 contract, security and RAG audit](POLICY_INTELLIGENCE.md).

## F7.1 resolution architecture

`/resolution` and its order-prefill path are lazy and CUSTOMER-only. The separate basic execution detail route permits the three backend-scoped read roles. `features/resolution/execution-api.ts` maps the generated execution paths and validates response identity; `execution-queries.ts` contains session-keyed, abortable GETs; `resolution-page.tsx` owns input, explicit review and one in-flight POST; and `execution-outcome.tsx` presents persisted status without progress fabrication. The API client permits only the documented `Idempotency-Key` custom header. Mutation state is local, never a reconnecting query. Logout and account replacement clear read caches and unmount the keyed form. [The F7.1 audit](RESOLUTION_WORKSPACE.md) records backend and frontend boundaries.

## F7.2 execution visualization architecture

The existing lazy execution detail page shares its execution GET across the overview and adds one session-keyed, abortable audit GET. `execution-trace.ts` validates the generic audit response and allow-lists display metadata; `execution-timeline.tsx` renders persisted event order with accessible native disclosures. Ordinary timeline failure leaves the authorized overview visible; 403/404 conceals both, evicts their cached data and disables further reads on that mounted page. Manual refresh reissues two GETs. The dashboard links existing scoped recent IDs without loading traces. See [the F7.2 audit](EXECUTION_VISUALIZATION.md).

F7.3 adds a third session-keyed, abortable GET for independent verification records. `execution-evidence.ts` validates the generic response and projects historical policy, operation, recovery and safe verification-check fields. `resolution-evidence.tsx` renders these as separate read-only sections. Ordinary evidence errors remain local; an access denial evicts all three execution-specific queries and conceals the page. Manual detail refresh now reissues three GETs. The policy route can initialize its existing local library filter from an identifier URL parameter, without a semantic POST. See [the F7.3 audit](RESOLUTION_EVIDENCE.md).

## F8.0 backend readiness for approvals

F8.0 adds generated approval response types only; it does not activate an approval page, decision form or resume control. The future Human Approval Center must use the server-scoped queue, direct authorized detail read, explicit decision status and session-isolated refresh. Operator approval and customer resume are separate steps. See [the F8.1 integration contract](APPROVAL_CENTER_CONTRACT.md).

## F8.1 approval routes and cache boundaries

The navigation registry exposes lazy queue and detail routes to approvers and administrators. Customer controls load with the existing execution detail chunk. Query keys include the authenticated session ID. The decision and execution guards coordinate competing actions for the same resource, including after remount. Preflight reads verify the record and session before a write. Follow-up reads refresh scoped approval or execution data and its linked evidence. See the [workspace guide](HUMAN_APPROVAL_CENTER.md).

## F9.1 execution history

The lazy customer and operator history routes share a session scoped list query with the resolution recent read. Mutation paths invalidate the list family. Approver entry revalidates scope. See [Execution History](EXECUTION_HISTORY.md).

## F9.2 verification center

The lazy `/verification` route reuses the execution page query for discovery and the F7.3 session-scoped verification query for one selected execution. A validated UUID deep link can select an execution; the backend independently checks scope. Filters and evidence disclosures are local. A denied read conceals evidence and evicts protected execution queries. See [Independent Verification Center](INDEPENDENT_VERIFICATION_CENTER.md).

## F9.3 audit center

The lazy `/audit` route reuses the authorized execution page and F7.2 session-scoped audit trace query. It reads only a selected execution, keeps sequence order, filters loaded events locally, and evicts protected execution queries after scope loss. See [Audit Center](AUDIT_CENTER.md).

## F10 settings and help

The lazy Settings and Help routes use current authenticated identity and role. Settings shares the existing local theme preference and session-scoped readiness/runtime queries; only administrators enable the runtime query. Help has static role-aware guidance and makes no data request. See [Settings and Help](SETTINGS_AND_HELP.md).
