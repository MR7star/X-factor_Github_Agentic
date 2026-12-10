# Architecture and component responsibilities

## Runtime boundaries

```mermaid
flowchart TB
    Browser[User browser] --> Streamlit[Streamlit pages]
    Streamlit -->|HTTP only| FastAPI[FastAPI /api/v1]
    FastAPI --> Authentication[JWT account and role resolution]
    Authentication --> Services[Agent, approval, resource, audit services]
    Services --> Graph[LangGraph bounded state machine]
    Graph --> Model[DemoProvider or OpenAIProvider]
    Graph --> Catalog[Validated allowlisted tool catalog]
    Catalog --> Enterprise[Enterprise service layer]
    Enterprise --> SQLite[(SQLite + Alembic schema)]
    Graph --> Search[Policy search]
    Search --> Embeddings[Fake demo or OpenAI embeddings]
    Search --> FAISS[Checksummed local FAISS generations]
    Search --> SQLite
    Graph --> Approval[Approval request and lease service]
    Approval --> SQLite
    Graph --> Verification[Independent verification service]
    Verification --> SQLite
    Audit[Audit query service] --> SQLite
```

`app.py` owns Streamlit page navigation and login presentation. `frontend/api.py` is a standard-library HTTP client; frontend modules do not import SQLAlchemy or agent internals. FastAPI route modules validate transport data, derive the caller from a signed token, apply role and tenant checks, and delegate work. Agent code only receives a `TrustedCustomerContext` built from the authenticated account. Tool schemas are strict and use an allowlist. Enterprise services own business rules and transaction boundaries. The audit and verification modules independently query persisted outcomes.

## Execution and transaction boundaries

An agent execution is persisted before provider work. Checkpoints exclude bearer tokens, API keys, and free-form hidden reasoning. Each model turn and tool call is bounded by configured time, retry, iteration, and call limits. A proposed mutation first performs server-side ownership and eligibility checks, then persists a payload-bound approval. Approval consumption and simulated enterprise mutation occur in one database transaction; each mutation uses a business idempotency key. After commit, an independent session verifies the operation. The terminal checkpoint and audit status are persisted separately through the execution repository.

SQLite write paths acquire the writer lock before reads that determine mutation eligibility. Unique constraints and conditional state transitions protect idempotency and approval decisions. Resume and recovery claims use an expiring lease plus a random lease token. This protects against competing operations within the local single-node database; it is not distributed locking.

## Database relationships

```mermaid
erDiagram
    CUSTOMER ||--o{ ORDER : places
    ORDER ||--|{ ORDER_ITEM : contains
    PRODUCT ||--o{ ORDER_ITEM : referenced_by
    ORDER ||--o{ PAYMENT : paid_by
    PAYMENT ||--o{ REFUND : refunded_by
    PRODUCT ||--o{ INVENTORY : stocked_as
    WAREHOUSE ||--o{ INVENTORY : stores
    ORDER_ITEM ||--o{ REPLACEMENT : replaced_by
    REPLACEMENT ||--|{ REPLACEMENT_ALLOCATION : reserves
    INVENTORY ||--o{ REPLACEMENT_ALLOCATION : allocated_from
    CUSTOMER ||--o{ AGENT_EXECUTION : requests
    APP_USER o|--o{ AGENT_EXECUTION : initiates
    AGENT_EXECUTION ||--o{ APPROVAL_REQUEST : pauses_for
    AGENT_EXECUTION ||--o{ EXECUTION_AUDIT_EVENT : records
    AGENT_EXECUTION ||--o{ VERIFICATION_RECORD : verifies
    CUSTOMER ||--o{ APP_USER : account_link
    APP_USER }o--o{ CUSTOMER : approver_scope
    POLICY_DOCUMENT ||--|{ POLICY_CHUNK : contains
```

Prices, totals, payments, and refunds are stored in exact integer minor units through the `MinorUnits` type and exposed as `Decimal`. IDs are UUIDs. UTC-aware timestamps are normalized by `UTCDateTime`. SQLite foreign keys are enabled for every connection. Alembic revisions, not `create_all()`, create or evolve the application schema.

## Provider selection and policy index

`EXECUTION_MODE=DEMO` explicitly selects deterministic `DemoProvider` and `FakeEmbeddingProvider`. `EXECUTION_MODE=LIVE` selects `OpenAIProvider` and an OpenAI embedding provider only when its key and supported model are configured. A missing live provider is surfaced as unavailable; it is never replaced by a fake provider. Policy documents and their embeddings live in SQLite. FAISS generations live on disk, use an atomic `CURRENT` pointer, and include checksums and a source fingerprint to reject stale, incompatible, or corrupted data.

## Legacy application boundary

`main.py`, `agent/`, and `tools/` contain the original hackathon CLI implementation and its deterministic simulated workflow. They are kept intact as a separate demonstration. The current authenticated application lives under `backend/app/` and `frontend/`; the legacy CLI is not the web application's runtime path.

## Operational limits

SQLite serializes writers. The application is intended for local or single-node demonstration use. Long model calls occupy an API worker. No background execution queue, multi-host coordination, payment gateway, shipment provider, or shared vector-index service is implemented. PostgreSQL migration considerations remain documented in `PROJECT_AUDIT.md`.
