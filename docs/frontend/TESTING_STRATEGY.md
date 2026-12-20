# React Frontend Testing Strategy

F11.2 accessibility limits and keyboard/reflow coverage are described in [Accessibility Assessment](ACCESSIBILITY_ASSESSMENT.md). Evidence transport tests verify the actual HTTP body in addition to React presentation.

## Principles

- All automated tests are deterministic and use fixtures, mocked HTTP, or an isolated `DEMO` backend/database/index.
- No test uses live Gemini/OpenAI credentials, sends a live model request, or consumes provider quota.
- Keep the existing Python backend tests and migration checks. Frontend tests supplement them; they do not replace backend authorization, transaction, policy, or verification tests.
- Test backend authorization at the API as well as role-aware frontend navigation. A hidden button is not an authorization test.
- Do not use the development SQLite database or persistent FAISS index. Use per-test temporary paths and clean them up.

## Unit tests (Vitest)

Cover API response parsing (JSON, empty `204`, malformed response), HTTP and network error normalization, `401`/`403` behavior, validation error presentation, UUID/date/decimal formatting, money rendering without floating-point mutation logic, known/unknown status formatting, permission predicates, idempotency-key retention, and query-key construction. Unit-test cancellation handling and URL normalization. Ensure error objects and logs omit token/password/provider-secret fields.

## Component tests (React Testing Library)

- Login form: constraints, in-flight state, generic credential error, success and `/auth/me` bootstrap.
- Protected routes: missing role/profile, direct URL access, 401 logout, 403 page, no loop.
- Overview: loading, server metrics, not-ready runtime, empty/failure states.
- Enterprise tables: headers, scope-bound fixture, pagination, row details, empty/error states.
- Policy: category/query validation, matched/no-match/unavailable states, citations, safe rendering of excerpt text.
- Execution submit: single click, same key for exact retry, changed request uses a new key, replay header and conflict handling, unknown timeout state.
- Approval: exact payload and policy review, expiry display, reason, approve/reject pending lock, `409`/timeout refetch, role and scope visibility.
- Verification/audit: sequence order, status/reason codes, evidence, safe metadata, inconclusive is not success.

F4.0 does not add dashboard UI tests or visualizations. Backend/API integration coverage now verifies generated runtime, policy-readiness, and dashboard response schemas, all authenticated runtime roles, scoped persisted counters, and matching index status across runtime and policy readiness. Contract changes are generated from an isolated FastAPI OpenAPI app and checked with `npm run api:types:check`; frontend component/E2E baselines remain unchanged.

F4.0 final frontend run on 2026-12-13: `npm ci`, lint, typecheck, **84/84 unit/component tests**, coverage (**88.85% statements, 80.48% branches, 89.58% functions, 92.35% lines**), build (no warnings), **21/21 Playwright tests**, formatting, `npm ls --depth=0`, and OpenAPI drift all passed. Runtime audit found 0 vulnerabilities; full audit retains the documented moderate development-only OpenAPI generator advisory. No frontend dashboard UI was added.

- Responsive shell: nav collapse, dialog focus, keyboard access, reduced motion, theme tokens.

## F3.1 shell and browser isolation

Run `npm run test` and `npm run test:e2e` from `web/`. The shell tests cover verified identity, route metadata, planned availability, persisted sidebar preference, menu and drawer focus, and protected direct routes. Chromium checks 375, 768, 1024, 1440, and 1920px and captures ten visual references under the Git-ignored `web/test-results/f3.1/` directory.

## F3.2 role and responsive checks

F3.2 tests the centralized registry for CUSTOMER, APPROVER, and ADMIN; role-specific Overview copy; role-specific planned lists; allowed and denied direct routes; planned and unsupported route rendering without business API calls; route breadcrumbs; account switching; sidebar collapse; mobile drawer keyboard/focus behavior; and long identity text handling. The E2E role suite captures all three landing experiences in both themes, a collapsed sidebar, tablet navigation, a mobile drawer for each role, and an access-denied route under the Git-ignored `web/test-results/f3.2/` directory.

The responsive browser checks set widths of 375, 768, 1024, 1440, and 1920 CSS pixels for each role and assert that the document does not overflow horizontally. Keyboard coverage checks skip-to-content, visible focus, drawer focus trapping, Escape and focus restoration, navigation focus movement, and theme/account controls. The isolated FastAPI harness provisions random CUSTOMER, APPROVER, and ADMIN accounts plus an independent smoke ADMIN in its disposable SQLite database. These automated checks are not a formal WCAG conformance review; manual screen-reader and contrast review remains outstanding.

