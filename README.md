# X-Factor — Autonomous Enterprise Resolution Agent

X-Factor is a Python application that helps customer support teams resolve routine order, inventory, payment, and refund questions. A bounded agent can gather enterprise facts, search versioned policy, request trusted human approval for a simulated mutation, resume from a persisted checkpoint, and independently verify the recorded outcome.

> **Demonstration project:** refund and replacement operations update a local simulated ledger and inventory. The application does not move money, ship goods, or provide production-scale service guarantees.

## The problem

Support agents often need to combine customer and order records with policy guidance, approval workflows, and proof that an action actually completed. X-Factor demonstrates these boundaries in one inspectable application with durable execution history.

## Capabilities

- FastAPI API with bearer authentication and `CUSTOMER`, `APPROVER`, and `ADMIN` roles.
- Streamlit dashboard that communicates with the API over HTTP.
- LangGraph workflow with bounded iterations, tool calls, retries, and execution time.
- Allowlisted enterprise read tools and narrowly scoped simulated refund/replacement tools.
- Versioned policy ingestion and FAISS retrieval with stale/corrupt index detection.
- Human approval bound to an immutable operation payload and policy references.
- SQLite checkpoints, idempotency keys, recovery leases, and append-only audit events.
- Independent verification against persisted payment, refund, inventory, and replacement rows.
- Original hackathon command-line demonstration preserved as `python main.py`.

## Architecture

```mermaid
flowchart LR
    User[Customer or approver] --> UI[Streamlit dashboard]
    UI -->|HTTP bearer token| API[FastAPI application]
    API --> Auth[Authentication and scope checks]
    API --> Agent[Bounded LangGraph execution]
    Agent --> Model[Demo provider or OpenAI provider]
    Agent --> Tools[Allowlisted enterprise tools]
    Agent --> Policy[Policy search service]
    Policy --> FAISS[Local FAISS index]
    Policy --> DB[(SQLite: documents and embeddings)]
    Tools --> Services[Order, payment, inventory services]
    Services --> DB
    Agent --> Approval[Trusted approval service]
    Approval --> DB
    Agent --> Verify[Independent verification]
    Verify --> DB
    API --> Audit[Audit and verification queries]
    Audit --> DB
```

The browser-facing application never opens the SQLite database. FastAPI builds trusted customer and approver contexts from the authenticated account; model output cannot set account identity, role, approval, or customer scope. See [Architecture](docs/ARCHITECTURE.md) for component responsibilities and the database relationship diagram.

## Agent workflow

1. Validate the request and trusted customer context.
2. Ask the configured provider for a decision using the allowlisted tool schemas.
3. Validate each proposed call and enforce tool, time, iteration, and retry limits.
4. For mutations, check machine-enforced eligibility and require applicable policy evidence.
5. Persist an exact approval request; an authorized approver approves or rejects it.
6. Resume through a lease, execute with a transaction and idempotency key, then verify in an independent database session.
7. Persist the final state and audit timeline. Missing or contradictory evidence does not produce a verified success.

Retrieved policy is reference evidence, not authority. Prompt injection defenses reduce risk; they do not establish comprehensive prompt-injection immunity.

## Technology

Python 3.12, FastAPI, Pydantic 2, SQLAlchemy 2, Alembic, SQLite, LangGraph, OpenAI SDK, FAISS CPU, Streamlit, Pytest, and pytest-cov.

## Repository map

```text
backend/app/api/        HTTP routes, request schemas, authentication boundary
backend/app/agent/      Agent graph, provider adapters, durable execution and approval
backend/app/tools/      Allowlisted enterprise tool catalog
backend/app/services/   Transactional order, payment, inventory and replacement services
backend/app/policy/     Policy parsing, embeddings, ingestion and FAISS search
backend/app/verification/ Independent persisted-outcome checks
backend/app/audit/      Sanitized append-only event history
backend/app/models/     SQLAlchemy entities and constraints
frontend/               Streamlit pages and HTTP-only API client
alembic/                Database migrations
backend/tests/          Isolated SQLite unit, integration and application tests
docs/                   Architecture, API, security, deployment, demo and test guides
main.py                 Original standalone hackathon CLI
```

## Persistence

The default local URL is `sqlite:///./data/xfactor.db`. SQLAlchemy enables SQLite foreign keys for every connection. Money is stored as integer minor units and converted through `Decimal`; timestamps are UTC. Alembic is the schema source of truth; the application does not call `metadata.create_all()` to install its schema.

