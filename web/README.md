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

The login and authenticated foundation landing use the F1 design tokens, light/dark themes, visible focus, semantic labels, and reduced-motion-compatible styles. This stage does not add a sidebar, metrics, business pages, or operations.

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

Most Playwright UI flows use deterministic mocked authentication responses and do not contact a database or external services. The same browser suite also runs one integration flow against FastAPI: Playwright setup migrates a disposable SQLite database, creates a randomized temporary account, and starts FastAPI plus Vite with an explicit loopback proxy target. The integration checks real login, `/me`, and account-wide token revocation. Teardown stops both servers and removes the temporary database; no persistent database, Gemini, OpenAI, or other external service is used. If needed, install Chromium with `npx playwright install chromium`.

## Security limits and deferred work

Memory-only tokens reduce persistence but remain readable to same-origin JavaScript and can be used during an XSS event. Production HTTPS, CSP, secure headers, and reverse-proxy log redaction remain deployment/security-hardening work. There is no formal screen-reader certification. The shell, customer data pages, policies, agent operations, approvals, verification/audit pages, streaming, and deployment migration belong to later stages. The Streamlit interface, Python dependencies, database, FAISS indexes, Docker, and CI remain unchanged.
