# Frontend Implementation Roadmap (F0–F12)

Each implementation stage should be independently verified, reviewed, and committed before proceeding. Each stage commit should contain only its scope and its tests/docs. Keep the Streamlit application available through all rollback windows.

| Stage | Objective and scope | Depends on | Expected files | Backend compatibility | Acceptance and tests | Commit, risk, rollback |
|---|---|---|---|---|---|---|
| **F0 — Audit (complete)** | Inspect routes, auth, lifecycle, UI, deployment; document seven audits | Existing repo | `docs/frontend/*.md` | No contract changes | Isolated OpenAPI count 32; verify contracts/roles/links and diff | Commit docs only. Risk: missed undocumented behavior; rollback by reverting audit commit |
| **F1 — React foundation (complete)** | Create `web/` with React, strict TS, Vite, Tailwind, shadcn/ui primitives, test harness and tokens | F0 reviewed/approved | `web/package.json`, lock, Vite/TS/Tailwind config, index, app providers, styles, tests | No backend changes; dev `/api` proxy | Strict `tsc`, lint, Vitest, production build, Playwright browser smoke and responsive checks passed; see F1 verification record below | Commit foundation. Risk: Node lock/toolchain churn; remove/restore `web/` without touching Python `frontend/` |
| **F2 — API client/auth (complete)** | Typed `fetch`, normalized errors, memory token, login/logout/me, expiry/401/403, protected routes | F1 | `web/src/api`, `features/auth`, `routes`, auth tests | Exact bearer API; no cookie/refresh assumptions | 50 unit/component tests, 12 browser tests (including isolated FastAPI integration), 87.91% statement coverage; generated-contract drift, responsive, accessibility, clean-install and production scans passed; see F2 record | Commit auth. Risk: token leakage/XSS; revert auth feature while shell remains |

| Stage | Scope and release gate |
|---|---|
| **F3.1 (complete)** | Enterprise application shell and visual redesign. Protected routing, browser isolation, responsive behavior, and visual acceptance verified. |
| **F3.2** | Role-aware navigation and responsive layouts. Verify availability against the permission matrix and supported viewport widths. |
| **F3.3** | Command palette, notifications and shared interactions. Verify keyboard behavior, permissions, and real data sources. |
| **F4.0** | Runtime and readiness backend corrections. Verify runtime responses and readiness failure cases. |
| **F4.1** | Role-specific overview dashboards. Use scoped summary and runtime contracts. |
| **F4.2** | Analytics and activity visualization. Verify data sources, precision, and accessible empty states. |
| **F5.0** | Resource authorization and monetary precision corrections. Resolve customer scope and exact money representation. |
| **F5.1** | Customer and Order Explorer. Use own profile and authorized order reads. |
| **F5.2** | Product, Inventory and Warehouse Explorer. Apply catalog and inventory authorization from F5.0. |
| **F5.3** | Payment and Refund Explorer. Verify ownership and monetary precision. |
| **F6** | Policy Intelligence. Verify search outcomes, sources, and availability. |
| **F7.1** | Resolution request workspace. Verify permitted submission and idempotent retries. |
| **F7.2** | Agent execution visualization. Present observable execution state and transitions. |
| **F7.3** | Evidence, recovery and resolution presentation. Verify supported recovery actions and terminal outcomes. |
| **F8.0** | Approval backend corrections. Verify contracts, scope, expiry, and self-approval safeguards. |
| **F8.1** | Human Approval Center. Verify scoped review, decisions, and reconciliation. |
| **F9.1** | Execution History. Verify scoped pagination and details. |
| **F9.2** | Independent Verification Center. Display scoped evidence and distinguish inconclusive outcomes. |
| **F9.3** | Audit Center. Verify access, ordering, and redaction. |
| **F10** | Settings and application help. Verify available preferences and role boundaries. |
| **F11.1** | Visual polish and responsive refinement. Review the complete set of workflows. |
| **F11.2** | Security and accessibility. Review CSP, XSS, keyboard use, and assistive technology. |
| **F11.3** | Complete end-to-end workflow verification. Test with isolated databases and DEMO providers. |
| **F12** | Docker, CI, documentation and Streamlit retirement. Verify rollout and rollback, then require explicit parity approval before retirement. |

## Stage-specific dependency/order notes

- F3.1 covers the shell. F3.2 and later stages require separate implementation approval.
- F4.1 depends on the readiness and runtime corrections in F4.0. The enterprise explorer stages depend on F5.0 before exposing global resources to customers.
- Resume and decision endpoints use response reconciliation. They do not have idempotency keys.
- Verification and audit display observable evidence. Checkpoint storage and private reasoning are outside the client contract.
- F12 requires image, proxy, Compose and rollback verification. Streamlit retirement remains a distinct approval gate.

## Git and rollback convention

Every completed stage is a small reviewable commit after its stated checks pass. Do not push without user authorization. For rollback, revert only the stage commit, preserve database/index volumes, and keep API contracts/backward compatibility. Any backend schema or auth change receives its own migration/review and isolated rollback plan.

## F3.1 completion record — 2026-12-12

- Overview and Account details share a protected shell with a collapsible sidebar, mobile drawer, route breadcrumbs, appearance controls, and the verified account menu. Planned features appear as informational cards. Detailed role navigation and operational data remain roadmap work.
- Local clean install, lint, type checking, formatting, dependency consistency, production build, bundle scan, and OpenAPI drift check passed. The build reports a 515.22 kB entry chunk before gzip. The runtime audit reported zero findings, and the full audit retained one moderate development-only OpenAPI generator advisory.
- All 57 frontend unit and component tests and all 16 Chromium tests passed. Coverage was 88.96% statements, 79.43% branches, 92.22% functions, and 92.60% lines. Reviewed ten captures across themes, desktop and mobile navigation, login, and customer and approver workspaces.
- The integration verified browser login, profile, logout and revocation with an isolated DEMO backend and a migrated temporary database. The full Python suite was not rerun for this frontend stage. The previous 204-test Python baseline remains historical.