The core business graph is `Customer → Order → OrderItem → Product`, with `Order → Payment → Refund`, and `Product + Warehouse → Inventory`. Durable executions own approvals, audit events, and verification results. See the [ER diagram](docs/ARCHITECTURE.md#database-relationships).

## Enterprise tools

The model can propose these validated tools: `get_customer_details`, `get_customer_orders`, `get_order_details`, `get_order_status`, `get_order_payments`, `check_inventory`, `get_payment_details`, `get_refundable_amount`, `search_enterprise_policy`, `process_refund`, and `process_replacement`. Customer identity is injected by the API. The mutation tools require trusted approval and server-side eligibility checks. Internal inventory reserve/release helpers are not exposed to the model. Full API/tool details are in [API reference](docs/API.md).

## Policy intelligence

Markdown and text policies are parsed into versioned chunks, embedded in batches, stored with source metadata in SQLite, and published to an atomic FAISS index generation. Retrieval validates the index checksum, embedding model, chunk mapping, and source fingerprint before returning evidence. The deterministic fake embedding provider is for tests and demonstrations only. Live mode does not silently substitute it when an OpenAI provider or index is missing.

## Approvals, recovery, verification, and audit

An approval binds an execution, customer, operation, resource, quantity or amount, evidence references, and payload hash. Approval is single-use and does not itself execute the operation. Resume leases prevent two workers from claiming one checkpoint at once. Database transactions and business idempotency keys prevent duplicate refunds and replacement reservations on retries. Independent checks query persisted records after a mutation. Audit events use per-execution sequence numbers and omit request prompts, credentials, and raw provider reasoning.

## Authentication and permissions

Passwords use Argon2id. The API issues short-lived HS256 JWTs with required issuer, audience, subject, issued-at, expiry, and account token-version claims. Protected routes reload the active account and compare its token version. Logout increments that version, invalidating all existing sessions for the account. Login failures are throttled by client address and a hashed normalized account identifier. Customer records and approver assignments constrain data access; an approver cannot decide their own execution.

Login throttling is process-local and therefore only appropriate for a single application process. Token invalidation uses a per-user version and is also account-wide. See the [security model and limitations](docs/SECURITY.md).

## API overview

| Area | Routes |
|---|---|
| Health | `GET /health`, `GET /health/ready` |
| Authentication | `POST /api/v1/auth/login`, `GET /api/v1/auth/me`, `POST /api/v1/auth/logout` |
| Executions | `POST /api/v1/executions`, `GET /api/v1/executions`, `GET /api/v1/executions/{id}`, `POST /api/v1/executions/{id}/resume`, `POST /api/v1/executions/{id}/cancel` |
| Approvals | `GET /api/v1/approvals`, `GET /api/v1/approvals/{id}`, `POST /api/v1/approvals/{id}/approve`, `POST /api/v1/approvals/{id}/reject` |
| Enterprise data | `/api/v1/resources/*` |
| Policy | `/api/v1/policy/readiness`, `/documents`, `/search` |
| Audit and verification | `GET /api/v1/audit/executions/{id}`, `GET /api/v1/verification/executions/{id}` |
| Dashboard | `GET /api/v1/dashboard/summary` |

Protected routes require `Authorization: Bearer <token>`. `POST /api/v1/executions` accepts `Idempotency-Key`; replaying the same request returns the original execution, while reusing the key for different content returns `409`. See [API usage examples](docs/API.md).

## Local setup

Use Python 3.12 and run commands from the repository root. The editable install config is explicit about the intended packages (including the legacy CLI modules).

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install --require-hashes -r requirements.lock
python -m pip install --no-deps -e .
Copy-Item .env.example .env
$env:EXECUTION_MODE = "DEMO"
$env:AUTH_SIGNING_KEY = (python -c "import secrets; print(secrets.token_urlsafe(48))")
python -m alembic upgrade head
python -m backend.seed_demo
python -m backend.policy_ingest --provider fake
```

Provision a customer and an approver using fictional seeded customer IDs. Provisioning prompts without echoing passwords when `--password` is omitted:

```powershell
$riverId = python -c "from backend.seed_demo import DEMO_CUSTOMER_IDS; print(DEMO_CUSTOMER_IDS[0])"
$averyId = python -c "from backend.seed_demo import DEMO_CUSTOMER_IDS; print(DEMO_CUSTOMER_IDS[1])"
python -m backend.provision_account --email river@example.test --role CUSTOMER --customer-id $riverId
python -m backend.provision_account --email reviewer@example.test --role APPROVER --scope-customer-id $riverId --scope-customer-id $averyId
```

Start the backend and dashboard in separate terminals, with the same database, signing key, and execution mode:

```powershell
uvicorn backend.app.main:app --reload --port 8000
```

```powershell
$env:API_BASE_URL = "http://127.0.0.1:8000"
streamlit run app.py
```

Open `http://localhost:8501`. Never commit `.env`, generated keys, account passwords, or real customer data.

## Docker Compose

Set a unique secret in the environment; Compose has no default password or privileged account:

```powershell
$env:AUTH_SIGNING_KEY = (python -c "import secrets; print(secrets.token_urlsafe(48))")
$env:EXECUTION_MODE = "DEMO"
docker compose build
docker compose up -d
docker compose exec backend python -m alembic upgrade head
docker compose exec backend python -m backend.seed_demo
docker compose exec backend python -m backend.policy_ingest --provider fake
```

Provision accounts interactively inside the backend container; replace the placeholder IDs with the seeded UUIDs printed by the helper commands in [deployment guide](docs/DEPLOYMENT.md):

```powershell
docker compose exec backend python -m backend.provision_account --email river@example.test --role CUSTOMER --customer-id <customer-uuid>
docker compose exec backend python -m backend.provision_account --email reviewer@example.test --role APPROVER --scope-customer-id <customer-uuid>
```

The UI is published only on `127.0.0.1:8501`; the backend is reachable on the Compose network and has no published host port. SQLite and FAISS data use named persistent volumes. See [deployment and troubleshooting](docs/DEPLOYMENT.md).

## Demo and live modes

`EXECUTION_MODE=DEMO` selects deterministic reasoning and fake embeddings. In `LIVE`, `AI_PROVIDER` and `EMBEDDING_PROVIDER` independently select OpenAI or Gemini. Gemini uses the official `google-genai` SDK, manual tool calls, and configurable `GEMINI_MODEL`/`GEMINI_EMBEDDING_MODEL`. Verified defaults are `gemini-4-hydrogen` and `gemini-embedding-001` at 768 dimensions. See [Gemini setup](docs/DEPLOYMENT.md#gemini-configuration).

For Gemini, use a separate `DATABASE_URL=sqlite:///./data/xfactor-gemini.db` and `POLICY_INDEX_DIRECTORY=./data/policy-index-gemini`, then run `python -m backend.policy_ingest --provider gemini`. Ingestion/rebuild reject incompatible embedding spaces. No automatic ingestion occurs at startup.

No live OpenAI or Gemini requests were made during this integration. Mocked tests verify the Gemini adapter; genuine live connectivity remains pending an explicitly approved smoke run. The smoke command requires `--confirm-live`, enforces call/input budgets, and uses temporary fictional data. Google documents different data handling for Gemini Free-tier use; Free-tier content may be used to improve its products. Both modes mutate only the simulated enterprise database.

## End-to-end demonstration

With the local setup complete, sign in as the customer. In the resolution workspace, request a replacement for `DEMO-ORDER-REPLACE`; the run should pause for trusted approval. Sign out, sign in as the assigned approver, and decide the request. Sign back in as the customer, resume the approved operation, then open Verification & audit. Confirm the operation is completed, the independent result is verified, and the audit includes the approval, operation, and verification events. The `DEMO-ORDER-OOS` scenario exercises a separate refund approval path.

## Tests and coverage

Run the complete suite and a backend coverage report:

```powershell
python -m pytest
python -m pytest --cov=backend.app --cov-report=term-missing --cov-report=html --cov-report=xml
```

The suite uses temporary SQLite databases and fake providers; it does not require OpenAI credentials or write to the configured development database. The verified Stage 9 run completed **178 tests with 89% backend application coverage**. See the [testing guide](docs/TESTING.md) for interpretation and the [release audit](docs/PROJECT_AUDIT.md) for measured timings and remaining unverified checks.

## Security considerations

Set `AUTH_SIGNING_KEY` to a unique random value of at least 32 characters. Production mode refuses a missing key; recognized placeholders and test-only key strings are rejected outside `APP_ENV=test`. Bind the Streamlit frontend to a trusted network and place a TLS-terminating reverse proxy in front of public deployments. The built-in login limiter and SQLite are single-node mechanisms. Do not treat retrieved policy text or model decisions as authorization. Review [trust boundaries](docs/SECURITY.md) before deployment.

## Known limitations

- SQLite serializes writers; this design is for local and single-node demonstrations, not multi-host production traffic.
- Login rate limiting is in memory per process; multiple workers do not share counters.
- Bearer tokens are stateless; logout/account invalidation increments the account-wide token version. There is no per-device session list or refresh-token flow.
- Agent runs are synchronous from the API request; long provider latency occupies a request worker.
- Simulated refund and inventory records do not integrate with real payment or shipping systems.
- No live OpenAI smoke test was possible without configured credentials.
- Docker is not installed in the current development environment; image and runtime validation remain pending. The CI workflow builds both images on GitHub-hosted runners.
- Local benchmark measurements are for one machine and fake providers only; they are not production performance claims.

## Future improvements

Replace SQLite with a server database only when deployment scale requires it; add a shared job worker and distributed rate limiter; add managed secrets and session controls; test a live AI path under explicit cost limits; and deploy behind monitored TLS infrastructure. Any database change should retain tenant scopes, exact integer money, audit integrity, idempotency, and approval consumption boundaries.

## Legacy command-line demo

The original standalone example remains independent of the current authenticated FastAPI/Streamlit application:

```powershell
python main.py
```

It runs its original six-step mocked out-of-stock and refund-fallback demonstration.
