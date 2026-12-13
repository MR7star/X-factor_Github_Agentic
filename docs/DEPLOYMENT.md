# Deployment and troubleshooting

The supported deployment artifact is a local/demo Docker Compose setup. It is not a production-ready multi-host deployment. Docker execution verification was unavailable in the recorded development environment because the Docker CLI was not installed; see the Stage 9 audit for exact verification status.

## Local run

From the repository root, use Python 3.12:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --require-hashes -r requirements.lock
python -m pip install --no-deps -e .
Copy-Item .env.example .env
$env:EXECUTION_MODE = "DEMO"
$env:AUTH_SIGNING_KEY = (python -c "import secrets; print(secrets.token_urlsafe(48))")
python -m alembic upgrade head
python -m backend.seed_demo
python -m backend.policy_ingest --provider fake
```

Start the API and Streamlit from separate terminals with the same database and authentication key:

```powershell
uvicorn backend.app.main:app --reload --port 8000
```

```powershell
$env:API_BASE_URL = "http://127.0.0.1:8000"
streamlit run app.py
```

## Compose configuration

Docker Compose requires `AUTH_SIGNING_KEY`; it does not contain a sample privileged credential. The default Compose environment is production-mode configuration with demo providers. The generated secret below exists only in the current PowerShell process:

```powershell
$env:AUTH_SIGNING_KEY = (python -c "import secrets; print(secrets.token_urlsafe(48))")
$env:EXECUTION_MODE = "DEMO"
docker compose build
docker compose up -d
```

Migrate, seed the fictional data, and publish the policy index before provisioning accounts:

```powershell
docker compose exec backend python -m alembic upgrade head
docker compose exec backend python -m backend.seed_demo
docker compose exec backend python -c "from backend.seed_demo import DEMO_CUSTOMER_IDS; print('River:', DEMO_CUSTOMER_IDS[0]); print('Avery:', DEMO_CUSTOMER_IDS[1])"
docker compose exec backend python -m backend.policy_ingest --provider fake
```

Provision a customer and a scoped approver. The CLI prompts for a password without echoing it:

```powershell
docker compose exec backend python -m backend.provision_account --email river@example.test --role CUSTOMER --customer-id <river-uuid>
docker compose exec backend python -m backend.provision_account --email reviewer@example.test --role APPROVER --scope-customer-id <river-uuid> --scope-customer-id <avery-uuid>
```

The dashboard is at `http://127.0.0.1:8501`. The backend has no host-published port; Streamlit communicates with `http://backend:8000` on a dedicated Compose network. Backend and frontend run as non-root users. SQLite and FAISS files use persistent named volumes.

Common service commands:

```powershell
docker compose ps
docker compose logs -f backend frontend
docker compose restart backend
docker compose down
```

`docker compose down` preserves named data volumes. Do not use `docker compose down -v` unless intentionally destroying demonstration database and index data.

## Live AI mode

Live mode has not been tested in this environment. When a user with access to a valid key authorizes a bounded provider smoke test, supply `OPENAI_API_KEY` through a secret manager or process environment (never an image build argument), configure supported OpenAI models, and rebuild a compatible policy index:

```powershell
$env:EXECUTION_MODE = "LIVE"
$env:OPENAI_API_KEY = "<provide-through-a-secure-secret-store>"
docker compose up -d --build
docker compose exec backend python -m backend.policy_ingest --provider openai
```

Do not put the key into command history or committed Compose files. In live mode missing credentials, unsupported embeddings, or missing/stale policy data fail visibly; there is no fake-provider fallback. Enterprise mutations remain simulated.

## Troubleshooting

- **Backend unhealthy:** inspect `docker compose logs backend`; verify migrations have run and the data volume is writable by the non-root user.
- **Policy unavailable:** confirm the index and source documents use the same embedding model, then rerun the configured ingestion command.
- **Login reports unavailable:** check the signing key is present, unique, and at least 32 characters. Test marker values are accepted only when `APP_ENV=test`.
- **Approver sees no requests:** verify the account has an explicit scope for the request's customer and sign out/in after scope changes.
- **SQLite locked:** the database serializes writers; avoid running multiple backend containers against the same file. Retry bounded transient failures and inspect long-running requests.
- **FAISS import/build issue:** verify that the Linux platform and Python 3.12 have a compatible `faiss-cpu` wheel. The current Windows environment did not have Docker, so Linux image compatibility remains to be checked by CI.

## Gemini configuration

The model defaults checked against Google's current documentation on 2026-12-10 are stable, function-calling-capable `gemini-4-hydrogen` and text-only `gemini-embedding-001` at 768 dimensions. Both have a Free tier in the current pricing documentation. Google documents different data handling for that tier: Free-tier content may be used to improve products. Use fictional data only. References: [models](https://ai.google.dev/gemini-api/docs/models/gemini-4-hydrogen), [manual function calling](https://ai.google.dev/gemini-api/docs/function-calling), [embeddings](https://ai.google.dev/gemini-api/docs/embeddings), [pricing and data terms](https://ai.google.dev/gemini-api/docs/pricing), [Python SDK](https://googleapis.github.io/python-genai/).

Set values in the server-side `.env` (do not use a request or frontend to select providers):

```env
EXECUTION_MODE=LIVE
AI_PROVIDER=gemini
EMBEDDING_PROVIDER=gemini
GEMINI_API_KEY=<your-server-side-key>
GEMINI_MODEL=gemini-4-hydrogen
GEMINI_EMBEDDING_MODEL=gemini-embedding-001
GEMINI_EMBEDDING_DIMENSION=768
DATABASE_URL=sqlite:///./data/xfactor-gemini.db
POLICY_INDEX_DIRECTORY=./data/policy-index-gemini
```

Install and initialize the isolated database/index:

```powershell
python -m pip install --require-hashes -r requirements-backend.lock
python -m alembic upgrade head
python -m backend.seed_demo
python -m backend.policy_ingest --provider gemini
uvicorn backend.app.main:app --reload
```

Run Streamlit separately with `streamlit run app.py`; it gets non-secret runtime details from authenticated `GET /api/v1/runtime` and cannot modify server provider selection. Policy ingestion supports `--provider fake|openai|gemini`; `--rebuild-only` rejects incompatible vector spaces. Startup never automatically ingests.

The public `/health` endpoint reports process liveness only and is independent of database/provider availability. `/health/ready` checks the configured database without writing records or running migrations; a missing file-backed SQLite database remains missing and returns `503` until initialized by the operator. It does not require AI credentials or a policy index, since login and enterprise reads remain available when those optional agent capabilities are degraded. Authenticated runtime output describes `LIVE` provider selection and credential configuration separately from connectivity; provider connectivity remains unknown until an explicitly authorized operation is attempted.

The smoke command is a local configuration check unless explicitly opted in:

```powershell
python -m backend.gemini_smoke
python -m backend.gemini_smoke --confirm-live --max-reasoning-calls 6 --max-embedding-inputs 64
```

The second command requires explicit consent, caps at eight reasoning calls and 128 embedding inputs, and defaults to six calls and 64 inputs. It creates temporary DB/index paths and fictional data, probes manual function proposal/response without executing the proposed operation, retrieves a synthetic policy, then runs a read-only seeded order-status request through the graph. A returned operation proposal does not itself execute an enterprise tool. No actual external smoke request was made during this integration.

OpenAI remains supported with `AI_PROVIDER=openai` and/or `EMBEDDING_PROVIDER=openai`; `DEMO` remains deterministic. Selected provider credentials are independent, and the app never silently falls back between providers.
