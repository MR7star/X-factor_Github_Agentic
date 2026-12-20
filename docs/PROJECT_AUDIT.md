# X-Factor Project Audit and Engineering Foundation

> **Audit Scope:** Repository inspection, defect/risk analysis, target modular-monolith architecture, engineering conventions, and Stage 1–9 implementation roadmap.  
> **Runtime Status:** Existing hackathon prototype preserved untouched (`python main.py` verified under Python 3.12.5).

Sections 1–4 record the original Stage 0 prototype audit. Sections 11–14 describe the implemented backend.

---

## 1. Existing Architecture

### Verified Repository Inventory

| Path | Size | Role / Actual State |
| --- | --- | --- |
| `main.py` | 448 B | CLI entry point; instantiates `CustomerResolutionAgent(order_id="ORD-9921")` and prints summary. |
| `app.py` | 1,538 B | Streamlit UI dashboard; collects `order_id` and `issue_desc`, runs `CustomerResolutionAgent`, renders step history. |
| `agent/__init__.py` | 0 B | Empty package marker. |
| `agent/controller.py` | 2,651 B | `CustomerResolutionAgent` class with hardcoded sequential + single-fallback `run()` loop. |
| `agent/state.py` | 0 B | Empty file; no state schema or dataclass/TypedDict/Pydantic model defined. |
| `tools/enterprise_db.py` | 1,639 B | In-memory dictionaries (`MOCK_ORDERS`, `MOCK_INVENTORY`, `MOCK_CUSTOMER_ACCOUNTS`) and 4 CRUD/action functions. |
| `tools/policy_rules.py` | 483 B | `query_policy_rag(topic)` static dictionary lookup with 3 hardcoded policy strings. |
| `tools/verification.py` | 626 B | `verify_resolution(order_id, expected_action)` post-action check against `MOCK_ORDERS` and `MOCK_CUSTOMER_ACCOUNTS`. |
| `requirements.txt` | 41 B | Declares `openai>=1.0.0`, `pydantic>=2.0`, `python-dotenv`. |
| `README.md` | 8,344 B | Hackathon documentation describing a ReAct + Policy RAG architecture. |
| `image-1400x390.png` | 142,320 B | Banner image asset; unreferenced in `README.md` and code. |
| `venv/` | — | Local Python 3.12.5 virtual environment. |

**Notable Structural Observations:**
- `tools/__init__.py` is **absent** (relies on PEP 420 implicit namespace package), despite `README.md` listing it.
- No `tests/` directory, `.gitignore`, `.env.example`, or configuration module exists.

### Component Coupling

```text
main.py / app.py
       │
       ▼
agent/controller.py (CustomerResolutionAgent)
  ├──► tools/enterprise_db.py (get_order_details, check_inventory [unused], execute_replacement, execute_refund)
  ├──► tools/policy_rules.py  (query_policy_rag)
  └──► tools/verification.py  (verify_resolution ──► reads MOCK_ORDERS, MOCK_CUSTOMER_ACCOUNTS)
```

There is no separation between UI, orchestration, business services, and data access. `CustomerResolutionAgent` directly mutates and inspects global module-level dictionaries through `tools/*`.

---

## 2. Current Execution Flow

Running `python main.py` (verified in `venv`, Python 3.12.5) executes the following deterministic sequence for `ORD-9921`:

1. **Initialize State (`agent/controller.py`):** Sets `status = "IN_PROGRESS"`, empty `history = []`, and a static string `current_plan`.
2. **Step 1 — Fetch Order (`1_fetch_order_info`):** Calls `get_order_details("ORD-9921")` → returns `ITEM-55` (`Wireless Headphones`, `$120.0`, `status: "DELIVERED"`, `return_eligible: True`).
3. **Step 2 — Policy Lookup (`2_check_policy`):** Calls `query_policy_rag("replacement")` and logs the returned string. The string is not evaluated.
4. **Step 3 — Attempt Replacement (`3_attempt_replacement`):** Extracts `order_info["item_id"]` and calls `execute_replacement("ORD-9921", "ITEM-55")`. Internally calls `check_inventory("ITEM-55")`, which sees stock `0` and returns `{"status": "FAILED", "reason": "Replacement item ITEM-55 is OUT OF STOCK."}`.
5. **Step 4 — Hardcoded Fallback (`4_replanning_policy_check`, `5_execute_fallback_refund`):** On `status == "FAILED"`, calls `query_policy_rag("out_of_stock")`, logs it, then calls `execute_refund("ORD-9921", 120.0)`. `MOCK_CUSTOMER_ACCOUNTS["CUST-101"]["balance"]` increases to `120.0` and `MOCK_ORDERS["ORD-9921"]["status"]` becomes `"REFUNDED"`.
6. **Step 5 — Verification (`6_verify_final_outcome`):** Calls `verify_resolution("ORD-9921", expected_action="REFUND")`, which returns `verified: True`.
7. **Finalize:** Sets `self.state["status"] = "COMPLETED"` and returns `self.state`.

---

## 3. Confirmed Defects

All defects below were directly observed in the source files or runtime environment:

| # | Defect | Location | Observed Evidence & Impact |
| --- | --- | --- | --- |
| 1 | **Invalid order `KeyError` crash** | `tools/enterprise_db.py:23-24`, `agent/controller.py:39` | `get_order_details()` returns `{"error": "Order not found"}` for unknown IDs, but `controller.py` unconditionally accesses `order_info["item_id"]`, raising `KeyError`. |
| 2 | **Missing `streamlit` dependency** | `app.py:1`, `requirements.txt` | `app.py` imports `streamlit`, and `README.md` instructs `streamlit run app.py`, but `streamlit` is omitted from `requirements.txt` and not installed in `venv`. |
| 3 | **Unused declared dependencies** | `requirements.txt` | `openai`, `pydantic`, and `python-dotenv` are declared and installed in `venv`, but none are imported anywhere in the codebase. |
| 4 | **Empty `agent/state.py` & missing `tools/__init__.py`** | `agent/state.py`, `tools/` | `agent/state.py` is 0 bytes; state is an untyped `dict`. `tools/__init__.py` does not exist despite being documented in `README.md`. |
| 5 | **Replacement path never mutates state & always fails verification** | `tools/enterprise_db.py:32-39`, `tools/verification.py:4-14` | `execute_replacement()` neither updates order status nor decrements `MOCK_INVENTORY`. `verify_resolution()` only handles `expected_action == "REFUND"`, so `expected_action == "REPLACEMENT"` always returns `verified: False`. |
| 6 | **Unconditional `COMPLETED` status** | `agent/controller.py:60,67`, `app.py:26` | `self.state["status"]` is set to `"COMPLETED"` even if `execute_refund()` fails or `verify_resolution()` returns `verified: False`. `app.py` unconditionally renders `st.success("Workflow Complete!")`. |
| 7 | **Refund duplication / no idempotency** | `tools/enterprise_db.py:42-56` | `execute_refund()` does not check if `order["status"] == "REFUNDED"` or track refund records. Re-running for the same order repeatedly credits `balance`. Also lacks `amount > 0` and `cust_id` existence checks. |
| 8 | **Missing refund eligibility & limit enforcement** | `agent/controller.py`, `tools/enterprise_db.py` | `order["return_eligible"]`, `order["status"]`, and the `$500` `refund_limit` policy are never checked before issuing a refund. |
| 9 | **Unused policy results & ignored `issue_desc` UI input** | `agent/controller.py:35-36,48-49`, `app.py:13,19` | `query_policy_rag()` output is only logged, never parsed or reasoned over. `app.py` collects `issue_desc` from the sidebar selectbox but never passes it to `CustomerResolutionAgent`. |
| 10 | **Unused imports** | `app.py:2`, `agent/controller.py:4` | `json` in `app.py` and `check_inventory` in `agent/controller.py` are imported but never called. |
| 11 | **Documentation drift** | `README.md` | Claims an LLM/ReAct agent, Policy RAG engine, and `tools/__init__.py`; actual code is a deterministic `if/else` script with static dicts. |

---

## 4. Technical Debt & Potential Risks

1. **In-Memory Ephemeral State:** Global dicts (`MOCK_ORDERS`, `MOCK_INVENTORY`, `MOCK_CUSTOMER_ACCOUNTS`) reset on process restart, are unsafe under concurrent requests, and have no ACID transaction boundaries (partial writes between customer balance and order status).
2. **Non-Agentic Control Flow:** `CustomerResolutionAgent.run()` is a hardcoded two-branch script. It cannot handle multiple issue types (cancellations, wrong items, partial refunds), dynamic tool selection, or multi-step replanning.
3. **No Audit Trail or Persistence:** Execution steps exist only in `self.state["history"]` in memory; nothing is persisted for compliance, debugging, or replay.
4. **Security & Governance Gaps:**
   - No authentication, authorization, or API boundary.
   - No human-in-the-loop approval gate for sensitive or high-value actions (e.g., refunds exceeding policy limits).
   - No input validation schemas (Pydantic models) on inputs or tool outputs.
   - No `.gitignore` or `.env.example` to prevent accidental credential leaks when OpenAI and PostgreSQL are introduced.
5. **Testing & Observability Gaps:** Zero automated tests (`pytest` not configured), and observability relies on `print()` statements rather than structured logging.

---

## 5. Recommended Target Architecture

The backend follows a modular monolith design. Stage 2 runs on Python 3.12, FastAPI, Pydantic 2, SQLite, SQLAlchemy 2, Alembic, and Pytest. LangGraph, OpenAI integration, and FAISS are planned for later stages.

### Component Responsibilities & Boundaries

