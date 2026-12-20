# Testing and coverage

## F12 packaged DEMO verification

F12 added `backend/tests/test_release_policy_init.py` for first-run initialization, restart validation and refusal to overwrite incomplete policy data. The packaged smoke uses `node web/scripts/verify-packaged.mjs` against an **isolated** `xfactor-f12-<8 hex>` Compose project with a temporary environment file and fresh named volumes. It provisions random fictional credentials, exercises customer submission, assigned approval and explicit customer resume through the packaged React origin, then checks one persisted replacement, stock deltas, independent verification, audit evidence, role denials, headers, same-origin requests and logout. It writes ignored screenshots to `web/test-results/f12/`. Never point this script at an existing project containing data; account provisioning and the replacement are intentional mutations of its isolated DEMO volumes.

The complete pre-F12 regression baseline was 262 backend, 251 frontend unit and 78 two-shard browser tests. F12 changed release infrastructure and policy initialization rather than the existing application workflows, so fresh F12 acceptance uses focused policy tests, frontend static checks, the packaged browser flow, Docker restart, and the existing CLI. The local container checks do not establish a passing GitHub-hosted CI run or genuine provider connectivity.

F11.2 HTTP evidence-disclosure regressions use a migrated temporary database and assert serialized responses across authorized and denied scopes. See `backend/tests/test_evidence_transport.py` and [Security Assessment](SECURITY_ASSESSMENT.md).

Run `cd web; npx playwright test e2e/zz-phase-b-workflow.spec.ts --workers=1` for the dedicated browser-driven replacement/refund and verifier-failure flow. It creates temporary migrated SQLite and FAISS files. The broader test results and scope are in [End-to-end Verification](END_TO_END_VERIFICATION.md).

## Commands

Install the hash-locked runtime and development dependencies, then install the project in editable mode:

```powershell
python -m pip install --require-hashes -r requirements.lock
python -m pip install --no-deps -e .
python -m pip check
python -m pytest
python -m pytest --cov=backend.app --cov-report=term-missing --cov-report=html --cov-report=xml
python -m compileall -q backend frontend app.py main.py
```

The default test suite uses temporary SQLite files and fake providers. It does not make live OpenAI calls or use the configured development database for test records. Policy tests use temporary index directories. Migration tests upgrade, downgrade, and re-upgrade an isolated database.

Gemini adapter tests mock SDK responses and never call Google. They cover provider selection, tool conversion, manual execution, continuation signatures, embedding task types, error classification, and response validation. Smoke validation tests cover exact terminal enum matching, successful read-only tool calls, authoritative evidence links, failed/inconclusive verification, and sanitized diagnostic output. `python -m backend.gemini_smoke` without `--confirm-live` checks local configuration and sends no API request.

## Coverage interpretation

The Stage 9 release run passed **178 tests with 89% total coverage across `backend.app` (4,189 statements, 453 missed)**, exceeding the 80% target. Critical exercised areas include database constraints (92%+ type coverage, 100% models), policy indexing (92%), audit (93%), authentication routes (94%), readiness (100%), and application setup (95%). Lower coverage remains in execution routes (70%), enterprise resource routes (64%), policy routes (73%), approval workflow (79%), and external OpenAI provider branches (74%). Read the terminal `MISS` column or local `htmlcov/index.html` to inspect unexecuted paths. Coverage is a diagnostic, not proof of security: provider integration, filesystem corruption, additional race windows, and deployment still need targeted review. No modules are excluded merely to improve the total.

## Important test categories

- Model constraints, SQLite foreign keys, exact Decimal/minor-unit conversion, and Alembic history.
- Enterprise tool validation, ownership binding, idempotent refunds/replacements, stock and refund races.
- Agent limits, untrusted prompt/tool output, provider error handling, policy evidence, checkpoint recovery, resume leases, verification failures, and audit ordering.
- Authentication, roles/scopes, expiry, logout invalidation, rate limits, request size, execution replay, approval decisions, and readiness behavior.
- Streamlit AppTest login shell and actual local-browser workflow smoke when those processes are available.

Runtime/readiness regression coverage also verifies that liveness avoids database initialization, SQLite readiness does not create absent files/directories, and authenticated runtime/provider status routes do not call AI clients. Runtime and policy readiness are checked against valid, empty, missing, corrupt, stale, provider-incompatible, and dimension-incompatible synthetic FAISS indexes using temporary databases. Dashboard summary tests compare empty, customer-owned, approver-scoped, and administrator-global counts against persisted rows. All test data remains under pytest temporary paths.