Lazy route loading is rendered under the application Suspense fallback. The global boundary catches route import/render failures and shows generic recovery copy, without raw import or exception details. Tests for unavailable routes assert that only authentication endpoints are requested.

Playwright provisions FastAPI before starting the isolated Vite frontend. Alembic and FastAPI run from the temporary directory with explicit DEMO configuration, a disposable SQLite database, empty provider keys, and an isolated policy-index path. Vite uses an ephemeral loopback port, receives no account credentials, and proxies only to the backend origin created for that run. An identity check runs at startup, before browser credentials are submitted, and on proxied API requests. Identity and reachability failures stop forwarding. Tests use generated credentials or browser mocks and never fall back to the normal development proxy. Teardown stops the child processes and removes the temporary files.

## API integration tests

Use mocked HTTP for frontend isolation and a separate optional test job with an isolated FastAPI test app/database. Assert exact methods, paths, headers, query parameters, Pydantic/OpenAPI request schemas, response shapes, 204 handling, and error bodies. Cover:

- Token expiry/revocation, logout, inactive accounts, 401/403 handling.
- CUSTOMER ownership; APPROVER assigned-scope boundaries and cannot approve own execution; ADMIN capability limited to routes currently granted.
- Query cache invalidation after submit/resume/cancel/approve/reject and cache clearing on account switch/logout.
- Idempotency replay/conflict; duplicate submission prevention; decision/resume timeout reconciliation.
- Search debouncing and abort; old response cannot overwrite newer query.
- Policy unavailable and missing citations.
- Customer-specific data cache keys and no cross-customer cache reuse.

F5.0 enforces ADMIN-only global product/inventory/warehouse reads. Future explorers must retain those API permissions; authorized order product details remain customer/scoped-approver data.

## Playwright end-to-end paths

Run against mocked contract fixtures or isolated demo seed data only:

1. Customer login, profile, order/payment inspection, and logout.
2. Policy search, no-match, and unavailable-index states.
3. Read-only execution submission, result, history, audit, independent verification display.
4. Replacement request → pending approval → approver reviews correct customer/operation/policy → approve → customer resumes → persisted operation and independent verification shown.
5. Refund request → approver rejects → no mutation appears; test expiry path.
6. Cross-customer customer/approver isolation and direct URL access.
7. Approver cannot approve their own execution; ADMIN routes do not imply unsupported account administration.
8. API timeout after a mutation, refetch/reconciliation without blind duplicate action.
9. Keyboard-only navigation, responsive viewport coverage, dialog focus and reduced motion.

Tests may run provider adapters in deterministic fake/demo mode. Assert no provider HTTP request is made. Do not use credentialed live smoke commands.

## Accessibility, security, and quality gates

- Automated axe checks for representative route states plus manual keyboard/screen-reader review.
- Check color contrast, visible focus, heading hierarchy, landmarks, labels, error associations, live-region updates, reduced motion, and accessible tables/dialogs.
- XSS review for customer request, policy excerpt, audit metadata, reason, names, and server error text; render as text, never `dangerouslySetInnerHTML`.
- Verify access token is memory-only, not in browser persistence/URL/console; remove authorization header from telemetry and reverse-proxy logs.
- CSP and security headers reviewed at the production static/reverse proxy layer.
- Type-check, lint, unit/component/integration/E2E, and production build all gate a stage commit. Backend suite remains an independent gate for backend-affecting changes.

## F0 verification record

F0 generated the actual OpenAPI schema with an isolated in-memory SQLite URL and demo settings and counted 32 operations. No pytest suite was run in F0; the repository's previous documented backend result is not presented as a newly rerun result. The full frontend test harness is future F1 work.

## F3.3 shared interaction tests

Unit tests cover command registry roles, availability, safe internal destinations and deterministic local search; palette keyboard selection, navigation, empty results, and theme actions; shortcut suppression for editable/IME/repeated input; notification severity, deduplication, bounded history, read/clear/dismiss, stale-session rejection and expiry; clipboard success/failure; and confirmation pending, duplicate prevention, cancel and safe error behavior. Browser tests use mocked auth and the existing isolated FastAPI harness, never the persistent database or live AI providers.

