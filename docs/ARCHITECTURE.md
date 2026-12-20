# Architecture and component responsibilities

The audit query service retains persisted evidence for internal checks. F11.2 projects explicit public responses at the FastAPI boundary, leaving verifier and audit persistence unchanged. See [Security Assessment](SECURITY_ASSESSMENT.md).

The isolated full workflow, transaction effects and limitations are recorded in [End-to-end Verification](END_TO_END_VERIFICATION.md).

## Runtime boundaries

```mermaid
flowchart TB
    Browser[User browser] --> Proxy[React assets and Nginx same-origin proxy]
    Proxy -->|HTTP /api/v1| FastAPI[FastAPI /api/v1]
    FastAPI --> Authentication[JWT account and role resolution]
    Authentication --> Services[Agent, approval, resource, audit services]
    Services --> Graph[LangGraph bounded state machine]
    Graph --> Factory[Trusted provider factory]
    Factory --> Demo[Deterministic demo provider]
    Factory --> OpenAI[OpenAI reasoning provider]
    Factory --> Gemini[Gemini reasoning provider]
    Graph --> Catalog[Validated allowlisted tool catalog]
    Catalog --> Enterprise[Enterprise service layer]
    Enterprise --> SQLite[(SQLite + Alembic schema)]
    Graph --> Search[Policy search]
    Search --> Embeddings[Fake, OpenAI, or Gemini embeddings]
    Search --> FAISS[Checksummed local FAISS generations]
    Search --> SQLite
    Graph --> Approval[Approval request and lease service]
    Approval --> SQLite
    Graph --> Verification[Independent verification service]
    Verification --> SQLite
    Audit[Audit query service] --> SQLite
```

`web/` owns the primary React role workspaces. Nginx serves its production bundle and proxies same-origin `/api/v1` and `/health` to FastAPI. The backend is not published to the host in Compose. The earlier `app.py` and `frontend/` Streamlit implementation is deprecated and retained for existing tests; it is not part of the primary runtime image. FastAPI route modules validate transport data, derive the caller from a signed token, apply role and tenant checks, and delegate work. Agent code only receives a `TrustedCustomerContext` built from the authenticated account. Tool schemas are strict and use an allowlist. Enterprise services own business rules and transaction boundaries. The audit and verification modules independently query persisted outcomes.

## Release initialization and ownership

The backend entrypoint applies Alembic revisions before serving requests. In DEMO mode it idempotently inserts missing fictional enterprise records and initializes a new fake-embedding policy corpus/index. On subsequent starts it validates an existing index against SQLite and refuses implicit repair of stale or incomplete policy data. Login accounts are provisioned separately with operator-entered passwords and explicit customer/approver scope. SQLite and FAISS use separate named volumes; the single backend process owns migrations, writes, checkpoint leases and the in-process login limiter. Compose publishes only the React proxy on a loopback host port. The isolated container runtime and packaged DEMO replacement were verified locally; see [deployment](DEPLOYMENT.md) for the tested configuration and remaining production limits.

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

`EXECUTION_MODE=DEMO` explicitly selects deterministic `DemoProvider` and `FakeEmbeddingProvider`. In `LIVE`, `AI_PROVIDER` selects OpenAI or Gemini reasoning and `EMBEDDING_PROVIDER` independently selects OpenAI or Gemini embeddings. `backend.app.providers` is the selection boundary; LangGraph and enterprise service contracts remain provider-neutral. Gemini declares functions manually with automatic SDK execution disabled. Proposals return through the existing argument validation, ownership, policy, approval, transaction, verification, and audit boundaries.

Gemini function-call checkpoints store the original function-call parts and opaque signatures only; free-form thought text is not retained. Execution rows record provider/model identities so incompatible resumption is rejected. Legacy `legacy` executions fail closed under a new provider selection.

Policy documents and embeddings live in SQLite. FAISS generations are atomic and record provider, model, dimensions, encoding identity, checksums, and source fingerprint. Gemini uses retrieval-document/query tasks. Ingestion and rebuild reject incompatible stored vectors. Use separate SQLite and FAISS paths for Gemini when previous vectors exist. Compatible legacy OpenAI/fake index generations can still be read when their model and dimension match.

## Legacy application boundary

`main.py`, `agent/`, and `tools/` contain the original hackathon CLI implementation and its deterministic simulated workflow. They are kept intact as a separate demonstration. The current authenticated application lives under `backend/app/` and `web/`; the legacy CLI is not the web application's runtime path.

