# Deployment and local release operations

## Verified scope

F12 built and started the React/Nginx frontend and FastAPI backend in a disposable Compose project with separate named SQLite and FAISS volumes. Both containers became healthy. A packaged browser test completed a fictional approved replacement, then confirmed exactly one replacement, available inventory down one, reserved inventory up one, independent verification and audit evidence through the public proxy. Backend restart inserted zero seed records and validated the existing 20-chunk policy index. This is a **containerized local DEMO release**, not an internet-facing production certification. Do not expose it to the internet without the controls below.

## Prerequisites and isolation

- Docker Desktop on Windows with the Linux engine running, or Docker Engine and Compose on Linux.
- Sufficient disk for Python, Node build dependencies, FAISS and persistent SQLite volumes.
- A unique `AUTH_SIGNING_KEY` of at least 32 characters supplied through the process environment or a protected secret store. Do not commit it or use a sample key.
- A distinct Compose project name for each disposable verification environment. Compose prefixes named volumes with that project name. Never attach your development database or index paths to release verification.

Compose fixes `APP_ENV=production` and `DEBUG=false`. `.env.example` documents local variables; do not overwrite an existing `.env`. Compose automatically reads a local `.env` if one exists, so inspect its nonsecret mode/port settings before startup and explicitly supply the signing key in the process environment. The backend has no host-published port. React/Nginx is bound to `127.0.0.1:8080` by default; `WEB_PORT` changes only that host port.

## Build and start a fresh DEMO project

From the repository root in PowerShell:

```powershell
$env:AUTH_SIGNING_KEY = (python -c "import secrets; print(secrets.token_urlsafe(48))")
$env:EXECUTION_MODE = "DEMO"
docker compose -p xfactor-demo config
docker compose -p xfactor-demo build
docker compose -p xfactor-demo up -d
docker compose -p xfactor-demo ps
docker compose -p xfactor-demo logs --tail=100 backend frontend
```

The backend entrypoint runs `alembic upgrade head` before startup. In `EXECUTION_MODE=DEMO` it runs the idempotent fictional seed and initializes a fresh fake-embedding policy corpus/index. On a restart it validates the existing FAISS generation against SQLite and refuses to overwrite missing, stale, corrupt or incompatible persistent policy data. An incomplete first run requires an operator to inspect the volume and repair the index explicitly. In LIVE mode the entrypoint does not seed or ingest policy data. Neither mode silently resets the database.

Check the migration revision and same-origin health routes:

```powershell
docker compose -p xfactor-demo exec backend python -m alembic current
Invoke-WebRequest http://127.0.0.1:8080/health
Invoke-WebRequest http://127.0.0.1:8080/health/ready
Invoke-WebRequest http://127.0.0.1:8080/
```

Expected Alembic head is `d33f5df817a2`. `/health` reports liveness; `/health/ready` checks actual database connectivity. Policy readiness is a separate authenticated runtime capability and is not implied by database readiness. Direct navigation to React routes should return the SPA shell, while `/api/v1` reaches FastAPI through Nginx with the bearer header forwarded.

For a repeatable **isolated** packaged workflow check, choose a fresh `xfactor-f12-<8 hex>` project and a protected temporary environment file containing only a newly generated `AUTH_SIGNING_KEY`. Set `XF_COMPOSE_PROJECT` and `XF_COMPOSE_ENV_FILE` to those values, build and start that project with `docker compose --env-file $env:XF_COMPOSE_ENV_FILE -p $env:XF_COMPOSE_PROJECT up -d --build --wait`, then run `node web/scripts/verify-packaged.mjs`. The script provisions fictional accounts, performs one approved replacement and writes screenshots to the ignored `web/test-results/f12/` directory. It must never be run against a project with data you intend to keep. `docker compose --env-file $env:XF_COMPOSE_ENV_FILE -p $env:XF_COMPOSE_PROJECT down` stops the test services while preserving their named volumes.

## Fictional accounts

No password is embedded in an image or created by startup. Print the deterministic customer UUIDs, then provision accounts interactively; the provisioner prompts for a 12+ character password without echoing it. The approver must have an explicit customer assignment.

New customers without existing enterprise records can instead choose **Sign up** on the React login page. `CUSTOMER_SIGNUP_MODE=DEMO_ONLY` permits self-service registration in DEMO deployments only. `DISABLED` prevents all self-service registration; `ENABLED` explicitly permits registration in LIVE mode as well. LIVE registration does not verify email ownership, so leave it disabled unless your deployment can accept self-asserted identities. Existing customer records and approver or administrator access must still be provisioned by an operator.