## F1 completion record — 2026-12-11

- Frontend root: `web/`; the Python `frontend/`, Streamlit entry points, backend, database, FAISS indexes, Python dependencies, Docker, and CI were left untouched.
- Environment: Node.js `v24.15.0`, npm `11.12.1`. Exact-pinned React `19.3.1`, TypeScript `6.0.3`, Vite `8.4.2`, Tailwind CSS `4.3.5`, React Router `8.5.4`, TanStack Query `5.108.7`, Recharts `3.11.3`, Lucide React `1.90.0`, Motion `15.0.2`, Vitest `5.1.2`, React Testing Library `16.3.3`, and Playwright `1.66.0`. TypeScript 6.0 was selected because the current typescript-eslint peer range is `<6.1`; TypeScript 7 is outside that supported range. The lockfile installation audited 350 packages with no reported vulnerabilities.
- Unit/component checks: `npm run test` and `npm run coverage` passed **13 tests across 4 files**. V8 coverage: **93.84% statements, 87.27% branches, 93.05% functions, 95.20% lines**. The development-only design-system route is excluded from unit coverage and verified by browser smoke instead.
- Quality/build checks: `npm run lint`, `npm run typecheck`, `npm run format:check`, and `npm run build` passed. Production output contains one CSS and one JavaScript bundle plus the entry HTML; a text scan found no development preview route or preview identifiers.
- Browser checks: `npm run test:e2e` passed **3 Chromium tests** for theme switching/persistence, absence of page and console errors or external requests, dialog Escape/focus restoration, and no horizontal overflow at 375, 768, 1024, 1440, and 1920 pixels. Local screenshot artifacts: `web/test-results/f1-dark.png` and `web/test-results/f1-light.png` (ignored by Git).
- The browser runner emitted a harmless Node warning because both `NO_COLOR` and `FORCE_COLOR` are present in the host environment. The browser tests still passed. No live backend, Gemini, or OpenAI requests were made. The Python backend suite was not rerun because backend code was not changed.
- `web/README.md` documents the setup, scripts, design-system preview, theme handling, proxy, architecture, and deferred work. This roadmap records completion only after the checks listed above passed.

## F2 completion record — 2026-12-11

- The web client uses the existing FastAPI bearer contract: `POST /api/v1/auth/login` accepts normalized email plus the unchanged password and returns `access_token`, `token_type`, and absolute `expires_at`; `GET /api/v1/auth/me` provides the trusted identity; `POST /api/v1/auth/logout` returns `204` and revokes every account token by incrementing `token_version`. The frontend does not assume refresh tokens or cookies.
- `web/src/api/generated/` was generated from isolated DEMO-mode FastAPI OpenAPI using `@hey-api/openapi-ts` `0.90.10`; the reproducible generation and drift commands passed. The runtime account adapter narrows the OpenAPI `role: string` to `CUSTOMER`, `APPROVER`, or `ADMIN` and validates identity fields. OpenAPI's missing runtime error schemas remain documented in `API_CONTRACTS.md`.
- The API client restricts requests to same-origin `/api/...`, keeps bearer tokens in memory, normalizes errors without exposing raw response bodies, supports abort/cancellation and endpoint-specific timeouts, and does not retry mutations. Auth state handles `/me` confirmation, expiry timers plus focus/visibility rechecks, stale responses, concurrent `401`s, cancellation, account changes, and local logout even when revocation cannot be confirmed. Session-specific query keys are cleared on auth transitions.
- Login, authenticated landing, safe return paths, and a development-only approver boundary were implemented using F1 components. Role boundaries are presentation controls; FastAPI remains authoritative. Browser refresh returns to login. No F3 shell or business workflows were added.
- Final frontend verification in a clean isolated copy of the exact `web/` source: `npm ci` passed; lint, typecheck, `npm run test` (50 tests across 7 files), coverage (87.91% statements, 77.80% branches, 90.84% functions, 91.89% lines), build, `npm run test:e2e` (12 Chromium tests), formatting, `npm ls --depth=0`, OpenAPI generation/drift, runtime dependency audit, production fixture scan, and whitespace checks passed. One E2E browser flow exercised real FastAPI login, profile retrieval, logout, and subsequent `401` token revocation against a migrated disposable SQLite database. Temporary servers and database files were removed after the suite.
- Workstation note: `npm ci` against the shared `web/node_modules` was blocked because the already-running Vite process on port 5173 held the Windows Lightning CSS native file open. That process was left running; the same source and lockfile passed `npm ci` and all frontend checks in the isolated verification copy. The full npm audit reports one moderate finding in the development-only OpenAPI generator; `npm audit --omit=dev` reports zero vulnerabilities.
- Login screenshots were inspected in both themes and are retained as ignored artifacts at `web/test-results/f2-login-dark.png` and `web/test-results/f2-login-light.png`. Accessibility checks cover keyboard focus, labels, errors, password visibility, touch target size, reduced motion, and 375/768/1024/1440/1920px layouts. The complete Python backend suite was not rerun; no backend code changed. No persistent database, FAISS index, Gemini/OpenAI provider, Streamlit application, Docker, or CI configuration was changed.
