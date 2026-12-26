# X-Factor Web Client

Phase B isolated browser verification is documented in [End-to-end Verification](../docs/END_TO_END_VERIFICATION.md). It uses temporary migrated SQLite and FAISS, DEMO reasoning and fake embeddings; no live provider calls are made.

React is the primary X-Factor Enterprise Resolution Platform frontend. The Python `frontend/` and Streamlit entry point remain deprecated legacy code for existing tests; they are absent from the primary Compose runtime. See [deployment](../docs/DEPLOYMENT.md) for the packaged DEMO release.

## Stack

- Node.js `>=22.22.0`, React 19, TypeScript 6, Vite 8, and Tailwind CSS 4.
- React Router for routes and TanStack Query for server data and session-scoped cache.
- shadcn/ui-compatible local primitives backed by Radix UI.
- Vitest, React Testing Library, Playwright, and `@hey-api/openapi-ts` for the API contract generation workflow.

Dependencies are exact-pinned in `package.json` and `package-lock.json`. TypeScript 6.0 is retained because the selected typescript-eslint peer range supports TypeScript below 6.1. The OpenAPI generator is pinned to a version compatible with TypeScript 6 and Node 22.18+.

## Install and run

```powershell
cd web
npm ci
npm run dev
```

The Vite proxy sends `/api` and `/health` to `http://127.0.0.1:8000` without rewriting paths, so the browser continues to call the backend's `/api/v1/...` routes under the same origin. No frontend API-base override or permissive CORS configuration is used.

## OpenAPI contracts

Generated types live in `src/api/generated/` and must not be edited manually. Regenerate them after backend API changes:

```powershell
npm run api:types
npm run api:types:check
```

The script imports the real FastAPI application with an isolated `Settings` instance: `EXECUTION_MODE=DEMO`, `DATABASE_URL=sqlite://`, and a temporary policy-index directory. It bypasses `.env` loading and does not start the app, connect to a database, read the persistent FAISS index, or contact AI providers. Python 3.12 and the repository's backend dependencies must be installed for type generation. The check mode regenerates into a temporary directory and fails when committed contracts drift.

The auth client uses the generated login request/response and `/me` response schemas. FastAPI currently describes `UserResponse.role` as a general string, while the database constrains roles to `CUSTOMER`, `APPROVER`, and `ADMIN`; the client validates that allowlist at the account boundary. Generated response models cover runtime information, policy readiness, dashboard summary, and F4.2 dashboard analytics; other endpoints still return some untyped dictionaries, and runtime `401`/`403`/`429` responses are not represented in OpenAPI. The transport normalizes those HTTP statuses separately; see [API contracts](../docs/frontend/API_CONTRACTS.md).

Runtime is authenticated and exposes only non-secret configuration: `DEMO` is deterministic, while `LIVE` reports the selected reasoning provider and leaves connectivity `unknown`; the status route does not probe the provider. Credential presence does not guarantee connectivity, quota, or success. The deprecated `live_ai` field mirrors `execution_mode == LIVE`; use the typed status fields. `/health` is public process liveness, and `/health/ready` checks only the read-only database dependency. Policy retrieval status is separate from whole-application readiness and uses a shared two-second cached FAISS validation snapshot.

## Authentication and routes

F2 connects `POST /api/v1/auth/login`, `GET /api/v1/auth/me`, and `POST /api/v1/auth/logout`. Bearer tokens exist only in JavaScript memory. Browser refresh requires signing in again; there are no cookies, refresh tokens, or local/session-storage credentials. The profile and role come from `/me`. Role guards only control what the UI presents; FastAPI remains authoritative.

The login page links to `/signup` for new customers. Registration creates a fresh customer profile, then returns to sign in with the email prefilled and no password or token in navigation state. Approver and administrator accounts remain operator-provisioned. The backend defaults to self-service signup in DEMO mode only; see `CUSTOMER_SIGNUP_MODE` in `.env.example`.

The API client only accepts same-origin `/api/...` paths, attaches a bearer token only to those paths, supports cancellation and endpoint-specific timeouts, and never retries mutations. Login and logout use explicit timeout values; future long-running agent requests will not inherit a global timeout. Logging and telemetry do not receive credentials or raw response bodies. On logout the browser session and query cache are cleared immediately; if the service cannot confirm revocation, the login screen reports that limitation.

Authenticated query keys include a unique session ID. Queries are cancelled and the in-memory TanStack Query cache is cleared on logout, expiry, unauthorized responses, or session replacement. No query-persistence adapter is installed.

The development-only `__auth-role-boundary` preview requires a real backend-confirmed approver role and performs no actions. Like `__design-system`, Vite removes it from the production bundle. There is no development authentication bypass and no test account or password in the application.

## Design, tests, and quality checks