The F3.3 E2E flow verifies header and shortcut palette opening, route/action search, role-specific commands, notification empty/history states and actual clipboard feedback, account-switch clearing, and responsive header/palette/notification layouts. It captures the 12 required states under ignored `web/test-results/f3.3/` output. Responsive widths are 375, 768, 1024, 1440, and 1920 CSS pixels. These automated checks do not replace manual screen-reader and contrast assessment.

F3.3 final run: **84 tests across 16 files passed** with **88.85% statement, 80.48% branch, 89.58% function, and 92.35% line coverage**. Playwright passed **21 tests**, including the temporary FastAPI integration. One initial parallel run had a single 5-second test timeout; the full coverage and subsequent full runs passed, and three isolated targeted repeats passed without changing timeouts or assertions. See the roadmap record for audit and bundle results.

## F4.1 dashboard integration

Dashboard unit tests cover scoped metric labels, zero versus unavailable values, administrator runtime fields, fixed public health paths without bearer credentials, and service-status interpretation. Only a readiness `503` maps to database degradation; both network failures map to unreachable, and other request errors remain status-check failures.

The isolated FastAPI browser harness provisions two customers with different counts, an approver scoped to only one customer, and an administrator with the authorized aggregate. Real browser tests verify rendered counts across roles and account switches, runtime DEMO state, health/readiness, login/profile/logout/revocation, and role restrictions. Mocked Playwright responses separately cover loading, runtime failure, and database-readiness `503`. Public health requests are asserted to omit Authorization. Dashboard query keys include session IDs so account replacement cannot reuse old metrics.

F4.1's 24 Chromium tests include three dashboard-specific cases: all role dashboards in both themes with genuine isolated backend data, mobile plus loading/independent error/degraded states, and horizontal-overflow checks at 375, 768, 1024, 1440, and 1920 CSS pixels. The 12 reviewed captures are under ignored `web/test-results/f4.1/`. These are browser checks, not a formal WCAG or assistive-technology audit. Final frontend coverage and remaining audit findings are recorded in `IMPLEMENTATION_ROADMAP.md`.

## F4.2 analytics tests

Dashboard analytics component tests verify the session/range query contract and abort signal, role-specific headings, actual status and verification-attempt labels, accessible daily data table, range selection, loading, successful zero data, sanitized independent request errors, manual retry, and replacement with a different session key. The FastAPI-backed Playwright test signs in as Customer A, Customer B, an assigned approver, and an administrator, then checks exact persisted aggregate values and confirms a 7-day selection changes Customer B's result from two to one record. It also verifies recent activity and two verification attempts on a single execution.

Additional Playwright checks inspect chart and status regions at 375, 768, 1024, 1440, and 1920 CSS pixels, no horizontal page overflow, keyboard operation of date/table details, absence of unexpected browser errors or external requests, and successful isolated backend response values. The 15 F4.2 visual captures live under ignored `web/test-results/f4.2/`; normal dashboard screenshots use isolated FastAPI data, while empty and error captures use explicit per-test mocked responses. Review these captures manually; automated assertions do not establish WCAG 2.2 AA conformance.

## F5.0 contract regression tests

Exact-money utility tests preserve zero, cents and storage-limit digits, distinguish missing values, and reject malformed display values. The isolated FastAPI Playwright resource test checks both customer accounts, scoped approver and admin through real authenticated HTTP requests, including denied global routes and cross-customer details, numeric compatibility and exact monetary fixtures. Existing 100 unit/component tests and 29 browser tests remain in the suite. Final counts and audit exceptions are recorded in the roadmap.

## F5.1 explorer verification

Component tests check generated-path requests, list limits, loaded filters, exact prices, loading/empty/error states, concealed details, and cancellation when the session changes. The browser fixture persists three orders across two fictional customers with distinct timestamps, statuses, quantities, and amounts. Playwright covers the customer profile, operator scopes, direct links, account changes, dashboard and command navigation, and responsive layouts. Normal captures use temporary FastAPI data. The empty list and detail error are controlled responses in the browser test. Captures are under ignored `web/test-results/f5.1/`.

## F5.2 administrator resource verification