| Component | Responsibility | Strict Boundaries |
| --- | --- | --- |
| **1. Agent Core** (`app/agent/`) | LangGraph state graph, OpenAI tool-calling loop, dynamic replanning, human-in-the-loop interrupts, checkpointed execution state. | Calls **Enterprise Tools** and **Policy Intelligence**; never imports FastAPI, Streamlit, or raw SQLAlchemy sessions directly. |
| **2. Enterprise Tools** (`app/tools/`) | Typed, Pydantic-validated tool wrappers exposed to LangGraph (orders, customers, inventory, payments, refunds, returns). | Thin adapters over **Business Services**; no direct DB queries or HTTP/UI concerns. |
| **3. Business Services** (`app/services/`) | Core domain logic, idempotency checks, eligibility rules, state transitions, and transactional orchestration. | Operates on **Database Layer** repositories/UoW; independent of LLM prompts, LangGraph, FastAPI, and Streamlit. |
| **4. Policy Intelligence** (`app/policy/`) | Policy document ingestion, chunking, OpenAI embeddings, FAISS similarity search, and structured policy retrieval (RAG). | Read-only knowledge retrieval; does not mutate order/payment state. |
| **5. Verification Engine** (`app/verification/`) | Independent post-action auditing: validates DB state mutations, financial balances, inventory deltas, and audit logs before marking a case `COMPLETED`. | Read-only against domain tables + write-only to audit/verification tables; decoupled from **Agent Core** execution. |
| **6. Database Layer** (`backend/app/db/`, `backend/app/models/`) | SQLite, SQLAlchemy 2 models and synchronous sessions, explicit transactions, and Alembic migrations. | No business rules, LLM calls, or API routing. |
| **7. API Layer** (`app/api/`) | FastAPI routers, request/response Pydantic schemas, dependency injection, health checks, approval endpoints, error mapping. | Delegates to **Agent Core** / **Business Services**; contains no domain logic. |
| **8. Config & Shared Infra** (`app/core/`) | `pydantic-settings` configuration, structured logging, custom domain exceptions, correlation/trace IDs. | Imported across layers; zero dependencies on upper layers. |
| **9. Demonstration UI** (`ui/`) | Streamlit dashboard consuming the FastAPI backend to trigger cases, inspect LangGraph steps, and approve sensitive actions. | Communicates strictly via FastAPI HTTP endpoints; never imports `app/services/` or `app/db/` directly. |

### Capability Alignment

- **Multiple customer issues & tools:** LangGraph router + typed tool registry (`orders`, `customers`, `inventory`, `payments`, `refunds`, `returns`).
- **Dynamic replanning & failure recovery:** Graph conditional edges + structured tool error contracts + retry/idempotency keys.
- **Persistent state:** SQLite domain tables and planned execution checkpoints.
- **Policy-aware decisions:** FAISS retrieval injected into agent context and enforced in Business Services when the policy stage is implemented.
- **Human approval:** LangGraph interrupt / `AWAITING_APPROVAL` state + FastAPI approval endpoint + Streamlit action control.
- **Verified mutations & audit history:** Independent Verification Engine + immutable `execution_logs` / `audit_events` tables.

---

## 6. Proposed Directory Structure

```text
X-factor_Github_Agentic-main/
├── app/
│   ├── __init__.py
│   ├── main.py                  # FastAPI application factory & lifespan
│   ├── core/
│   │   ├── config.py            # pydantic-settings environment config
│   │   ├── logging.py           # Structured JSON/console logging
│   │   └── exceptions.py        # Domain & tool exception hierarchy
│   ├── db/
│   │   ├── base.py              # SQLAlchemy 2 DeclarativeBase
│   │   ├── session.py           # Engine & session factory
│   │   └── models/              # ORM models (Order, Customer, Inventory, Refund, AuditLog, etc.)
│   ├── schemas/                 # Pydantic 2 API & domain DTOs
│   ├── services/                # Business services (Order, Inventory, Refund, Return, Approval)
│   ├── policy/                  # Document ingestion, embeddings, FAISS retrieval
│   ├── tools/                   # LangGraph-compatible tool wrappers
│   ├── verification/            # Independent post-action state & integrity verifier
│   ├── agent/                   # LangGraph state, nodes, edges, OpenAI client, checkpointer
│   └── api/
│       └── v1/                  # FastAPI routers (resolutions, approvals, health)
├── alembic/                     # Database migrations
├── ui/
│   └── streamlit_app.py         # Streamlit dashboard (API client)
├── tests/
│   ├── unit/
│   ├── integration/
│   └── e2e/
├── docs/
│   └── PROJECT_AUDIT.md
├── alembic.ini
├── pyproject.toml               # Project metadata, pytest, ruff/typing config
├── requirements.txt
├── .env.example
└── .gitignore
```

> **Note:** Existing root files (`main.py`, `app.py`, `agent/`, `tools/`) remain intact during Stage 0 and can be cleanly bridged or retired in Stage 8 once the new FastAPI + Streamlit integration is verified.

---

## 7. Technology Stack

| Layer | Technology | Purpose |
| --- | --- | --- |
| **Language** | Python 3.12 | Core runtime, modern type syntax, performance. |
| **Agent Orchestration** | LangGraph (Stage 4) | Stateful cyclic graphs, conditional replanning, and approval interrupts. |
| **LLM & Embeddings** | OpenAI API (Stages 4–5) | Reasoning, structured tool calling, and policy text embeddings. |
| **Backend API** | FastAPI | Typed REST endpoints, OpenAPI docs, dependency injection. |
| **Validation & Config** | Pydantic 2 (`pydantic`, `pydantic-settings`) | Strict schema validation for APIs, tools, agent state, and env vars. |
| **Relational Database** | SQLite | Transactional persistence for enterprise records. |
| **Vector Index** | FAISS (Stage 5) | Similarity search over policy embeddings. |
| **ORM & Migrations** | SQLAlchemy 2 + Alembic | Declarative models, transactional Unit of Work, versioned schema migrations. |
| **Testing** | Pytest | Unit, integration, and end-to-end test suites. |
| **Demo UI** | Streamlit | Interactive demonstration and human-approval dashboard. |
| **Packaging / Deployment** | Docker (Stage 9) | Containerized deployment with a persistent volume for SQLite. |

---

## 8. Engineering Conventions