```powershell
$customerIds = (docker compose -p xfactor-demo exec -T backend python -c "from backend.seed_demo import DEMO_CUSTOMER_IDS; print(*DEMO_CUSTOMER_IDS)") -split '\s+'
$riverId, $averyId = $customerIds[0], $customerIds[1]
docker compose -p xfactor-demo exec backend python -m backend.provision_account --email river@example.test --role CUSTOMER --customer-id $riverId
docker compose -p xfactor-demo exec backend python -m backend.provision_account --email avery@example.test --role CUSTOMER --customer-id $averyId
docker compose -p xfactor-demo exec backend python -m backend.provision_account --email reviewer@example.test --role APPROVER --scope-customer-id $riverId --scope-customer-id $averyId
docker compose -p xfactor-demo exec backend python -m backend.provision_account --email admin@example.test --role ADMIN
```

Provisioning refuses an existing email; repeat seed/startup does not reset an account or its password. These addresses are fictional local examples, not safe public credentials. Use [the demonstration guide](DEMO_GUIDE.md) for supported orders and role flow.

## Policy/index recovery

The source documents are `backend/policies/*.md`. Startup will not silently rebuild an existing index. If a crash occurred after SQLite ingestion but before FAISS publication, inspect logs and the volume before explicitly rebuilding from stored vectors:

```powershell
docker compose -p xfactor-demo exec backend python -m backend.policy_ingest --provider fake --rebuild-only
docker compose -p xfactor-demo restart backend
```

If source documents changed, a reviewed `python -m backend.policy_ingest --provider fake` performs ingestion and publishes a compatible generation. Keep the database and index backed up together. The index loader rejects mismatched provider/model/dimension, corrupt files and stale fingerprints. Do not use a DEMO index with LIVE embeddings.

## Stop, inspect and back up

```powershell
docker compose -p xfactor-demo logs -f backend frontend
docker compose -p xfactor-demo stop
docker compose -p xfactor-demo down
```

`stop` and `down` preserve named volumes. Do **not** use `down -v` against a project containing data you need. Before an upgrade or index repair, stop writes and make a consistent offline copy of both the project’s enterprise-data and policy-index volumes using your host’s supported backup procedure. Test restore with a different Compose project and validate the Alembic revision and FAISS index before routing users. No automated backup, restore or retention job is included.

## Optional LIVE configuration

LIVE needs separate volumes/project, credentials supplied as server secrets, compatible reasoning and embedding models, and an explicitly initialized policy corpus. Set `EXECUTION_MODE=LIVE`, `AI_PROVIDER` and `EMBEDDING_PROVIDER` to `openai` or `gemini`, and supply the corresponding `OPENAI_API_KEY` or `GEMINI_API_KEY`. Run `backend.policy_ingest --provider openai|gemini` only after authorization; ingestion makes external embedding calls. Do not reuse the DEMO database/index, change a provider against a populated embedding space, or place keys in frontend build arguments. Configured keys alone do not prove connectivity. LIVE provider calls were not authorized or executed for F12. Financial effects remain simulated.

## Security and operating limits

Nginx serves production React assets and same-origin `/api/v1` and `/health`, with a 1 MiB proxy body limit, bounded agent timeout, static cache policy, CSP, frame denial, MIME sniffing protection and referrer policy. FastAPI enforces its own body limit and authorization. The packaged smoke verified these headers, proxy authorization, direct SPA routes and blocked public OpenAPI documentation paths. The CSP permits inline styles required by the current React/Radix presentation; it does not permit inline scripts or off-origin connections. The frontend serves local HTTP only: terminate TLS at a reviewed trusted ingress before any internet-facing deployment. The backend’s login limiter is per process and SQLite serializes local writers; this Compose file runs one backend instance. Multi-host operation, shared throttling, monitoring, alerting, disaster recovery, prompt-injection resistance, formal accessibility and Python vulnerability inventory require separate work. The known two moderate development-only npm advisories remain documented in [security assessment](SECURITY_ASSESSMENT.md).

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `docker` not found | Install/start Docker Desktop or Docker Engine, then rerun `docker info`. No container result can be inferred from local Python/npm checks. |
| Backend unhealthy | Read backend logs, confirm signing key, writable named volumes, Alembic head and policy initialization outcome. |
| Index validation fails | Preserve volumes; inspect SQLite and FAISS state, then use explicit rebuild only after confirming the provider and embedding space. |
| Login unavailable | Provision the account interactively; verify the signing key and backend readiness. |
| Approver queue empty | Confirm customer assignment and a pending unexpired approval. |
| Agent request times out | Inspect the bounded agent timeout and Nginx proxy timeout. Do not blindly replay a request after an unknown outcome; reconcile by reading its execution record. |
| SQLite locked | Keep one backend instance per volume and inspect overlapping writes. This is not a multi-host database design. |