The resource component suite exercises endpoint selection, exact amounts, stock bucket display, missing quantity behavior, filtered relationships, inspection, retry, and cancellation. The isolated Playwright harness adds active and inactive products, two warehouses and five inventory rows. Scenarios cover actual ADMIN list reads, identifier navigation, stock status, direct route denials and HTTP permissions, account switching and expiry, authorized order compatibility, accessible sheets, and responsive layouts. Error and empty state images use controlled browser responses. The 18 requested captures are under Git-ignored `web/test-results/f5.2/`. The full suite preserves the F5.1 tests and Vite diagnostics.

## F5.3 financial explorer verification

Component tests cover the generated endpoints, exact and unavailable values, ordering, statuses, loaded filters, multiple refunds, relationship links, retry, authorization loss and late request cancellation. Dashboard tests verify role-specific navigation without financial fetches. Zero display uses a controlled frontend value because persisted payments and refunds must be positive.

The isolated FastAPI fixture includes two customers, a scoped approver, an unassigned approver and administrator reads. It has three payments, four refunds, one payment without refunds, multiple refunds per payment and storage-limit amounts. Browser tests use real records for role scoping, concealed orders, switching, expiry, relationship links and ordinary captures. Controlled responses exercise service failure and denied refresh. From `web`, run `npm run test:e2e -- financial-explorers.spec.ts resources.spec.ts --workers=1`. Captures are in ignored `web/test-results/f5.3/`.

## F6 policy tests

The isolated FastAPI fixture now ingests three fictional policy documents and rebuilds a temporary FAISS index with deterministic fake embeddings. Policy browser tests exercise actual authenticated reads and search for all three roles, unauthenticated denial, genuine local ranking and source identifiers. Component tests cover explicit submission, safe text, cancellation, late response, no-match, authorization loss and account replacement. Controlled browser responses cover provider/index failures. Provider credentials are empty and the backend asserts the fake provider; browser monitoring checks for off-origin requests. Run `npm run test:e2e -- --workers=1 e2e/policy.spec.ts`. The 20 screenshots are ignored under `web/test-results/f6/`. See [the F6 audit](POLICY_INTELLIGENCE.md) for the fixture boundary and limitations.

## F7.1 resolution tests

The isolated FastAPI harness reuses fictional Customer A's delivered order, simulated payment and stock, and adds two existing fictional eligibility policies to its temporary corpus. It asserts `DemoProvider`, `FakeEmbeddingProvider`, empty real provider credentials, and temporary database/index paths. Playwright exercises actual LangGraph submission, persisted approval pause, exact idempotency replay, scoped detail, browser duplicate prevention and uncertain-response handling. A harness-only read endpoint checks temporary approval, inventory, replacement and execution rows. Failed/unknown text and unavailable runtime presentations use controlled browser responses where real failures are impractical. Run `npm run test:e2e -- --workers=1 e2e/resolution.spec.ts`. The F7.1 captures are Git-ignored under `web/test-results/f7.1/`. See [the F7.1 audit](RESOLUTION_WORKSPACE.md).

## F7.2 execution visualization tests

Focused Vitest cases cover audit adaptation, recorded sequence order, repeated events, missing timestamps and metadata, allow-listed nested policy references, literal script-shaped text and empty history. The isolated browser suite creates actual completed and paused DEMO executions, reads their sequenced FastAPI audit events, verifies customer/assigned approver/admin scope and denied access, and checks that visualization uses GETs only. Controlled responses cover empty history, audit 503 and safe synthetic metadata. The browser harness uses a measured 90-second identity wait because a cold Windows FastAPI import alone took 28.3 seconds; assertion timeouts remain unchanged. This command sandbox denies even its own `127.0.0.1` test connection with `EACCES`, so Playwright needs local loopback access. Run `npm run test:e2e -- --workers=1 e2e/execution-visualization.spec.ts`. See [the F7.2 audit](EXECUTION_VISUALIZATION.md).

## F7.3 evidence tests

Vitest covers verification response identity, attempts, safe checks, policy reference order, recovery filtering, independent failure and authorization loss. The isolated browser harness creates a real approved replacement through the existing approver and customer API routes, then reads the persisted verification and audit records through FastAPI. It asserts the temporary stock, replacement and approval deltas. Controlled browser responses cover unavailable or failed verification, multiple attempts, synthetic recovery, missing policy evidence and untrusted text; these do not establish backend recovery or verifier behavior. Browser request instrumentation checks that evidence inspection is read-only. Run `npm run test:e2e -- --workers=1 e2e/resolution-evidence.spec.ts` with local loopback access. The 22 captures are Git-ignored under `web/test-results/f7.3/`. See [the F7.3 audit](RESOLUTION_EVIDENCE.md).