## F4.2 analytics verification

Analytics API tests use only Alembic-migrated temporary SQLite files. They assert exact customer A/customer B/assigned approver/admin totals, empty approver scope, current status distributions, zero-filled date buckets, verification-attempt counts (including multiple attempts on one execution), validation of the 7/30/90-day presets, half-open UTC boundaries under a fixed injected clock, recent-activity limits and deterministic tie ordering, authentication, and omission of raw request/checkpoint fields. The isolated Playwright FastAPI harness persists synthetic records with different customers, statuses, and UTC ages; it verifies actual API aggregate values and date-range changes from the browser. Mocked responses are used only for controlled analytics empty and independent-failure states.

No migration or database index is introduced. The recorded isolated SQLite query plan scans execution rows for grouped aggregation and scans/sorts matching execution rows for recent activity; temporary B-trees are used for grouping/order. This is a documented scale limitation because the proposed `(created_at, id)` index was declined for this stage. Tests never open the development database or persistent policy index.

## CI

`.github/workflows/ci.yml` installs Python 3.12, checks dependency consistency and Python compilation, runs pytest with coverage reporting, verifies Alembic upgrades/check/downgrade/re-upgrade against `/tmp` SQLite, checks the React unit/build/contract gates, runs two serial Playwright shards, and builds both Docker images before an isolated packaged DEMO smoke. It uses fake embeddings and needs no OpenAI or Gemini API key. It has not been run on GitHub from this local task; a local YAML parse or image build is not a remote CI result.

## Development database protection

Before running tests, the test fixtures create fresh database and policy-index paths under pytest's temporary directory. Do not set a test fixture to `.env`'s `DATABASE_URL`; test-side engine creation is scoped to fixture URLs. Run standalone Alembic commands only when you intentionally mean to apply a migration to the configured development database. The final audit records the database used for each migration check.

## F4.0 verification — 2026-12-13

- Backend: `python -m pytest --cov=backend.app --cov-report=term-missing --cov-report=xml` passed **214 tests** with **88% statement coverage**. One existing AnyIO/pytest deprecation warning recommends `CallSpec` for a future pytest 10 release; no test failed. `python -m compileall -q backend frontend app.py main.py` and `python -m pip check` passed.
- Alembic CLI: upgrade to `d33f5df817a2 (head)`, current, and `alembic check` passed against a disposable SQLite database under a temporary directory; no new upgrade operations were detected. No development database was migrated.
- Frontend: `npm ci`, lint, typecheck, 84 unit/component tests, coverage (88.85% statements, 80.48% branches, 89.58% functions, 92.35% lines), production build, 21 Playwright tests, formatting, dependency-tree check, and OpenAPI generation/drift check passed. The production build emitted no warnings.
- Dependency audits: `npm audit --omit=dev` found zero vulnerabilities. Full `npm audit` reports the known moderate GHSA-hhx9-57xq advisory in development-only `@hey-api/openapi-ts@0.90.10`; npm's offered fix is a breaking forced upgrade. A trial of the minimum patched generator release introduced additional high/critical transitive findings, so it was reverted and the original lockfile restored. No dependency changes remain.
- Gemini smoke validation was exercised through mocked pytest tests. `python -m backend.gemini_smoke` also passed in configuration-only mode with DEMO set and provider keys blank; it reported that no external request was made. Live Gemini/OpenAI smoke commands were not run. Health/runtime requests were asserted not to call providers. All application and migration tests used isolated temporary databases and policy-index directories; no persistent database or FAISS index was accessed or changed.

## F5.0 authorization and money regressions

`backend/tests/test_resource_contracts.py` exercises actual temporary-database HTTP requests for authentication, revocation, all three global operator routes, own and cross-customer orders, indirect financial lists, single/multiple/empty approver scopes, execution totals and audit/verification boundaries. It also checks every new exact field through the supported storage maximum, legacy numeric types, OpenAPI required/string/number properties, and role-specific Streamlit compatibility. Enterprise tool tests add exact 0.10/0.20 partial refunds, replay and a one-cent excess rejection, retaining existing invalid input, concurrency, approval and independent verification tests. See the [F5.0 audit](RESOURCE_AUTHORIZATION_AND_MONEY.md) and final roadmap record.