- **Naming & Structure:** `snake_case` for modules, functions, variables; `PascalCase` for classes/Pydantic models/ORM models; `UPPER_SNAKE_CASE` for constants. Keep business logic in `app/services/` completely decoupled from `app/api/` and `ui/`.
- **Type Hints:** Mandatory type annotations on all function signatures, class attributes, and return types (Python 3.12 syntax, e.g., `str | None`, `list[dict[str, Any]]`).
- **Pydantic 2 Schemas:** Use `BaseModel` with `ConfigDict(from_attributes=True)` for ORM mapping. Separate Create/Update/Response schemas from ORM models. Validate all tool inputs and outputs.
- **Configuration & Secrets:** Centralize all env vars in `app/core/config.py` using `pydantic-settings`. Provide `.env.example` with placeholder keys; never commit `.env` or hardcode API keys/DB credentials.
- **Logging:** Use Python standard `logging` configured in `app/core/logging.py` with structured context (`resolution_id`, `order_id`, `step_name`). Never use `print()` in application code.
- **Exception Handling:** Define explicit domain exceptions (`OrderNotFoundError`, `InsufficientStockError`, `RefundLimitExceededError`, `IdempotencyConflictError`) in `app/core/exceptions.py`. Map domain exceptions to HTTP status codes in FastAPI exception handlers and to structured tool error payloads for LangGraph.
- **Testing:** Use Pytest with migrated temporary SQLite files for database integration tests. Use deterministic provider mocks when later stages introduce external APIs.
- **Documentation & Git:** Concise docstrings on public classes/functions; keep `README.md` and `docs/` synced with actual code. Use conventional commits (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`) on feature branches per stage.

---

## 9. Stage-by-Stage Implementation Roadmap

### Stage 1: Backend Foundation
- **Objectives:** Establish `app/` package layout, `pydantic-settings` config, structured logging, domain exceptions, and FastAPI app with `/health` endpoint.
- **Implementation Files:** `backend/app/main.py`, `backend/app/core/`, `backend/app/exceptions/`, `backend/app/api/routes/health.py`, `pyproject.toml`, `.env.example`, `.gitignore`.
- **Dependencies:** Stage 0 complete.
- **Acceptance Criteria:** `uvicorn backend.app.main:app` starts cleanly, `GET /health` returns HTTP 200, settings load from `.env`, and health tests pass.

### Stage 2 SQLite Persistence

- **Objectives** — Implement SQLite persistence, eight domain models, Alembic migrations, and database readiness.
- **Implementation files** — `backend/app/db/`, `backend/app/models/`, `alembic.ini`, `alembic/`, and `backend/tests/test_database.py`.
- **Dependencies** — Stage 1 and the Python 3.12 SQLite driver.
- **Acceptance criteria** — Upgrade the development database, verify downgrade and re-upgrade in an isolated database, and pass the full Pytest suite.

### Stage 3 Enterprise Tool Ecosystem

- **Objectives** — Implement transactional services and Pydantic-validated tools for customers, orders, inventory, payments, simulated refunds, and replacement reservations.
- **Implementation files** — `backend/app/services/`, `backend/app/schemas/`, `backend/app/tools/`, `backend/seed_demo.py`, and the follow-on Alembic revision.
- **Dependencies** — Stage 2.
- **Acceptance criteria** — Stock and refund limits hold under concurrent requests. Refund and replacement retries are idempotent, and all outcomes follow a validated response contract.

### Stage 4 Intelligent Agent Core

- **Objectives** — Interpret natural-language requests, select enterprise tools through a model provider, and verify proposed outcomes through a bounded LangGraph workflow.
- **Implementation files** — `backend/app/agent/`, `backend/agent_demo.py`, and `backend/tests/test_agent.py`.
- **Dependencies** — Stage 3, LangGraph, and the OpenAI SDK. The live provider requires an API key. The fake provider works offline.
- **Acceptance criteria** — The graph handles multiple tool rounds, applies ownership and approval checks to each action, and requires evidence for completed outcomes.

### Stage 5: Policy Intelligence
- **Objectives** — Implement policy document ingestion, chunking, OpenAI embeddings, FAISS indexing, and retrieval integrated into agent reasoning.
- **Implementation files** — `app/policy/ingest.py`, `app/policy/retriever.py`, and policy fixtures.
- **Dependencies** — Stage 4.
- **Acceptance criteria** — Semantic queries return relevant rules from the FAISS index, and agent decisions cite retrieved policy constraints.

### Stage 6: Autonomous Failure Recovery
- **Objectives:** Add dynamic replanning on tool failures, bounded retries, idempotency keys on mutating operations, and human-in-the-loop approval (`AWAITING_APPROVAL`) for sensitive/high-value actions.
- **Implementation Files:** `app/agent/graph.py` (conditional recovery edges & interrupts), `app/services/approval_service.py`, `app/api/v1/approvals.py`.
- **Dependencies:** Stage 4, Stage 5.
- **Acceptance Criteria:** Out-of-stock replacement automatically replans to refund; refunds over policy threshold pause for human approval and resume upon approval/rejection; repeated requests with same idempotency key do not duplicate mutations.

### Stage 7: Verification and Audit
- **Objectives:** Build independent Verification Engine to audit DB state post-resolution and record immutable execution/audit history.
- **Implementation Files:** `app/verification/verifier.py`, `app/services/audit_service.py`, `app/db/models/audit.py`.
- **Dependencies:** Stage 3, Stage 6.
- **Acceptance Criteria:** Verification checks both replacement (order status + inventory delta) and refund (order status + customer balance/payment record); `COMPLETED` status is only assigned when verification passes; full audit trail is queryable.

### Stage 8: Interface and Integration
- **Objectives:** Expose full FastAPI resolution/audit/approval endpoints and build the Streamlit demonstration dashboard as an API client.
- **Implementation Files:** `app/api/v1/resolutions.py`, `ui/streamlit_app.py`.
- **Dependencies:** Stage 6, Stage 7.
- **Acceptance Criteria:** Streamlit UI submits `order_id` and `issue_desc` to FastAPI, displays live/persisted execution steps, verification status, and allows human approval of paused runs.

### Stage 9: Testing and Deployment
- **Objectives:** Complete integration and end-to-end test suites, containerize with Docker (`Dockerfile`, `docker-compose.yml`), and configure CI/CD checks.
- **Implementation Files:** `tests/integration/*.py`, `tests/e2e/*.py`, `Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml`.
- **Dependencies:** Stage 8.
- **Acceptance criteria** — Pytest passes the unit, integration, and end-to-end suites. `docker compose up` launches FastAPI and Streamlit with persistent SQLite storage.

---

## 10. Risks and Dependencies

| Risk / Dependency | Impact | Mitigation |
| --- | --- | --- |
| **OpenAI API latency, rate limits, or quota** | Agent execution stalls or fails mid-workflow. | Bounded retries with exponential backoff; deterministic mock LLM provider for CI/unit tests. |
| **LLM non-determinism on financial mutations** | Incorrect tool arguments or skipped policy checks. | Enforce Pydantic tool schemas, Business Service validation, idempotency keys, and independent Verification Engine. |
| **SQLite write contention** | Concurrent writers can encounter lock errors. | Keep write transactions short and measure contention before a PostgreSQL rollout. |
| **Legacy `app.py` / `main.py` coexistence** | Confusion between hackathon prototype and new modular monolith. | Keep legacy files untouched until Stage 8, then deprecate or point to the new service layer cleanly. |

---

## 11. Stage 1 Completion Record (Backend Foundation)

Stage 1 has been implemented independently of the existing hackathon prototype (`agent/`, `tools/`, `app.py`, `main.py` remain preserved).

### Implemented Files

- `backend/app/main.py` — `create_app()` FastAPI application factory, module-level `app`, and `AppException` HTTP error handler.
- `backend/app/core/config.py` — `pydantic-settings` `Settings` (`APP_NAME`, `APP_VERSION`, `APP_ENV`, `DEBUG`, `LOG_LEVEL`) and `get_settings()`.
- `backend/app/core/logging.py` — Centralized standard-library `logging` setup with configurable level, timestamp, and logger name.
- `backend/app/exceptions/base.py` — Transport-agnostic `AppException` base class (`message`, `error_code`, `status_code`, `details`).
- `backend/app/api/routes/health.py` — `GET /health` endpoint returning `status`, `application`, and `version` from centralized configuration.
- `backend/tests/test_health.py` — Pytest suite covering `/health` status/schema, configuration overrides, and independent `create_app()` instances.
- `pyproject.toml`, `requirements.txt`, `.env.example` — Project metadata, runtime/dev dependencies (including `streamlit`), pytest config, and environment template.

### How to Run

- **Start Backend API:**
  ```bash
  .\venv\Scripts\python.exe -m uvicorn backend.app.main:app --reload
  ```
- **Run Backend Tests:**
  ```bash
  .\venv\Scripts\python.exe -m pytest
  ```
- **Run Existing CLI Demo:**
  ```bash
  .\venv\Scripts\python.exe main.py
  ```

---

## 12. Stage 2 Database Architecture

### Engine, sessions, and readiness

The backend and Alembic read `DATABASE_URL` from application settings. It defaults to `sqlite:///./data/xfactor.db`, relative to the working directory. Run the commands below from the repository root. The engine creates missing parent directories for ordinary SQLite paths. Use an absolute URL to pin the location across working directories.

The FastAPI application owns one lazily initialized engine and session factory. Each SQLite connection enables foreign keys and uses Python 3.12's transactional mode. The `get_db` dependency closes its session on request exit and rolls back pending work. Use `with session.begin():` around a group of writes so they commit together or roll back together on an error. FastAPI disposes the connection pool on shutdown.

`GET /health` reports process health. `GET /health/ready` reads the SQLite schema version through a live connection and returns HTTP 200 on success or HTTP 503 with a generic status on failure. Use Alembic to verify the migration revision.

### Models and relationships

| Model | Relationship and constraints |
| --- | --- |
| Customer | One customer has many orders. Email is unique. Orders restrict customer deletion. |
| Product | One product has many order items and inventory records. SKU is unique. Order items restrict product deletion. |
| Order | Each order belongs to a customer and has many items and payments. Order number is unique. Deleting an order cascades to its items. Payments restrict order deletion. |
| OrderItem | Each item links an order and product. Quantity must be a positive integer. Unit prices and subtotals must be nonnegative. |
| Warehouse | One warehouse has many inventory records. Deleting a warehouse cascades to its inventory. |
| Inventory | Each record links a product and warehouse. Each pair is unique. Available and reserved quantities must be nonnegative integers. Deleting a product cascades to its inventory. |
| Payment | Each payment belongs to an order and can have multiple refunds. Amount must be positive and payment reference must be unique. Refunds restrict payment deletion. |
| Refund | Each refund belongs to a payment. Amount must be positive and refund reference must be unique. A reason is required. |

Every model has a UUID primary key. SQLite validates the lowercase hexadecimal representation. Foreign keys, status columns, and business keys have indexes. SQLite `CHECK` constraints enforce the order, payment, and refund status sets.

Prices, subtotals, order totals, payments, and refunds use signed 64-bit integer cents in storage. The ORM returns `Decimal` values in major units. It accepts `Decimal` inputs or whole major-unit integers and rejects floats, fractions of a cent, and out-of-range amounts. New ORM timestamps are generated in UTC. Timezone-aware input is normalized to UTC and SQLite reads restore UTC timezone information.

### Migrations and tests

The SQLite initial revision is `21e8719ba39b`. It replaces the earlier PostgreSQL-oriented prototype revision `3bb85fabe4d4`. If that earlier revision was applied to a database elsewhere, keep that database for a separate data migration with verified numeric-to-cent conversion. Stamping the SQLite revision onto an existing schema would skip the storage conversion.

From a Python 3.12 environment with the project dependencies installed, use PowerShell from the repository root.

```powershell
python -m pip install -r requirements.txt
python -m alembic upgrade head
python -m alembic current
python -m alembic check
python -m pytest
```

To generate a migration after changing a model, first upgrade your database to the current head. Then run `python -m alembic revision --autogenerate -m "describe change"` and review the generated operations and constraints. The test suite uses Alembic to upgrade, downgrade to base, and re-upgrade a temporary database. Its database fixtures use separate migrated SQLite files under Pytest's temporary directory.

Stage 2 verification applied `21e8719ba39b` to the development database, found no pending schema operations, and passed all 47 tests on Python 3.12.5.

### SQLite limitations

- SQLite serializes writes to each database file. Keep transactions short and plan for write contention in workloads with sustained concurrent writers. Store the database on a local disk with reliable file locking. [SQLite deployment guidance](https://www.sqlite.org/whentouse.html).
- Some schema changes require rebuilding a table. Alembic enables SQLite batch rendering for autogenerated changes. Review the order of rebuilds and foreign-key validation before applying them to populated databases. [SQLAlchemy SQLite dialect documentation](https://docs.sqlalchemy.org/en/20/dialects/sqlite.html).

### Future PostgreSQL migration

Add a PostgreSQL driver and validate the Alembic history against a dedicated PostgreSQL instance. Replace SQLite's UUID text checks with PostgreSQL native UUID columns and verify indexes, foreign-key deletion rules, status constraints, and timezone-aware timestamps. Keep money in `BIGINT` minor units and transfer cents directly. Rehearse the export, import, and rollback on a copy, reconcile row counts and financial totals, and test concurrent writes and locking before directing the application to the new database URL.

## 13. Stage 3 Enterprise Tools

### Contracts and services

`backend/app/schemas/` defines Pydantic inputs and results. `backend/app/services/` implements database queries, stock transfers, and refund and replacement rules. `backend/app/tools/` validates input, manages the transaction on an injected SQLAlchemy session, and maps failures to a public response. `TOOL_REGISTRY` maps the 12 tool names to descriptions, input schemas, output schemas, and session-injected callables. Tools can also be imported directly from `backend.app.tools`.

Call each tool with a payload and a fresh or idle `Session` as `session=`. Successful responses contain `success` and `data`. Refunds and replacements include `data.operation_id` and `data.replayed`. Failures contain `success` and `error` with `code`, `message`, and `retryable`. Business rejections use codes such as `OUT_OF_STOCK` and `REFUND_EXCEEDS_BALANCE`. Database contention uses `DATABASE_BUSY` and sets `retryable` to true. Unexpected failures use generic error messages. Call `.model_dump(mode="json")` or `.model_dump_json()` to serialize a result. Pass monetary fractions as decimal strings such as `"7.35"`.

| Tools | Input | Result |
| --- | --- | --- |
| `get_customer_details`, `get_customer_orders` | Customer UUID or email | Basic profile with ID, name, and timestamps, or order summaries |
| `get_order_details`, `get_order_status` | Order UUID or number | Order status, totals, and timestamps. Details also include products, quantities, and line prices. |
| `check_inventory` | Product UUID or SKU, optional warehouse UUID | Available and reserved stock by warehouse and in total |
| `reserve_inventory`, `release_inventory` | Inventory lookup and a positive integer quantity | Stock change and warehouse allocations |
| `get_payment_details`, `get_refundable_amount` | Payment UUID or reference | Payment details or exact captured, processed, reserved, and refundable amounts |
| `get_order_payments` | Order UUID or number | Payments recorded for the order |
| `process_refund` | Payment lookup, positive amount, reason, and idempotency key | Simulated refund record and operation ID |
| `process_replacement` | Order lookup, order item UUID, positive quantity, and idempotency key | Recorded replacement reservation and warehouse allocations |

### Transactions and idempotency

Each call has one transaction, with rollback on errors. Each mutation starts a SQLite write transaction with a zero-row update before reading stock, balances, or existing operation keys. Concurrent writers therefore check committed state in order. Stock transfers can span warehouses and commit together. Generic releases can draw from general reserved stock while retaining the holds recorded for replacements. [SQLite transaction behavior](https://www.sqlite.org/lang_transaction.html).

Only captured or partially refunded payments are eligible for a new refund. Processed, pending, and approved refunds reduce the amount available, and failed or rejected refunds have no effect on the balance. Calculations use integer cents. A recorded refund updates the simulated payment status to partially or fully refunded based on its processed total.

A replacement requires a delivered order and a matching order item. Recorded replacements count toward the purchased quantity. The service stores warehouse allocations in the same transaction as its stock updates. The operation records a stock reservation for the replacement.

Refund and replacement keys are unique within their respective operation types. Use the same key for retries of the same request. A matching key returns the previously recorded operation ID, and a payload mismatch returns `IDEMPOTENCY_CONFLICT`. Normalization treats UUID and business-reference lookups for the same record equivalently. General inventory reserve and release calls each apply a new stock movement.

### Migration, demonstration, and tests

Revision `c7b642a21d90` follows `21e8719ba39b`. It adds a nullable unique idempotency key to `refunds` and creates `replacements` and `replacement_allocations`. Older refund rows retain their original data. Downgrade returns replacement-held stock to available inventory and removes replacement records and refund keys. Retained refund rows lose their replay keys, so back up and reconcile operations before downgrading a database that has processed refunds.

Run these commands in a Python 3.12 environment from the repository root. To keep demo records separate, point `DATABASE_URL` at a fresh SQLite file for the demo session. Seeding is an explicit command. A second run against the same file reports zero inserts and keeps changes from earlier tool runs.

```powershell
$demoPath = Join-Path ([IO.Path]::GetTempPath()) "xfactor-$([guid]::NewGuid())/demo.db"
$env:DATABASE_URL = "sqlite:///$($demoPath.Replace('\', '/'))"
python -m alembic upgrade head
python -m backend.seed_demo
python -m backend.seed_demo
```

In the same environment, this Python example reads the item UUID from the seeded order and records a replacement.

```python
from backend.app.core.config import get_settings
from backend.app.db.session import Database
from backend.app.tools import get_order_details, process_replacement

database = Database(get_settings().DATABASE_URL)
try:
    with database.session() as session:
        order = {"order_number": "DEMO-ORDER-REPLACE"}
        details = get_order_details(order, session=session)
        assert details.success
        request = {
            **order,
            "order_item_id": details.data.items[0].order_item_id,
            "quantity": 4,
            "idempotency_key": "demo-replacement-1",
        }
        print(process_replacement(request, session=session).model_dump_json())
finally:
    database.dispose()
```

| Scenario | Request on fresh demo data | Expected outcome |
| --- | --- | --- |
| Successful replacement | Replace four units from `DEMO-ORDER-REPLACE` | Reserved from two warehouses |
| Out-of-stock replacement | Replace one unit from `DEMO-ORDER-OOS` | `OUT_OF_STOCK` |
| Full simulated refund | Refund `"39.90"` from `DEMO-PAY-REFUND` | Payment is fully refunded in the simulator |
| Partial simulated refund | Refund `"7.35"` from `DEMO-PAY-PARTIAL` | `"22.65"` remains refundable |
| Invalid order | Look up `DEMO-ORDER-MISSING` | `ORDER_NOT_FOUND` |
| Excessive refund | Request `"23.00"` after the partial refund | `REFUND_EXCEEDS_BALANCE` |
| Duplicate prevention | Repeat the full refund or replacement with the same key and payload | The original operation ID with `replayed: true` |

Run `python -m pytest` for the complete suite. It migrates isolated SQLite files, checks simultaneous requests from independent connections, and exercises migration downgrade and re-upgrade. Use `python -m alembic current` and `python -m alembic check` to verify the configured database after an upgrade.

### Limitations

SQLite serializes writers at the database-file level. These tools are internal Python callables. A future integration will need to bind trusted sessions and enforce caller authorization. Refunds update simulated records, and replacements stop at stock reservation. General inventory reservations are pooled at the warehouse level. [SQLite transaction behavior](https://www.sqlite.org/lang_transaction.html).

## 14. Stage 4 Intelligent Agent Core

### Execution and state

`AgentService.run()` accepts a natural-language request and a separately constructed `TrustedCustomerContext`. `state.py` defines the execution ID, request, trusted context, messages, current objective, proposed tool calls, observations, mutation receipts, errors, history, counters, deadline, status, and final response. State lives in memory for each run. Public history records observable events such as tool proposals, safe error codes, and terminal transitions. The provider adapter discards free-form assistant text.

```mermaid
flowchart LR
    A[Validate request] -->|Valid request and customer| B[Model decision]
    B -->|Tool proposals| C[Validate tool calls]
    C -->|Within call budget| D[Execute tools and append feedback]
    D -->|Continue| B
    B -->|Proposed outcome| E[Evaluate evidence]
    E --> F[Finalize result]
    A -->|Invalid request or context| F
    C -->|Invalid provider response or limit| F
    D -->|Approval required, repeat, or failure| F
    B -->|Provider failure or limit| F
```

The graph can end in `COMPLETED`, `FAILED`, `NEEDS_CLARIFICATION`, `REQUIRES_APPROVAL`, `UNRESOLVED`, or `LIMIT_REACHED`. It enforces model iteration and tool-call budgets, cancels slow provider calls at the execution deadline, and uses SQLite busy limits and progress callbacks to bound database work. It rejects a batch that exceeds the remaining tool budget before dispatch, and blocks a repeated unsuccessful request within the run. [LangGraph Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api).

### Model and tool contracts

The default provider uses `AsyncOpenAI` and Chat Completions function calling. It sends the tool allowlist and a structured `finish_resolution` function, and correlates each tool result by call ID. The request sets `store=False`, uses the remaining run deadline, and disables SDK retries. Inject a `ModelProvider` for offline execution. LangSmith tracing is disabled for the graph because its state contains trusted context and customer data. [OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling).

| Setting | Default | Purpose |
| --- | --- | --- |
| `OPENAI_API_KEY` | Empty | Credential read from the environment or local `.env`. FastAPI startup and health routes work with an empty key. |
| `OPENAI_MODEL` | `gpt-5-mini` | Tool-calling model for the OpenAI provider. |
| `AGENT_MAX_ITERATIONS` | `8` | Maximum model decisions per run. |
| `AGENT_MAX_TOOL_CALLS` | `12` | Maximum attempted enterprise tool calls per run. |
| `AGENT_TIMEOUT_SECONDS` | `45` | Monotonic execution deadline in seconds. |

The agent exposes `get_customer_details`, `get_customer_orders`, `get_order_details`, `get_order_status`, `get_order_payments`, `check_inventory`, `get_payment_details`, `get_refundable_amount`, `process_refund`, and `process_replacement`. The catalog adapts Stage 3 inputs for agent use. Customer tools take their identity from the application. Inventory availability requires an owned order item and returns its total available stock. The model receives only the allowlisted call schemas and customer-scoped results. [GPT-5 mini model capabilities](https://developers.openai.com/api/docs/models/gpt-5-mini).

### Authorization, approvals, and outcomes

- The application validates model arguments with Pydantic, resolves canonical IDs within the trusted customer's scope, and invokes Stage 3 business rules in the same database transaction. A mutation acquires SQLite's writer lock before checking ownership. Foreign and missing resources return the same access error.
- Customer messages and all tool-returned text remain untrusted data. They cannot supply trusted identity, approval grants, or idempotency keys. Model-supplied fields outside a tool's contract fail validation.
- A refund grant binds a trusted approval UUID to one payment and exact amount. A replacement grant binds one approval UUID to one order item and exact quantity. Without a matching grant, the run returns `REQUIRES_APPROVAL` with a structured proposal. The application derives the idempotency key from the approval UUID. Reuse the same approval UUID when retrying the same exact action.
- A proposed completion needs matching successful evidence. Read-only responses are rendered from tool data. To complete a mutation, the evaluator independently queries committed SQLite state for the operation, customer, approval-derived key, and relevant payment or inventory record. The final text identifies a simulated refund or a stock reservation using verified facts.

### Demo and tests

Point `DATABASE_URL` at a fresh SQLite file, as shown in Section 13, then run from the repository root.

```powershell
python -m alembic upgrade head
python -m backend.seed_demo
python -m backend.agent_demo --provider fake --customer-id 12367cf6-14cd-558a-862d-716f1c84a5c9 "What's the status of DEMO-ORDER-REPLACE?"
python -m backend.agent_demo --provider fake --customer-id 6f69dd6c-1b2a-53b5-8ee2-10705f211897 "Refund 5.25 from DEMO-PAY-REFUND."
```

The fake provider demonstrates order lookup and the refund approval gate. It uses the same graph, validation, and tools as the OpenAI provider. The demo CLI accepts only seeded demo customer UUIDs. To use the live provider for an authorized demo, configure `OPENAI_API_KEY` and select `--provider openai`.

`python -m pytest` runs the full suite against isolated temporary databases. Stage 4 cases use scripted providers and a mocked official SDK client to test multi-round conversations, approval and ownership, injection attempts, deadlines, replay, and false completion prevention. Live OpenAI behavior requires a separate authorized smoke test.

### Remaining limitations

The internal service expects trusted identity and grants from its caller. Stage 4 holds run state in memory and returns a structured approval request for the caller to handle. Persistent workflow checkpoints, approval resumption, and independent business verification are later stages. Completed refunds and replacement reservations describe the simulator's records. The evaluator verifies observable effects and factual tool evidence. It depends on the model to select evidence relevant to the customer's wording.

## 15. Stage 5 Policy Intelligence and Retrieval

### Architecture and documents

Stage 5 adds a local policy knowledge base. Markdown policy sources live in `backend/policies/`; the current five documents have explicit fictional-demo identifiers, versions, effective dates, categories, and sections. Plain-text files use the same metadata header. PDF/OCR and startup ingestion are intentionally absent. `PolicyDocument` stores version metadata, active state, SHA-256 content hash, and embedding model. `PolicyChunk` stores stable chunk IDs, section metadata, text, model name, and the source vector as JSON in SQLite so a FAISS index can be rebuilt without provider calls.

Each file begins with this small YAML-style metadata block (parsed without adding a YAML dependency), followed by Markdown sections:

```markdown
---
policy_id: DEMO-REFUND-001
title: Demonstration Refund Eligibility
version: 1.0
effective_date: 2026-01-01
category: refund
active: true
---
# Fictional demonstration policy
## Full and partial refunds
...
```

The ingestion pipeline normalizes line endings and whitespace, splits on Markdown section headings, applies configurable size and overlap, and hashes policy/version/section/ordinal/text for stable chunk IDs. Re-ingestion of an identical version is a no-op. Changing content or metadata without incrementing the version is rejected. Multiple active versions may be stored so the evaluator can detect conflicts and fail closed.

### Embeddings, ingestion, and FAISS

The `EmbeddingProvider` protocol has an official OpenAI implementation using the existing SDK and a deterministic token-hash implementation for offline tests and demonstrations. OpenAI calls are batched in groups of at most 64 and do not retry silently. Vector count, finite values, nonzero vectors, dimensions, and model labels are validated. The fake model uses a separate `fake-hash-v1` index directory and is never selected as a fallback for OpenAI.

After upgrading the database, ingest and publish an index explicitly from the repository root:

```powershell
python -m alembic upgrade head
$env:OPENAI_API_KEY = "<configured key>"
python -m backend.policy_ingest --provider openai
```

For offline local demonstration data, use the separate fake embedding namespace:

```powershell
python -m backend.policy_ingest --provider fake
python -m backend.policy_ingest --provider fake --rebuild-only
```

`OPENAI_EMBEDDING_MODEL` defaults to `text-embedding-3-small` (1,536 dimensions); the provider also maps `text-embedding-3-large` to 3,072 and `text-embedding-ada-002` to 1,536. Unknown model names fail explicitly until their dimension is supported. `POLICY_DOCUMENT_DIRECTORY`, `POLICY_INDEX_DIRECTORY`, `POLICY_CHUNK_SIZE`, `POLICY_CHUNK_OVERLAP`, `POLICY_RETRIEVAL_TOP_K`, and `POLICY_RETRIEVAL_MIN_SCORE` are configurable through environment variables or `.env`. No API key is needed for application startup, tests, or `python -m backend.policy_demo`.

FAISS uses `IndexFlatIP` with L2-normalized vectors, so reported scores are cosine similarities. Index generations are written to a new local directory and published by atomically replacing a small `CURRENT` pointer file. Each generation includes a manifest with model, dimension, row count, database fingerprint, and index-file checksum. Retrieval verifies the local files, model/dimension, chunk mapping, and active SQLite snapshot. If SQLite commits but publication is interrupted, retrieval returns `unavailable` for a stale index; rerun ingestion or `--rebuild-only` to repair it. Never copy or load index files from untrusted sources. Old immutable generations are retained so readers that already opened the previous pointer are not disrupted; operators may periodically remove old generations while the index is idle.

### Retrieval tool and graph boundary

The agent allowlist includes `search_enterprise_policy`. Its input is a 3–1,000 character query, optional category, and a result count bounded to 1–10. Results carry retrieval status (`matched`, `no_match`, or `unavailable`), excerpt, policy ID/version, section ID/title, score, source, and chunk ID. A no-match result contains no invented evidence. Final responses cite policy IDs and sections only from successful search observations.

Policy excerpts are untrusted reference content. Prompt instructions label them as untrusted, and the application never converts prose to approvals. Before refund/replacement calls, the agent must have retrieved the corresponding active policy ID. A deterministic evaluator separately checks the trusted customer's ownership, one effective active policy version, captured/partially-refunded payment state, remaining amount including reserved refunds, delivered order, purchased/replaced quantities, and available stock. Stage 3 services repeat their own invariants in the mutation transaction. A failed or missing policy check blocks the mutation. An out-of-stock replacement does not automatically trigger a refund; a refund is separately assessed and requires an exact trusted refund grant. The graph does not encode a fixed replacement/refund chain.

The current code-machine rules are refund/replacement ownership, exactly one effective active version, supported payment states and available refund balance, pending refund reservations, delivered orders, remaining purchased quantity, and current stock. Return windows, defect evidence, payment disputes/fraud, delivery dates, human escalation, and approval thresholds are informational because required facts or workflows are not modeled. The evaluator therefore fails closed where it can detect missing/conflicting prerequisites, while the agent must ask or escalate when an informational fact matters. Policy content cannot override Stage 4's application-supplied approval grants and approval-derived idempotency keys.

### Demonstrations and tests

`python -m backend.policy_demo` creates and deletes a temporary SQLite database and index, applies Alembic migrations, loads the fictional seed data, and uses fake embeddings. It prints eight outcomes for defective-product retrieval, replacement eligibility, out-of-stock/refund alternative, partial refund, missing policy, conflicting versions, injected policy text, and trusted approval. It does not touch the configured development database.

Migration `c46dad864ec1` follows `c7b642a21d90` and creates the policy metadata and chunk tables. Run `python -m pytest` for the full suite. Policy tests create separate migrated SQLite files and temporary index directories and cover parsing, chunking, idempotent ingestion, version rewrite detection, embeddings, FAISS persistence/rebuild/corruption/staleness, filtering, citations, deterministic eligibility, injection and mutation gates, and migration downgrade/re-upgrade. The default test suite makes no live OpenAI calls. Use `python -m pip check`, `python -m alembic current`, and `python -m alembic check` for dependency/schema verification.

### SQLite and future PostgreSQL considerations

SQLite remains the source of truth for policy metadata and stored vectors. Its serialized writers are appropriate for this local demonstration scale but can bottleneck simultaneous ingestion and enterprise traffic. The local FAISS files are not a distributed index or transactional database; interrupted publication is detected and repaired through a full rebuild. For a future PostgreSQL move, migrate policy metadata and embedding JSON/vector storage deliberately, keep policy IDs/version uniqueness and active-version conflict behavior, and rebuild FAISS from verified stored vectors. Do not assume the local index can be shared across application hosts; a later scale-out design must define an index artifact publication and cache invalidation protocol. PostgreSQL does not remove the need to coordinate metadata revisions with index generations.

## 16. Stage 6 Autonomous Recovery and Human Approval

### Failure classification, retries, and replanning

`backend.app.agent.recovery` maps provider and tool failures to structured categories and recommendations. Only classified transient infrastructure failures, provider timeouts, and SQLite contention are retryable. Invalid arguments, ownership failures, policy conflicts, stock and refund-balance limits, and approval requirements are not retried automatically. Retry attempts use capped exponential backoff with jitter and the same execution deadline. Tool calls count each attempt against the configured tool budget. Repeated action signatures are blocked; recovery does not encode a replacement-to-refund sequence. The model can choose a different evidence-backed action, ask for clarification, or finish unresolved within its iteration and recovery limits.

Unknown mutation outcomes are treated as reconciliation cases. Enterprise mutation services retain their idempotency records, and an approved resumed operation reuses the approval-derived key so a replay resolves to the original refund or replacement record. A policy or business-rule failure during resume invalidates the still-unconsumed approval.

### Persistent execution checkpoints

Migration `5219398e27ce` adds `agent_executions` and `agent_approval_requests`. The application uses a versioned, size-limited JSON checkpoint rather than an external LangGraph checkpointer. It contains validated request/context identifiers, messages needed for tool-call continuation, serialized tool calls and observations, receipts, counters, recovery classifications, and observable event summaries. It excludes API keys and private model chain-of-thought. Restoration checks the version, execution binding, types, request size, call position, and counter bounds before graph execution.

The workflow checkpoints before each tool attempt, after tool results, between retries, and on approval pause. A retry or crash replay keeps the prepared call and approval-derived idempotency key. SQLite writer serialization and optimistic state versions protect checkpoint updates. Resume uses a time-limited database lease to prevent concurrent workers from processing the same execution. After a process restart, trusted application code can resume an approved approval ID or call `recover_interrupted` for a claimed running execution. Human waiting time is excluded from the active execution deadline; the remaining active budget is persisted and restored without reset.

### Approval lifecycle and trusted boundary

`ApprovalService` is an internal application service. No unauthenticated HTTP approval route exists. Trusted application code supplies `TrustedApproverContext` to decide a request and `TrustedCustomerContext` to resume it. The approval row binds the customer, execution, operation, canonical resource/amount/quantity, and SHA-256 payload digest; policy document references are retained for review. Status transitions cover pending, approved, rejected, expired, consumed, and cancelled. Duplicate, expired, cross-customer, mismatched-payload, or concurrently leased resumes are rejected.

Approval is consumed in the same SQL transaction as the refund or replacement mutation. A process crash after commit but before checkpoint persistence leaves both the enterprise operation record and consumed approval committed; replay under the stable key returns the prior operation and does not create a second mutation. On resume, ownership, current policy evidence, refundable balance, order eligibility, and inventory are re-evaluated by the existing tool and service layers. If those facts no longer allow the approved action, it does not execute and the approval is invalidated.

### Demonstrations, tests, and limitations

Run the offline Stage 6 scenarios with `python -m backend.recovery_demo`. It creates a fresh temporary SQLite database and FAISS index, loads fictional seed records and policy documents, and uses deterministic providers. Demonstrated mutations are simulator-only. The demo covers transient retry, non-retryable failure, out-of-stock replanning to a separately approved refund, pending/approved/rejected/expired approvals, resume from a new service instance, duplicate-resume rejection, permanent provider failure, and recovery-limit escalation. It deletes the temporary data when it exits.

Run `python -m pytest` for the full suite. New Stage 6 tests use migrated temporary SQLite databases and fake policy embeddings/providers; they do not use the configured development database or make live OpenAI calls. For schema checks, use `python -m alembic upgrade head`, `python -m alembic current`, and `python -m alembic check`; use `python -m pip check` for installed dependency consistency.

These guarantees are local-process SQLite guarantees, not distributed workflow guarantees. SQLite serializes writers and can bottleneck concurrent traffic. Leases recover after their expiry but require the caller to invoke resume/recovery; no background worker or public approval API is included. Durable checkpoints are versioned JSON and require a migration or compatibility path if the format changes. PostgreSQL migration work should preserve check constraints, exact minor-unit amounts, foreign keys, uniqueness, optimistic versions, and atomic approval-consumption/mutation transactions, then test row-lock/lease behavior under concurrent workers. The local FAISS index still needs a separate shared artifact strategy before multi-host deployment.

## 17. Stage 7 Independent Verification and Audit History

### Verification architecture and statuses

`backend.app.verification` contains typed requests/results, a verifier registry, separate refund, replacement, and read-only verifiers, a reconciliation builder for checkpoint evidence, and the fresh-session verification orchestrator. `AgentNodes.evaluate_outcome` runs this deterministic layer before the graph may report completion. It reads persisted state through a new database session and does not call the model provider. The existing mutation evaluator remains a second check after independent verification.

Refund verification checks the committed refund, payment/order/customer ownership, exact decimal amount and idempotency key, processed status, payment-level cumulative refund limit, and the exact consumed approval payload. Replacement verification checks the order item and customer, requested quantity, allocation sum, purchased quantity limit, product consistency, reserved stock against all recorded replacement holds, idempotency key, and consumed approval. It uses allocation records instead of assuming pooled inventory totals did not change. Read-only verification replays supported structured lookups against authoritative services and compares them to the selected tool observation. If current data differs from the historical result, the check is `INCONCLUSIVE` with the historical evidence ID and current values; it does not treat a past observation as a current fact. Arbitrary natural-language claims are never independently certified.

Statuses are `VERIFIED`, `FAILED`, `INCONCLUSIVE`, and `NOT_APPLICABLE`. Each attempt receives its own persistent row and timestamp, evidence, reason code, policy references, and approval references. `INCONCLUSIVE` database checks retry up to the configured agent retry count; unresolved results escalate instead of completing. A fabricated mutation response with no committed operation record stays unresolved, while integrity mismatches or invalid approvals escalate. Missing selected evidence cannot complete a mutation. No automatic compensating refund or replacement is issued.

### Persistent timeline and access boundaries

Migration `bdd2321ba377` adds `execution_audit_events` and `verification_records`, and stores the source identifier for trusted pre-authorizations. Audit events have UUIDs, per-execution ordered sequence numbers, actor categories, timestamps, correlation/operation IDs, structured metadata, and optional per-execution idempotency keys. The insert-only `AuditService` redacts sensitive metadata keys. `AuditQueryService` returns a structured execution summary, ordered timeline, tool events, policy refs, approval history, recovery events, verification history, and final status. Queries require a trusted caller customer ID and return no history for another customer's execution. No public history endpoint is registered.

The timeline omits the original request, raw prompts, tool arguments, policy excerpts, and approval decision prose. These records provide application-level append-only behavior, not cryptographic tamper proofing. Database administrators can still alter SQLite files directly. Audit views are intended for a later authenticated Stage 8 API and UI integration; trusted caller identities must remain application supplied.

### Transaction boundaries, replay, and recovery

Execution creation and its `EXECUTION_STARTED` event share a transaction. Each mutation writes `OPERATION_COMMITTED` and consumes its approval in the same transaction as the refund/replacement record and inventory changes. The earlier attempt event is durable separately so it remains visible if the mutation rolls back. Stable event keys suppress duplicate committed events during idempotent replay. SQLite's writer lock is acquired before assigning the next sequence number; concurrent audit appends are serialized locally.

If a process stops after mutation commit but before checkpoint persistence, the operation, approval consumption, and committed audit event remain durable. The Stage 6 idempotency key lets resume/recovery retrieve that same operation rather than create a duplicate. The restored execution then independently verifies the operation and records a new verification attempt. If verification or final checkpoint storage is temporarily unavailable, the committed business operation is not rolled back; the execution remains recoverable and cannot be marked completed without a verification result. Verification persistence and its timeline event share a transaction. Terminal status and its audit event share the terminal checkpoint transaction.

### Offline demonstration and tests

Run the isolated Stage 7 walkthrough from the repository root:

```powershell
python -m backend.verification_demo
```

The command creates a temporary migrated SQLite database and fake FAISS index, seeds fictional records, and removes both when it exits. Its JSON output demonstrates a verified simulated refund, verified replacement reservation, false tool success rejection, an incorrect refund amount, incomplete replacement allocation, a bounded temporary verification failure, restart recovery without duplicate mutation, and the ordered audit timeline. It makes no live OpenAI calls and does not use the configured development database. `--keep-temp` retains the temporary folder for inspection.

Run the full suite and schema checks with:

```powershell
python -m pytest
python -m alembic upgrade head
python -m alembic current
python -m alembic check
python -m pip check
```

The Stage 7 tests use the existing migrated temporary database fixture and isolated policy-index directory. They cover verified refund/replacement outcomes, fabricated success, incorrect amount and owner, approval mismatch, missing and incomplete records, retry persistence, ordered/redacted customer-scoped audit history, transaction rollback, restart replay, and migration upgrade/downgrade. Automated tests never point at the development database or its FAISS index. Existing CLI, agent, policy, and recovery demos remain available as separate commands.

### Limitations and later PostgreSQL considerations

Read-only checks compare current state with the selected historical observation; a legitimate subsequent business change therefore yields `INCONCLUSIVE` and may require review. The verifier checks modeled database invariants but cannot establish an external bank transfer, carrier pickup, shipment, or delivery. Refund responses remain simulated records; replacement responses mean stock was reserved. There is no background verification worker, public audit API, external observability platform, or cryptographic audit chain.

SQLite serializes writers and is suitable for this single-node demonstration workload, not high-write multi-host operation. A future PostgreSQL migration should preserve the UUID and exact-money types, ownership predicates, approval payload hashes, idempotency uniqueness, event ordering, and atomic mutation/approval/audit transaction. Replace SQLite's writer-lock sequencing with a database-native concurrency strategy, validate concurrent verifier and resume behavior, and migrate audit and verification history without rewriting prior events.

## 18. Stage 8 FastAPI and Streamlit integration

### Stack and application boundary

The integrated stack is Python 3.12, FastAPI, Pydantic 2, SQLAlchemy 2, Alembic, SQLite, Streamlit, and Pytest. Existing LangGraph, OpenAI, and FAISS code belongs to prior agent and policy stages; Stage 8 adds no Stage 9 work. `backend/app/main.py` keeps `/health` and `/health/ready` and mounts versioned `/api/v1` routers. `app.py` is now a multi-page Streamlit client. Its shared `frontend/api.py` module uses HTTP requests only and never imports SQLAlchemy, enterprise services, or agent internals.

### Authentication, roles, and API surface

`AppUser` records have unique email addresses, Argon2id password hashes, active flags, and the constrained `CUSTOMER`, `APPROVER`, or `ADMIN` role. Authentication issues short lived HS256 bearer tokens with subject and expiry claims. The API reloads the active user and role from SQLite on each request. Set a unique `AUTH_SIGNING_KEY` of at least 32 characters; there is no built-in account, token secret, or registration route. `python -m backend.provision_account` provisions only operator-supplied accounts after migration and optional demo seeding. A customer account binds to one customer row. An approver receives explicit customer scopes through `user_customer_scopes`; an admin is unrestricted. Execution records persist the initiating account ID so an approver cannot approve their own API-created execution.

Routes are grouped under `/api/v1/auth`, `/executions`, `/approvals`, `/resources`, `/policy`, `/audit`, `/verification`, and `/dashboard`. Read-only enterprise views expose customer-scoped orders, payments, refunds and replacements plus products, inventory, and warehouses. Execution requests, approval decisions, cancellation, and approved resumes delegate to existing application services. Policy search returns sanitized evidence and readiness. Audit and verification routes reuse the Stage 7 structured history service. Dashboard results are scoped to the signed-in customer's account or approver assignments, while admin summaries span the database. Unknown or out-of-scope resources return not found to avoid confirming another tenant's identifiers.

### Service responsibilities and transaction boundaries

The API routers validate transport inputs, derive identity from the bearer token, and pass server-built trusted contexts to `AgentService`, `ApprovalService`, and `AuditQueryService`. The existing `ToolExecutor` and enterprise services continue to own eligibility checks, idempotency keys, approval grants, mutation transactions, and independent verification. API read sessions are short lived; the authentication read transaction is closed before a handler opens an independent write transaction. Customer actions cannot supply customer IDs, roles, approval identities, grants, or idempotency keys.

New executions store `initiated_by_user_id` alongside their customer binding. Clients may submit an `Idempotency-Key` header; the key is unique per customer and an exact replay returns the original execution, while reuse with a different request returns `409`. The Streamlit workspace reuses the key on retry and rotates it after success. Pending approvals list only for assigned approver scopes. Approvals are exact-payload, single-use decisions in the existing approval service; approval and execution resume remain separate steps. The customer resumes an approved execution through `POST /api/v1/executions/{id}/resume`. Resume leases and mutation idempotency preserve the Stage 6–7 local concurrency/replay behavior. Logout calls the API to increment the account token version and clears the local token, invalidating previously issued tokens for that account.

### Demo and live setup

Use `.env.example` as the local configuration reference. In demo mode, the application selects deterministic local model and fake embedding providers. Run `python -m alembic upgrade head`, `python -m backend.seed_demo`, and `python -m backend.policy_ingest --provider fake`; then provision a customer account with the seeded customer UUID and a password entered at the prompt. Run `uvicorn backend.app.main:app --reload --port 8000` and `streamlit run app.py` in separate terminals. The Streamlit process sets `API_BASE_URL` to the FastAPI origin. The deterministic demo provider supports customer-order lookup and seeded damaged-item replacement/refund scenarios, including policy search, inventory check, explicit approval, resume, and independent verification. Business mutations remain simulated by existing enterprise services and still require policy checks and approval.

In live mode, configure a valid OpenAI API key and build the FAISS policy index with `python -m backend.policy_ingest --provider openai`. Live mode uses only live providers; missing credentials or an incompatible/missing policy index produce unavailable/error results rather than a fake fallback. This repository has no payment processor or shipment integration. Refunds are simulated ledger rows and replacements reserve simulated inventory; they do not move money or ship goods.

### Testing and verification

Run `python -m pytest` for the full existing and Stage 8 suite. The Stage 8 tests migrate fresh temporary SQLite files, seed fictional records, provision test accounts, test authentication, role and tenant boundaries, token expiry, idempotent execution submission, replacement approval/resume/verification, rejected refund alternatives, database readiness, and Streamlit's installed `AppTest` login shell. They do not call live OpenAI or touch the configured development database. The isolated smoke flow additionally exercises the actual FastAPI and Streamlit processes in a browser. Schema and environment checks are `python -m alembic upgrade head`, `python -m alembic current`, `python -m alembic check`, and `python -m pip check`. The original deterministic CLI remains `python main.py`; backend demos remain separate commands.

### SQLite limits and PostgreSQL migration considerations

SQLite is appropriate for the single-node demo and local development. It serializes writers, has limited concurrent write throughput, and has no distributed row locks. `AUTH_SIGNING_KEY` management, token revocation, login rate limiting, and a background execution worker remain deployment work. The current API is synchronous around durable agent runs, so long model calls occupy a request worker. Stage 8 does not implement Stage 9 features.

A PostgreSQL migration should keep UUID identifiers, integer minor-unit financial storage, named constraints, tenant ownership predicates, unique idempotency/reference indexes, and atomic business/approval/audit writes. Replace SQLite's writer-lock strategy with PostgreSQL transactions and appropriate row locks or optimistic updates; verify concurrent stock reservations, refund balance calculations, approval consumption, audit sequence assignment, and resume leases under multiple workers. Use Alembic on a copied database, validate/import existing history, and move the FAISS artifact to a shared/versioned store before running multiple application instances.

## 19. Stage 9 final security, reliability, and release audit

### Findings and changes

- **High, corrected:** access tokens previously had no application issuer/audience or practical revocation. JWTs now require HS256, issuer, audience, expiry, subject, issued-at time, and a nonnegative token-version claim. Protected requests compare the claim with the active database account; logout increments the account token version and revokes existing sessions account-wide.
- **High, corrected:** login had no bounded abuse control. A thread-safe in-process sliding window limits each source-address/normalized-account key to five failures per 15 minutes and returns `429` with `Retry-After`. This is intentionally single-process protection.
- **High, corrected:** request bodies had no global byte bound. ASGI middleware now rejects oversized bodies with a safe `413` response before route parsing; the default is 1 MiB and configuration is bounded to 10 MiB.
- **Medium, corrected:** insecure authentication placeholders could be configured. Production rejects missing/short keys; recognized placeholders and test markers are rejected outside explicit test configuration.
- **Medium, corrected:** a race between approval decisions could escape the API's conflict mapping. Workflow transition failures now return `409` and the concurrent decision test confirms a single winner.
- **Medium, corrected:** the Policy Intelligence Streamlit page used an unsupported `min_chars` argument and raised at runtime. The page now validates the minimum query length after submission. History and audit pages also display explicit empty-state guidance.
- **Hygiene:** current-source credential-pattern scan returned no matches. This did not comprehensively audit untracked files or the full Git history; no conclusion is made about credentials that may have existed historically. `.env`, databases, SQLite sidecars, generated indexes, caches, and coverage outputs are ignored.

### Release verification results

- Python 3.12.5 on Windows; final `python -m pytest --cov=backend.app --cov-report=term-missing --cov-report=xml`: **178 passed, 1 upstream deprecation warning, 89% coverage** (4,189 statements; 453 missed). The final post-frontend-fix run took 206.06 seconds. See `docs/TESTING.md` for critical-path coverage details.
- `python -m compileall -q backend frontend app.py main.py`: passed. `python -m pip check`: no broken requirements. Hash-checking dry runs passed for `requirements.lock`, `requirements-backend.lock`, and `requirements-frontend.lock`.
- `python -m alembic upgrade head`, `current`, and `check` passed on the configured development database; current revision is **`75b26f9a92ba` (head)** and no schema drift was detected. An isolated temporary SQLite database passed full upgrade, downgrade to base, re-upgrade, and current checks. The migration test also passed within pytest.
- A read-only SQLite `integrity_check` on the development database returned `ok`; `foreign_key_check` found zero violations. Automated tests and the agent demo used isolated temporary databases. The performance smoke used its own temporary database and policy index.
- The original `python main.py` CLI completed all six mocked workflow steps, including the out-of-stock replacement and simulated refund fallback.
- `python -m backend.agent_demo` completed an isolated customer order lookup with a verified result. `backend.policy_demo` completed eight policy and approval scenarios; `backend.recovery_demo` completed ten retry, approval, restart, and escalation scenarios; `backend.verification_demo` completed refund/replacement verification, failure cases, restart recovery, and ordered audit history. These demos use fictional data and fake providers.
- Local UI inspection used a disposable SQLite database, local backend and Streamlit processes, and a fictional test account. Overview, workspace, history, enterprise explorer, policy, and audit navigation were exercised. It exposed and led to fixes for the Policy page exception and missing history/audit empty states. The fixed policy page rendered, enforced the minimum query length, and returned matching fake-index results; history/audit empty states and logout were rechecked in the browser. The AppTest login shell also passes. This was a browser smoke, not a complete human approval click-through.
- Performance smoke, seven in-process samples per action, local Python 3.12 / temporary SQLite / deterministic demo provider / fake embeddings (milliseconds, p50 and observed maximum):

  | Operation | p50 | Max |
  | --- | ---: | ---: |
  | Health | 1.74 | 5.48 |
  | Authentication | 108.40 | 143.39 |
  | Enterprise orders | 9.13 | 58.34 |
  | Fake FAISS policy search | 17.78 | 193.16 |
  | Deterministic agent execution | 378.19 | 520.97 |
  | Execution history | 5.99 | 8.09 |
  | Audit timeline | 11.85 | 29.25 |

  These local measurements do not predict production performance or live-provider latency.

### Deployment and external verification

- Separate backend/frontend Dockerfiles, `.dockerignore`, Compose networking/volumes/health checks, and a least-privilege GitHub Actions workflow are present. The CI YAML parsed locally. **Docker is not installed**, so Linux FAISS wheel compatibility, image builds, Compose startup, persistent-volume restart, and container end-to-end behavior remain unverified. The CI workflow has not run remotely.
- No OpenAI API key was configured, and no live API call was made. Reasoning, function calling, embedding generation, and live policy retrieval remain unverified; setup instructions are in `docs/DEPLOYMENT.md`.
- The GitHub workflow runs dependency checks, compilation, the full tests with coverage, isolated migration verification, and both Docker builds on pull requests and pushes to `main`; it has minimal `contents: read` permission and needs no provider secret.
- The repository remains a local/single-node demonstration. SQLite serializes writers, the login limiter is process-local, agent requests are synchronous, logout revocation is account-wide, and simulated refunds/replacements do not move money or ship goods. This is not a production-readiness claim.

## Post-release Extension 1 — Gemini multi-provider integration

### Revised current technology stack

The extension keeps the integrated Python 3.12, FastAPI, Streamlit, SQLAlchemy 2, SQLite, Alembic, Pydantic 2, LangGraph, and FAISS architecture. `google-genai` is added alongside the existing OpenAI SDK. No Stage 4 work, LangGraph redesign, RAG framework, or real payment provider is introduced. The old root `main.py` demonstration remains separate and unchanged.

### Provider and service architecture

`backend/app/providers.py` selects reasoning and embeddings independently from trusted server settings. `DEMO` remains deterministic. `LIVE` supports OpenAI or Gemini, with no provider fallback. Gemini implements the existing `ModelProvider` proposal boundary and uses manually declared function schemas with SDK automatic execution disabled. The existing graph validates function names/arguments and delegates to the same ownership, policy, approval, transaction, idempotency, verification, and audit services. The authenticated `GET /api/v1/runtime` reports non-secret provider/model identities and validated policy-index readiness to the Streamlit overview.

`GeminiProvider` translates system/user/tool/model messages, preserves function-call parts and required opaque signatures in checkpoints, correlates function responses, validates the `finish_resolution` payload with `FinishProposal`, records token usage when supplied, and maps Google errors to sanitized retry classifications. Private reasoning text is not persisted. `GeminiEmbeddingProvider` performs bounded batches with `RETRIEVAL_DOCUMENT` and `RETRIEVAL_QUERY` task types and validates count, dimension, finiteness, and non-zero vectors.

### Models, data handling, and isolation

The checked documentation defaults are stable `gemini-4-hydrogen` for reasoning and text-only `gemini-embedding-001` at 768 dimensions. Both are documented with a Free tier at the time checked. Google documents that Free-tier content may be used to improve products; demonstration policy and business records must remain fictional. No grounding, code execution, URL retrieval, or real external enterprise operation is enabled.

The Alembic revision `d33f5df817a2` adds `ai_provider`, `ai_model`, `embedding_provider`, and `embedding_identity` to durable executions. Existing executions receive `legacy`; resume with a different/unrecognized provider identity fails closed. Policy metadata already has a model string field, so Gemini identity includes provider/model/dimension/retrieval-encoding strategy there. The FAISS v2 manifest independently records provider, model, vector dimension, identity/configuration, source fingerprint, and checksums. Compatible v1 OpenAI/fake indexes remain readable when model and dimensions match. Ingestion and `--rebuild-only` reject incompatible stored vectors rather than relabeling them. Use the isolated paths `sqlite:///./data/xfactor-gemini.db` and `./data/policy-index-gemini` for the initial Gemini data set.

### Commands and demonstration data

Use the existing fictional repeatable seed followed by explicit provider ingestion:

```powershell
python -m alembic upgrade head
python -m backend.seed_demo
python -m backend.policy_ingest --provider gemini
```

OpenAI remains selectable using `--provider openai`; offline seeding is `python -m backend.policy_ingest --provider fake`. `--rebuild-only` reads only compatible stored vectors. Normal application startup performs no live ingestion. `python -m backend.gemini_smoke` makes no external requests; a separate run requires `--confirm-live` and is bounded to temporary fictional DB/index data, six reasoning calls, and 64 embedding inputs by default. The smoke sequence does not execute its standalone proposed tool-call probe; the full agent portion is a read-only order-status request.

### Testing and verification record

Run `python -m pip install -e ".[dev]"`, `python -m pip check`, `python -m compileall -q backend frontend app.py main.py`, `python -m pytest --cov=backend.app --cov-report=term-missing --cov-report=xml`, and isolated `python -m alembic upgrade head`, `current`, `check`, downgrade, and re-upgrade. Gemini tests mock the SDK; neither CI nor default pytest needs a Gemini/OpenAI credential. Automated tests and migration verification use temporary SQLite databases and separate FAISS paths; do not run tests against the configured development URL. No live Gemini call is made unless explicitly opted into the smoke command.

Extension 1 verification on Python 3.12.5 (Windows): the complete pytest suite passed **204 tests in 222.19 seconds with 88% total coverage** (4,598 statements, 574 missed). `compileall` and `pip check` passed. Hash-validated dry-run installs passed for `requirements.lock`, `requirements-backend.lock`, and `requirements-frontend.lock`. A fresh temporary SQLite database passed Alembic upgrade to `d33f5df817a2` (head), `current`, `check` with no drift, downgrade to `base`, re-upgrade, and `current`. The configuration-only `python -m backend.gemini_smoke` check passed and made no external API request. The unchanged root `python main.py` CLI completed all six mocked workflow steps and ended `COMPLETED`.

### Live smoke-test validation correction

The live smoke command previously printed the returned terminal status and compared `result.status.value` to lowercase `"completed"`. The application contract defines `ExecutionStatus.COMPLETED.value` as uppercase `"COMPLETED"`, so a completed run was incorrectly rejected after printing its status. The smoke gate now compares the enum contract directly and requires a successful `get_order_status` or `get_order_details` observation for the requested demo order, linked to independently `VERIFIED` read-only evidence. It rejects mutation or unsupported tools, mismatched orders, absent evidence, and failed or inconclusive verification. Failure diagnostics include only normalized status/tool/reason fields and omit exception text and provider metadata. Regression coverage is in `backend/tests/test_gemini_smoke.py`; live Gemini was not invoked during this correction.

### Gemini semantic retrieval diagnosis

The second live smoke report ended at the synthetic search with no matches. The earlier `10a19ef` correction did not modify `backend/app/policy` or embedding/index behavior; its diff changed smoke validation, tests, and docs. A reproducible date-boundary defect was found in the smoke fixture: it used local `date.today()` while policy eligibility compares against `datetime.now(UTC).date()`. At 2026-12-11 00:36 India time, local date was 2026-12-11 while UTC date was 2026-12-10. During that interval the fixture document is future-effective to the indexer, so the rebuilt FAISS index has zero vectors and search returns no matches before scoring. The fixture now uses the UTC date. The failed run did not retain its document date or index counts, so that exact runtime instance cannot be proven retrospectively; the code-level cause and a deterministic reproduction are confirmed.

Gemini embeddings remain `gemini-embedding-001`, 768 dimensions, `RETRIEVAL_DOCUMENT` for policy text and `RETRIEVAL_QUERY` for searches. This matches the [Gemini embedding docs](https://ai.google.dev/gemini-api/docs/embeddings), which identify the complementary retrieval task types and recommend 768/1536/3072 output dimensions. The provider validates vector count, dimension, finite values, and nonzero vectors. FAISS stores `IndexFlatIP` vectors after L2 normalization and normalizes query vectors before scoring, so the inner product is cosine similarity. The production similarity threshold remains configured at 0.15; the synthetic smoke now uses configured top-k and threshold rather than forcing a permissive threshold.

When the synthetic search has no matches, bounded diagnostics now report provider/model/task identities, document/chunk/version counts, eligible index count, FAISS dimensions and count, vector mapping count, query/document norms where embeddings exist, configured top-k/threshold, raw candidate IDs/scores, per-filter rejection counts, final match count, and provider budgets. An empty index does not trigger an extra query-embedding request solely for diagnostics; query norms are null and the diagnostic marks the query embedding as not generated. New deterministic tests compare FAISS scores to independent cosine calculations, verify mapping and normalization, exercise threshold/category rejection, test empty and future-effective indexes, and check sanitized smoke failure output. No live retrieval request was made in this correction.

### SQLite and future PostgreSQL considerations

SQLite remains a single-node demonstration database: it serializes writes and does not provide distributed row locks or multi-host coordination. The local approval leases and retry limits are not distributed consensus. PostgreSQL migration should preserve the current logical constraints, use UUID-native IDs and integer minor-unit amounts, retain UTC normalization, replace SQLite writer-locking with row-level locks/conditional updates, and review transaction/isolation behavior, indexes, migrations, connection-pool sizing, and JSON checkpoint compatibility. A PostgreSQL move is not implemented or verified here.

### Remaining limitations

No live Gemini reasoning, embedding, quota, tool-call, or retrieval request was made, so actual model behavior and representative semantic-retrieval quality remain unverified. Quota-versus-rate-limit classification uses reliable status/message text where available and otherwise fails conservatively. Docker is unavailable locally, so container runtime installation of the new SDK remains dependent on the existing locked backend image build. Existing `legacy` executions intentionally cannot resume using a newly selected provider. The service remains synchronous from the API caller's perspective, SQLite remains single-node, and simulated mutations are not real financial or shipping actions.

### F12 local release update

The earlier Docker-unavailable statements above record the state of the Gemini extension and early F12 inspection. Docker Desktop became available during F12. The backend and React/Nginx images built from locked dependencies and started in an isolated Compose project; both services became healthy. The backend reached Alembic `d33f5df817a2`, inserted fictional DEMO records and initialized a 20-chunk fake-embedding index. On restart, the seed inserted zero records and the existing index validated without a rebuild. A packaged React workflow completed a fictional approved replacement and verified one replacement, available inventory down one, reserved inventory up one, a persisted independent verification attempt and audit event. No persistent development database/index or genuine AI provider was used. See [deployment](DEPLOYMENT.md) and the [F12 roadmap record](frontend/IMPLEMENTATION_ROADMAP.md) for exact checks and remaining production limits.