## F8.0 approval backend verification

New isolated tests first reproduced and then checked stale approval resume, revoked approver assignment at the decision boundary, expired queue rows, client actor-field rejection, generic OpenAPI approval responses, nonpaused execution resurrection, misclassified resume conflicts, mismatched approval/execution customer bindings and expiry time sampled before SQLite lock acquisition. Additional cases exercise exact refund strings and hash binding, UTC expiration at and during the lock wait, pending/rejected/expired resume denial, multi-actor simultaneous decisions, concurrent resume leases, canonical-payload tampering and rollback when audit persistence fails. Every database and policy index is temporary; DEMO and fake embedding providers are used. Run the full backend suite with `python -m pytest --cov=backend.app --cov-report=term-missing --cov-report=xml`; run the existing serial Playwright harness for frontend preservation. See [the lifecycle audit](../APPROVAL_AUTHORIZATION_AND_LIFECYCLE.md).

## F8.1 approval verification

Run `npm run test:e2e -- --workers=1 zz-human-approval.spec.ts` inside `web` for the isolated approval cases. The worker starts its own temporary migrated backend and guarded Vite process because its real writes change fixture counts. The suite covers decisions, scope, replacement, verification, cancellation, rejection, and deterministic expiry, with response loss after real commits. The unavailable resume and the maximum exact refund display use controlled responses. Set `XF_E2E_PRODUCTION=1` after a build to run these cases through guarded Vite preview. Use the normal test mode for the full serial suite, which includes development-only fixture routes. Captures are saved under the ignored `web/test-results/f8.1/` directory. See the [workspace guide](HUMAN_APPROVAL_CENTER.md).

During verification, the isolated Windows Vite process exited with code `3221226505` during dependency optimization. Startup prebundling alone did not eliminate the crash. The browser harness builds a fixture-enabled bundle in each temporary directory, then serves it through Vite preview with the same backend identity check. The separate production check serves the regular `dist` build. The approval fixture and the original browser dataset use independent backend processes.

## F9.1 history verification

Run focused Vitest history tests and serial Playwright against temporary migrated SQLite and FAISS fixtures. The visual capture manifest is under web/test-results/f9.1/. See [Execution History](EXECUTION_HISTORY.md).

## F9.2 verification tests

Run the verification component tests and the complete serial Playwright suite against the isolated migrated fixture. The worker test covers an actual approved replacement and persisted verifier record, a genuine verifier failure after deliberately deleting one **temporary** allocation, seeded multiple attempts, backend authorization, assignment removal, read-only requests, and controlled presentation outcomes. Isolated workers use guarded release previews; the main fixture retains development-only routes. See [Independent Verification Center](INDEPENDENT_VERIFICATION_CENTER.md); ignored captures are in `web/test-results/f9.2/`.

## F9.3 audit tests

Run focused audit component tests and the isolated audit browser spec against the migrated temporary history fixture. The browser submits, approves and resumes a fictional replacement to obtain actual ordered events, checks role and assignment scope, local request counts and responsive layouts, and uses no production verifier or schema change. See [Audit Center](AUDIT_CENTER.md); ignored captures are in `web/test-results/f9.3/`.

## F10 settings and help tests

Run focused Settings/Help component tests and the isolated regular-bundle browser spec. Verify local theme preference across reload and new login, role-specific help, admin-only runtime GET, readiness status, account switching, no settings business POST, and five responsive widths. See [Settings and Help](SETTINGS_AND_HELP.md); ignored captures are in `web/test-results/f10/`.

## F11.1 visual acceptance

Build the frontend and run `npx playwright test e2e/zz-visual-polish.spec.ts --workers=1` from `web`. This test starts an isolated migrated backend and regular release preview, performs a fictional approval/resume workflow, and captures 25 ignored screenshots across roles and mobile states. It checks that data has loaded before capture, verifies mobile breadcrumb treatment and horizontal overflow at five widths, and rejects unexpected external browser requests. The manifest, inspected states, bundle measurements and Windows tooling limits are in [Visual polish and responsiveness](VISUAL_POLISH_AND_RESPONSIVENESS.md).
