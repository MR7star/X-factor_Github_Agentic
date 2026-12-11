# Proposed React Frontend Architecture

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

## API integration and state

### Transport

- Configure only public `VITE_API_BASE_URL` (or prefer relative `/api`); never put Gemini/OpenAI keys, signing keys, DB paths, or server-only provider config in Vite variables.
- Use `fetch` with JSON headers, bearer auth, `AbortSignal`, and centralized parsing for success, empty 204, FastAPI `detail`, custom `{error:{...}}`, and network failures.
- Normalize errors into safe categories: authentication expired, permission denied, not found, validation, conflict/unknown mutation result, service unavailable, and offline/network failure. Preserve safe server message/code; never show exception text or credentials.
- Pass cancellation signals when components unmount or search input changes. Do not abort an action after it may have been committed without acknowledging the uncertain result.
- Validate boundary data with generated or hand-maintained TypeScript types and runtime checks for critical enums/shape drift. Unknown status values must remain renderable.

### Authentication state

Current contract is a stateless access JWT in an `Authorization` header; login returns an expiry, `/auth/me` confirms current account, logout increments a server-side token version. Use a React memory-only auth context, hydrate it from login, and clear it on 401/logout. A full browser refresh will require login again because no refresh/session endpoint exists. Do not persist the token in local/session storage, IndexedDB, URL, or logs. An HttpOnly cookie is a separate backend/security proposal, not an assumed frontend behavior.

On `401`, clear in-memory auth, cancel/clear user-scoped queries, and route once to login with a safe return URL. On `403`, show an access-denied state without repeatedly retrying or implying the client can override the decision. Never cache one user's resource data for another user after logout/account switch.

### TanStack Query and local state

Use TanStack Query for server state. Keep form drafts, dialog state, current selection, theme, and sidebar state local. Stable query-key convention:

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

Generate TypeScript from the OpenAPI document if an automated generated diff can be reviewed and the route response shapes are sufficiently typed. Today many response dictionaries are untyped in OpenAPI. Initial F2 should use manually maintained endpoint types matching [API_CONTRACTS.md](API_CONTRACTS.md), with contract tests against the generated schema; do not blindly trust `any` schemas. Migrate to generated types after named response models stabilize.

### Duplicate submission and mutation handling

Generate one `Idempotency-Key` per logical execution submission and reuse it for exact retries of that exact request. Do not mint a new key after network timeout until checking the first result. The backend returns `200` with `Idempotency-Replayed:true` for an identical replay and `409` if the same key is paired with another body. Approval, resume, and cancel currently lack idempotency headers; disable controls while pending and refetch authoritative records after timeout before any user-confirmed retry.

## Authentication deployment options

| Option | Compatibility | Security and trade-off | F0 recommendation |
|---|---|---|---|
| In-memory bearer token | Directly matches login and `HTTPBearer` routes | JS-accessible, so XSS can use token until expiry/revoke; refresh clears session and requires sign-in | Use for first integration, strict CSP/output escaping/dependency hygiene, short configured expiry, no persistent storage |
| Session/local storage bearer token | Works with current API | Persistent JS-readable secret widens XSS theft window and survives tabs/reloads; localStorage is especially durable | Reject for default design |
| HttpOnly Secure cookie + refresh/session | Better protection from direct JS token reads and enables refresh restoration | Requires backend set/clear cookie, token validation from cookie, CSRF protection, `SameSite` policy, origin allowlist, credential CORS if cross-origin, session lifecycle and tests | Consider only as a separately approved backend change; same-origin reverse proxy preferred |

JWT expiry is checked on every request; logout increments `token_version`, revoking all current user tokens. Disabled accounts are rejected on request. Login throttling is process-local, so production edge rate limiting should complement it if deployment is multi-worker.

## Same-origin, CORS, and deployment

There is no current CORS middleware. For Vite development, configure a proxy such as `/api` and `/health` to `http://127.0.0.1:8000`; browser calls stay same-origin and Vite forwards Authorization headers. For production, serve the static Vite build and reverse-proxy `/api` and `/health` to FastAPI under one HTTPS origin. Keep FastAPI private; never use Docker hostname `backend` as the browser's base URL. If separate origins become unavoidable, separately configure explicit production origins, methods/headers including `Authorization`, `Content-Type`, and `Idempotency-Key`, and decide credential behavior. Bearer-only CORS does not need cookies; cookie auth would require `allow_credentials` plus CSRF/origin checks.

Use HTTPS in production; terminate TLS at a trusted proxy, set secure headers/CSP, do not expose secrets in static assets, and ensure proxy logs redact authorization headers and request bodies. FastAPI owns database, FAISS index, and provider secrets. Static frontend receives only public API base URL and display-safe runtime data.

Docker migration proposal: build frontend in a Node builder stage, copy static output into an unprivileged static web server/reverse proxy, proxy API to preserved FastAPI service, persist SQLite and FAISS volumes separately, use `/health/ready` for backend readiness and static health for web, preserve non-root execution, and make startup ordering readiness-based. The present `Dockerfile.frontend` is Python Streamlit and must remain until parity gates pass. Docker and CI are planned; their actual runtime status is not verified here.
