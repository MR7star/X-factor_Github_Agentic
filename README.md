# X-Factor

X-Factor is an autonomous enterprise resolution agent for customer order, inventory and payment issues. It brings investigation, policy retrieval, controlled enterprise tools, human approval and independent verification into one role-aware application. The React workspace is the primary frontend; FastAPI owns every business decision and data access check.

Customer support issues often cross several systems. A replacement needs an eligible order, policy support, available stock and approval before inventory changes. X-Factor records those steps and exposes the result to the customer, assigned approver and administrator. Financial actions in this repository are **simulated database operations**, not payment settlement.

## What it does

- Customer resolution requests run through a bounded LangGraph workflow. DEMO mode uses deterministic reasoning; LIVE mode can select OpenAI or Gemini when separately configured and verified.
- Policy ingestion stores source documents and embeddings in SQLite, then publishes a compatibility-checked FAISS index. Retrieval is evidence for the agent, never an authorization grant.
- Enterprise tools read scoped records and propose replacement reservations or simulated refunds. The server validates identity, ownership, arguments, current state and approval payloads.
- Human approval pauses a sensitive operation. An assigned approver or administrator decides; the owning customer explicitly resumes. Approval alone does not execute or verify an operation.
- SQLite persists executions, checkpoints, leases, idempotency keys, audit events and independent verification attempts. Recovery avoids replaying committed effects under the tested single-node behavior.
- React provides customer, approver and administrator dashboards, resource explorers, Execution History, Human Approval Center, Verification Center, Audit Center, Settings and Help.

## Architecture

```mermaid
flowchart LR
    Browser[Browser] --> Nginx[React assets and same-origin proxy]
    Nginx --> API[FastAPI]
    API --> DB[(SQLite)]
    API --> Agent[LangGraph]
    Agent --> Tools[Enterprise tools]
    Agent --> RAG[Policy retrieval]
    RAG --> DB
    RAG --> FAISS[(FAISS index)]
    Agent --> Provider[DEMO or configured LIVE provider]
```

Only the React proxy is published to the host by Compose. The backend, database volume and policy index volume remain on the application network. See [architecture](docs/ARCHITECTURE.md) and [deployment](docs/DEPLOYMENT.md).

## Repository

| Path | Purpose |
| --- | --- |
| `backend/app/` | FastAPI, agent, enterprise services, authorization, policy and audit |
| `backend/seed_demo.py`, `backend/policy_ingest.py` | Fictional data and explicit policy ingestion |
| `alembic/` | Database migrations |
| `web/` | React application and browser tests |
| `docker/`, `Dockerfile.*`, `compose.yaml` | Local release packaging and proxy |
| `agent/`, `tools/`, `main.py` | Preserved original hackathon CLI |
| `frontend/`, `app.py` | Deprecated Streamlit interface retained for legacy tests |

## Prerequisites

For Compose: Docker Desktop with a running Linux container engine and Docker Compose. For local development: Python 3.12, Node.js 22.22 or newer, npm and a Chromium browser for Playwright. F12 built and exercised both containers in an isolated local Compose project; this does not establish internet-facing production readiness.

## Quick start: local DEMO with Compose

From the repository root in PowerShell, supply a unique secret in your current session and use a distinct Compose project name. Do not place passwords or provider keys in this repository.

```powershell
$env:AUTH_SIGNING_KEY = (python -c "import secrets; print(secrets.token_urlsafe(48))")
$env:EXECUTION_MODE = "DEMO"
docker compose -p xfactor-demo build
docker compose -p xfactor-demo up -d
docker compose -p xfactor-demo ps
```

The backend startup applies Alembic migrations, inserts missing fictional enterprise records and initializes a **fresh** DEMO policy index with fake embeddings. A restart validates an existing index; it refuses to overwrite an incomplete, stale or incompatible one. Startup never creates login accounts. Provision them interactively after the backend is healthy:

```powershell
$customerIds = (docker compose -p xfactor-demo exec -T backend python -c "from backend.seed_demo import DEMO_CUSTOMER_IDS; print(*DEMO_CUSTOMER_IDS)") -split '\s+'
$riverId, $averyId = $customerIds[0], $customerIds[1]
docker compose -p xfactor-demo exec backend python -m backend.provision_account --email river@example.test --role CUSTOMER --customer-id $riverId
docker compose -p xfactor-demo exec backend python -m backend.provision_account --email avery@example.test --role CUSTOMER --customer-id $averyId
docker compose -p xfactor-demo exec backend python -m backend.provision_account --email reviewer@example.test --role APPROVER --scope-customer-id $riverId --scope-customer-id $averyId
docker compose -p xfactor-demo exec backend python -m backend.provision_account --email admin@example.test --role ADMIN
```

The provisioner prompts for passwords without echoing them. The example identities are local fictional accounts, never production credentials. Open `http://127.0.0.1:8080`, then check `http://127.0.0.1:8080/health` and `/health/ready`. The host port can be changed with `WEB_PORT`. For an isolated release verification use a different project name and never attach an existing development volume. See [deployment](docs/DEPLOYMENT.md) for initialization, logs, shutdown and recovery.

## Local development

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --require-hashes -r requirements.lock
python -m pip install --no-deps -e .
npm --prefix web ci
$env:EXECUTION_MODE = "DEMO"
$env:AUTH_SIGNING_KEY = (python -c "import secrets; print(secrets.token_urlsafe(48))")
python -m alembic upgrade head
python -m backend.seed_demo
python -m backend.policy_ingest --provider fake
```

Run `uvicorn backend.app.main:app --reload --port 8000` and `npm --prefix web run dev` in separate terminals. The Vite development proxy serves same-origin `/api` and `/health` requests. For the original CLI, run `python main.py`; it is independent of the React application.

## Demonstration

Sign in as River, submit `A damaged product needs replacement on DEMO-ORDER-REPLACE.`, and inspect the paused execution. Sign in as the assigned reviewer, inspect and approve its exact recorded operation, then sign back in as River and explicitly resume. Confirm the replacement, inventory change, independent verification attempt, Execution History and Audit Center. The separate `DEMO-ORDER-OOS` scenario can follow the simulated refund path. Follow the [demonstration guide](docs/DEMO_GUIDE.md); policy and approval rules still determine actual outcomes.

## DEMO and optional LIVE configuration

DEMO uses fictional records, fake embeddings and deterministic reasoning without an external AI key. LIVE requires a selected reasoning and embedding provider, valid credentials, a compatible separately initialized index and additional operational review. OpenAI and Gemini support are implemented, but genuine provider connectivity was **not** verified in F12. Neither mode performs real payment settlement. Use [`.env.example`](.env.example) and the [deployment guide](docs/DEPLOYMENT.md) for supported server variables. Keep credentials out of browser assets and Git.

## Testing and security

The latest complete pre-F12 baseline was **262 backend tests**, **251 frontend unit tests** and **78 browser cases** across two serial shards. F12 additionally verified a packaged DEMO replacement through React and Compose with persisted inventory, verification and audit evidence; see [testing](docs/TESTING.md) and [deployment](docs/DEPLOYMENT.md). The application enforces server-side role scope, exact monetary storage and explicit approval. The proxy adds browser security headers, but local HTTP is not TLS. SQLite concurrency, in-process login throttling, prompt injection resistance, production monitoring, backup/restore and formal accessibility assessment need further validation. See [security assessment](docs/SECURITY_ASSESSMENT.md).

Streamlit remains only as deprecated legacy code because existing backend tests still exercise it. It is absent from the primary Compose runtime and the project’s core runtime dependency list. Future work may remove it after those tests are migrated; no new implementation stage is included here.