The authenticated shell wraps Overview and Account details. It provides a collapsible desktop sidebar, a tablet and mobile navigation drawer, role-aware breadcrumbs, theme selection, and an account menu. The landing workspace shows the verified session identity and previews planned tools appropriate for the role returned by `/me`. Planned and unsupported destinations have guarded placeholder routes that make their availability explicit and issue no business API requests.

Light, dark and system preferences use the existing theme provider. The sidebar stores one boolean preference and the drawer keeps its state in memory. The public sign-in page uses the same brand tile in a separate layout.

```powershell
npm run lint
npm run typecheck
npm run test
npm run coverage
npm run build
npm run test:e2e
npm run format:check
npm run api:types:check
npm ls --depth=0
```

Most Playwright UI flows mock authentication. The FastAPI integration runs in a temporary working directory with a migrated SQLite database and DEMO providers. Vite and FastAPI bind ephemeral loopback ports. The test verifies a per-run backend identity through Vite before entering credentials, and Vite checks the same identity before forwarding API traffic. The integration exercises real login, `/me`, and token revocation. It provisions random temporary CUSTOMER, APPROVER, and ADMIN identities plus a separate smoke ADMIN, all inside the temporary database. Teardown stops both servers and removes the temporary files.

Chromium captures are saved in the Git-ignored `test-results/f3.1/` and `test-results/f3.2/` directories. If needed, install Chromium with `npx playwright install chromium`.

The F3.1 runtime dependency audit reported zero vulnerabilities. The full audit still reports one moderate advisory (`GHSA-hhx9-57xq-r5rw`) for the development-only `@hey-api/openapi-ts@0.90.10`. Contract generation uses the local FastAPI schema and generates types only.

## Security limits and deferred work

Memory-only tokens are readable to same-origin JavaScript and can be used during an XSS event. Production HTTPS, CSP, secure headers, and reverse-proxy log redaction remain deployment security work. Formal assistive technology review remains pending. Enterprise records, policy, approval, verification and audit screens are still planned; F3.2 only provides role-aware navigation and non-operational availability pages.

## F3.2 role-aware shell

`src/components/layout/navigation.ts` is the single frontend destination registry. It records role allowlists, `available`/`planned`/`restricted`/`unsupported` availability, group, icon, breadcrumb, and safe descriptions. The sidebar links only to implemented Overview and Account pages. Role-specific capability cards are informational. Direct URLs for other registered capabilities pass through `RequireRole` and show a truthful unavailable page without querying business endpoints. The server remains authoritative for resource ownership and approver scope.

CUSTOMER sees “My Overview” and customer wording, with planned resolution, personal-record, policy, and verification capabilities. APPROVER sees “Approval Overview” and scoped approval, order, execution, policy, verification, and audit capabilities. ADMIN sees “Operations Overview” and operational, enterprise, approval-management, runtime, policy, verification, and audit capabilities. Customer listing and assigned-customer listing are marked unsupported because the current API has no list endpoint. Products and inventory remain admin-only in the UI pending a customer authorization review. This frontend allowlist does not grant backend permissions.

Route modules use React lazy loading under the persistent authenticated shell and its loading fallback. Import/render failures are caught by the existing global error boundary, which displays a generic recovery page and does not expose exception details. The shell uses a mobile/tablet dialog below 1024px and a collapsible sidebar at desktop widths. Account email text wraps in page content and truncates safely in the sidebar with a full accessible label. See the F3.2 completion record in the implementation roadmap for measured bundle and test results.

## F3.3 shared interactions

The authenticated shell now exposes a local command palette and a session-local notification center. `src/features/interactions/command-registry.ts` derives destinations from the F3.2 navigation registry and adds only available appearance and desktop-sidebar actions. Role filtering uses the registry's role lists; destination validation accepts internal absolute paths only. Search is local, case-insensitive and keyword-aware; it covers application navigation/actions only, never customer or enterprise records. `Ctrl/Cmd+K` opens the palette outside editable controls, and the dialog owns Escape, arrow selection, Enter execution, and focus return.

`InteractionProvider` is nested under the existing auth provider and keyed by the verified auth session ID. It keeps at most 50 in-memory notifications and four visible toasts, deduplicates repeated events within two seconds, and clears on session replacement/expiry/logout. Publishers can bind events to the session that initiated an async operation; late results from a previous session are rejected. No notification text is written to browser storage or sent to a server. Current production feedback comes from copying the authenticated account email; no business events are simulated.

`NotificationCenter` presents actual session feedback in an accessible responsive sheet, including severity text, timestamps, unread state, mark-read, dismiss, and clear controls. `ConfirmDialog` is a reusable explicit-confirmation pattern with a pending lock and generic inline failure; it is not connected to business mutations. `CopyButton` reports success only after the clipboard promise resolves and publishes a generic error on failure. `AsyncButton` provides consistent pending and disabled states.

