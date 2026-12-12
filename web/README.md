# X-Factor Web Client

React client for the X-Factor Enterprise Resolution Platform. The existing Python `frontend/` and Streamlit application remain available; this client is being introduced in stages without changing the backend.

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

The auth client uses the generated login request/response and `/me` response schemas. FastAPI currently describes `UserResponse.role` as a general string, while the database constrains roles to `CUSTOMER`, `APPROVER`, and `ADMIN`; the client validates that allowlist at the account boundary. Several endpoints return untyped dictionaries, and runtime `401`/`403`/`429` responses are not represented in OpenAPI. The transport normalizes those HTTP statuses separately; see [API contracts](../docs/frontend/API_CONTRACTS.md).

## Authentication and routes

F2 connects `POST /api/v1/auth/login`, `GET /api/v1/auth/me`, and `POST /api/v1/auth/logout`. Bearer tokens exist only in JavaScript memory. Browser refresh requires signing in again; there are no cookies, refresh tokens, or local/session-storage credentials. The profile and role come from `/me`. Role guards only control what the UI presents; FastAPI remains authoritative.

The API client only accepts same-origin `/api/...` paths, attaches a bearer token only to those paths, supports cancellation and endpoint-specific timeouts, and never retries mutations. Login and logout use explicit timeout values; future long-running agent requests will not inherit a global timeout. Logging and telemetry do not receive credentials or raw response bodies. On logout the browser session and query cache are cleared immediately; if the service cannot confirm revocation, the login screen reports that limitation.

Authenticated query keys include a unique session ID. Queries are cancelled and the in-memory TanStack Query cache is cleared on logout, expiry, unauthorized responses, or session replacement. No query-persistence adapter is installed.

The development-only `__auth-role-boundary` preview requires a real backend-confirmed approver role and performs no actions. Like `__design-system`, Vite removes it from the production bundle. There is no development authentication bypass and no test account or password in the application.

## Design, tests, and quality checks

The authenticated shell wraps Overview and Account details. It provides a collapsible desktop sidebar, a tablet and mobile navigation drawer, route breadcrumbs, theme selection, and an account menu. The Overview shows the verified session identity and previews planned tools appropriate for the role returned by `/me`. Planned features are informational and have no route or API wiring.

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

Most Playwright UI flows mock authentication. The FastAPI integration runs in a temporary working directory with a migrated SQLite database and DEMO providers. Vite and FastAPI bind ephemeral loopback ports. The test verifies a per-run backend identity through Vite before entering credentials, and Vite checks the same identity before forwarding API traffic. The integration exercises real login, `/me`, and token revocation. Teardown stops both servers and removes the temporary files.

Chromium captures are saved in the Git-ignored `test-results/f3.1/` directory. If needed, install Chromium with `npx playwright install chromium`.

The F3.1 runtime dependency audit reported zero vulnerabilities. The full audit still reports one moderate advisory (`GHSA-hhx9-57xq-r5rw`) for the development-only `@hey-api/openapi-ts@0.90.10`. Contract generation uses the local FastAPI schema and generates types only.

## Security limits and deferred work

Memory-only tokens are readable to same-origin JavaScript and can be used during an XSS event. Production HTTPS, CSP, secure headers, and reverse-proxy log redaction remain deployment security work. Formal assistive technology review remains pending. Detailed role navigation, dashboards, customer data pages, policies, agent operations, approvals, verification, audit, streaming, and deployment migration belong to later stages.