## Operational limits

SQLite serializes writers. The application is intended for local or single-node demonstration use. Long model calls occupy an API worker. No background execution queue, multi-host coordination, payment gateway, shipment provider, or shared vector-index service is implemented. PostgreSQL migration considerations remain documented in `PROJECT_AUDIT.md`.

## Runtime and readiness contracts

`GET /health` is a liveness response and does not initialize a database engine, check schema state, or call an AI provider. `GET /health/ready` checks only database availability with a bounded SQLite connection attempt; it performs no migration or record writes. For a file-backed SQLite URL, the check first requires an existing database file so a health request cannot create the database or its parent directory. A missing/unavailable database returns `503`; configured AI and policy retrieval remain optional capabilities and do not make overall application readiness fail.

Authenticated runtime responses report `DEMO` versus `LIVE`, provider/model identity, required credential configuration, and connectivity as `not_applicable` for deterministic demo providers or `unknown` for live providers. Live connectivity is never inferred from a configured key or constructed client. The existing `live_ai` field is retained as a deprecated mode-selection compatibility field; it is true only when `execution_mode` is `LIVE`. The explicit `agent_execution_status` differentiates demo availability, configured-but-unverified live providers, and missing reasoning credentials. Enterprise payment, refund, and shipment effects remain simulated in both modes.

`PolicyIndexAvailabilityCache` runs the same `PolicyVectorIndex._load` checks used by retrieval, including manifest compatibility, checksums, FAISS dimensions/count, active policy fingerprint, and chunk mapping. Runtime and policy readiness share per-application snapshots with a two-second maximum age to avoid repeatedly reading and hashing the full FAISS generation for every runtime request. Status can therefore lag a local policy/index change by up to two seconds; each actual policy search revalidates the index before returning results. Availability distinguishes ready, unconfigured, empty, missing, corrupt, stale, and incompatible states without exposing paths or exception text. Status requests make no embedding-provider calls and never rebuild the index.

## F4.2 dashboard analytics

The authenticated read-only `GET /api/v1/dashboard/analytics` route aggregates `AgentExecution` and `VerificationRecord` data in SQL. Execution queries apply the caller's customer scope before grouping by current status and SQLite UTC calendar date. Recent executions share that scope and date window, sort by `(created_at DESC, id DESC)`, and return at most 10 safe fields. Verification attempts join their execution before aggregation so authorization follows execution ownership; attempt records are counted separately and filtered on `verified_at`.

The frontend's lazy `AnalyticsSection` is loaded only with the protected Overview route. It owns the 7/30/90-day selection and the session-and-range-scoped TanStack Query. Recharts stays in the analytics chunk rather than the login or application shell. The API returns zero-filled UTC daily buckets only after a successful query. No approval-record, duration, success-rate, revenue, AI-latency, provider-cost, or infrastructure-telemetry metric is inferred.

The existing schema is unchanged. An isolated SQLite query-plan inspection showed table scans for execution aggregation and recent activity, with temporary B-trees for grouping and sorting; the narrow `(created_at, id)` index was proposed but not authorized in F4.2. This is acceptable for the demonstration dataset, but analytics request cost grows with persisted execution history. Reassess the query plan and obtain schema approval before adding an index for larger histories. PostgreSQL migration should replace SQLite's `date()` bucketing with explicit UTC conversion and inspect equivalent indexes and plans.

## F5.0 resource and monetary boundary

Products, inventory and warehouses now require ADMIN at the HTTP boundary. Customer and approver resource reads continue to follow persisted order/customer links. Order limits are applied in SQL after scope. Typed resource models add required fixed-two-decimal string fields alongside legacy numeric money fields. Integer-cent persistence and internal Decimal tool, approval, checkpoint, verification and audit representations remain unchanged. No schema or index changes are needed. See [the endpoint and monetary audit](RESOURCE_AUTHORIZATION_AND_MONEY.md).

## F8.0 approval boundary

Human decisions use the existing SQLite writer transaction. The service now rechecks an HTTP approver's persisted active role and customer assignment under that lock, binds a pending decision to the paused execution and binds resume to the execution's exact pending approval ID. Approval decision, execution state and audit append remain transactional; a simulated audit failure rolls them all back. The customer resume path retains checkpoint/provider compatibility, lease and operation-idempotency safeguards. No schema, migration, index, worker, distributed lock or automatic resume was introduced. See [the lifecycle audit](APPROVAL_AUTHORIZATION_AND_LIFECYCLE.md).