All transient overlays use the existing Radix dialog/sheet primitives and theme tokens. Motion is limited to short entry transitions and disabled under `prefers-reduced-motion`. Notifications use one live announcement per visible toast; the history itself is not another live region. Formal assistive-technology review remains outstanding.

Run `npm run test`, `npm run test:e2e`, `npm run build`, and `npm run format:check` from `web/`. The F3.3 Playwright flow writes 12 ignored screenshots to `web/test-results/f3.3/`; browser checks cover 375, 768, 1024, 1440, and 1920 CSS-pixel viewports. Notification history is intentionally session-only, palette search is not enterprise search, and confirmation dialogs provide infrastructure without executing operations.

F3.3 verification completed on 2026-12-12: 84 frontend tests passed with 88.85% statement coverage; all 21 Playwright tests passed, including the isolated FastAPI harness. Runtime dependency audit is clean. The full audit retains the known moderate development-only OpenAPI generator advisory; details, bundle sizes, screenshots, and the one unreproduced transient test timeout are recorded in `docs/frontend/IMPLEMENTATION_ROADMAP.md`.

## Dashboard data and status

The authenticated Overview reads `/api/v1/dashboard/summary`, `/api/v1/dashboard/analytics`, `/api/v1/runtime`, and `/api/v1/policy/readiness`, plus public `/health` and `/health/ready`. Summary fields retain their backend meanings and server-side role scope. `src/features/dashboard/` contains reusable dashboard metrics and a lazy `AnalyticsSection`; the analytics feature owns its 7/30/90-day selection, Recharts visualization, accessible daily-data table, recent scoped records, and verification-attempt counts. Its query key contains both auth session and range. A successful empty response displays zero series; an error stays unavailable and has a manual read-only retry. No duration, success-rate, revenue, AI latency, or infrastructure telemetry is inferred. Public status requests accept only the two fixed same-origin health paths and never include a bearer token. A readiness `503` means the backend responded but its database is unavailable; it does not mean the backend is unreachable. LIVE provider connectivity remains unverified. See [API contracts](../docs/frontend/API_CONTRACTS.md#f42-analytics-field-semantics).

The isolated browser harness stores different UTC timestamps, persisted statuses, and verification attempts for its two synthetic customers. The analytics tests prove exact customer, approver-scope, and administrator responses and verify that the date selector changes actual backend data. The scope-empty approver and half-open UTC boundary cases are also tested with temporary SQLite databases. Recharts stays out of the login/application-shell entry chunk through lazy analytics loading.

## Exact monetary contracts

The F5.0 generated resource types include required `_exact` strings beside legacy numeric fields. Use the canonical strings and `src/lib/money.ts` for currency-neutral exact display; do not convert arbitrary amounts to Number for financial arithmetic. Global products/inventory/warehouses are ADMIN-only. No enterprise explorer screen is activated. See [the full resource and money audit](../docs/RESOURCE_AUTHORIZATION_AND_MONEY.md).

## Customer and order exploration

Customers can open Customer Profile and My Orders. Approvers can open Scoped Orders. Administrators can open Orders. The order list uses the authorized recent records returned by FastAPI. Its 25, 50, and 100 limits change the API request. Search and status controls apply to the loaded records. Each View details link opens a protected record URL and loads the order and its line items. Amounts retain the exact digits supplied by FastAPI. Customer Profile shows the linked enterprise contact record. My Account shows the signed-in identity.

Run the isolated explorer browser tests with `npm run test:e2e -- explorer.spec.ts --workers=1`. Local screenshots are under `test-results/f5.1/`. The customer directory requires a separate API contract.

## Administrator product, inventory, and warehouse explorers

Products, Inventory and Warehouses are available in the administrator sidebar and command palette. Search applies to the loaded records. Inventory also supports product, warehouse, and stock status filters. Inspect shows the selected list record and related links. Stock quantities show the persisted available and reserved buckets. Product prices use `unit_price_exact`. Each API returns an unpaginated list, so very large datasets incur proportional transfer, rendering and filtering costs.

Run the isolated resource browser tests with `npm run test:e2e -- admin-resources.spec.ts --workers=1`. Screenshots are written to `test-results/f5.2/`.

## Role-scoped payment and refund explorers

Open Payments or Refunds from the sidebar, command palette or dashboard. Customers see their own records, approvers see assigned customer scopes, and administrators have global read access. Order Detail links to both explorers using the order ID. Financial inspection shows a selected loaded record with applicable relationship links. Search and filters apply to loaded records, and the endpoints are unpaginated.

Amounts retain the exact two-decimal strings returned by FastAPI. Currency is unspecified. The lists describe simulated records. Refundable balances and settlement data are outside these HTTP contracts. Run `npm run test:e2e -- financial-explorers.spec.ts resources.spec.ts --workers=1` for isolated verification. Screenshots are written to ignored `test-results/f5.3/`.

## Policy Intelligence

Open `/policies` from Intelligence navigation, the command palette or the dashboard availability panel. Every authenticated role can browse the shared active library, inspect returned document sections and deliberately submit a semantic search. LIVE searches may use the configured external embedding provider; DEMO uses deterministic local embeddings. Passage similarity is a normalized FAISS inner product, not a confidence or eligibility score. There is no automatic search, search history or business mutation. Run `npm run test:e2e -- --workers=1 e2e/policy.spec.ts` for temporary SQLite and FAISS verification. Screenshots are ignored under `test-results/f6/`. The full [F6 contract and architecture audit](../docs/frontend/POLICY_INTELLIGENCE.md) explains permissions, failure states and deferred capabilities.

## Autonomous Resolution

Customers can open `/resolution` from the sidebar, command palette, dashboard or an authorized Order Detail. The form reviews the exact request text before one explicit agent submission. A selected order is added as a visible text reference because the API has no order-ID submission field. The backend derives customer identity from the bearer token and enforces the submitted `Idempotency-Key`. The page shows the persisted execution outcome and links to a basic scoped detail view. A lost response is presented as uncertain; the page never automatically retries a mutation. Run `npm run test:e2e -- --workers=1 e2e/resolution.spec.ts` for the isolated DEMO/LangGraph workflow. Captures are ignored under `test-results/f7.1/`. See [the F7.1 contract and safety audit](../docs/frontend/RESOLUTION_WORKSPACE.md).

## Recorded execution activity (F7.2)

The existing execution detail route now shows the scoped audit timeline in persisted sequence order. Open it from a submission outcome or a recent execution on the dashboard. Expand an event to inspect supported sanitized metadata. The audit API intentionally omits raw tool inputs and outputs; the UI does not reconstruct them. Refresh is manual and read-only. Run `npm run test:e2e -- --workers=1 e2e/execution-visualization.spec.ts` against the isolated DEMO fixture. See [the F7.2 audit](../docs/frontend/EXECUTION_VISUALIZATION.md).

## Resolution evidence (F7.3)

Execution detail also presents recorded policy identifiers, operation events, independent verification attempts and actual recovery events where present. It separates agent completion from verified enterprise outcomes. Historical policy links open the current library with an identifier filter; they never rerun semantic search. Verification has its own read-only refresh and failure state. Run `npm run test:e2e -- --workers=1 e2e/resolution-evidence.spec.ts` for the isolated approved-replacement and controlled presentation scenarios. Captures remain ignored under `test-results/f7.3/`. See [the evidence contract](../docs/frontend/RESOLUTION_EVIDENCE.md).

## Approval backend readiness (F8.0)

The existing approval API now has typed generated contracts and stronger server-side lifecycle checks. The React Human Approval Center is not active in this stage. Approval decisions remain operator actions; an owning customer separately resumes an approved execution. See [the F8.1 integration contract](../docs/frontend/APPROVAL_CENTER_CONTRACT.md).

## Human Approval Center (F8.1)

Approvers and administrators open Human Approval Center to inspect current pending approvals and confirm decisions. Customers open their own execution to read authorization status, resume an approved request, or cancel an eligible paused request. Read-only reconciliation is available when a response is lost. See [the workspace guide](../docs/frontend/HUMAN_APPROVAL_CENTER.md).

## Execution History Center (F9.1)

Customers open My Execution History at /requests. Approvers and administrators open their scoped Execution History at /executions. See [the history guide](../docs/frontend/EXECUTION_HISTORY.md) for paging, filters and authorization.

## Independent Verification Center (F9.2)

All three roles can open `/verification` and select an execution from their authorized list. The Center reads only the selected execution's persisted verifier attempts. Counts and filters cover those loaded attempts only; no global verification list exists. Execution History and Execution Detail offer direct links. See [the verification guide](../docs/frontend/INDEPENDENT_VERIFICATION_CENTER.md) for outcome meaning, evidence limits, role scope and isolated testing.

## Execution Audit Center (F9.3)

All three roles can open `/audit` to select an authorized execution and inspect its recorded event timeline. Search and category filters cover only loaded events. The page provides no global audit history or mutation controls. See [the audit guide](../docs/frontend/AUDIT_CENTER.md) for scope, event meaning and transport limits.

## Settings and Help (F10)

Open `/settings` to review the current account, switch the locally saved theme, check database readiness and, as an administrator, inspect non-secret runtime metadata. Open `/help` for role-aware workflow guidance. These pages offer no password or server-settings mutation. See [Settings and Help](../docs/frontend/SETTINGS_AND_HELP.md).
