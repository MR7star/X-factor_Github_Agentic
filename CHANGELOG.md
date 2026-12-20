# Changelog

## Unreleased — F12 local release packaging

- React is the primary enterprise interface, with role-scoped customer, approver and administrator workspaces; resource explorers; resolution, approval, history, verification and audit centers; Settings and Help.
- FastAPI retains the 33-operation contract, server-side authorization, exact financial handling, LangGraph execution, provider adapters, policy retrieval, approval integrity, checkpoints, idempotency, independent verification and audit persistence.
- Enterprise data uses SQLite migrations and fictional idempotent DEMO seeding. Policy documents and embeddings use SQLite with a compatibility-checked FAISS index.
- A Python backend image and multi-stage React/Nginx image define a local Compose release with private backend networking, named data/index volumes, same-origin API proxy and browser security headers.
- DEMO startup initializes a fresh database and fake-embedding index without provider credentials. Existing policy data is validated on restart and never silently rebuilt. Accounts require explicit interactive provisioning.
- CI adds React checks and two serial Playwright shards to the existing backend and image checks. The legacy Streamlit source remains for existing tests but is removed from default Compose and core runtime dependencies.
- Phase B corrected audit/verification HTTP disclosure, retained exact public monetary evidence and exercised complete isolated replacement/refund flows. See [security assessment](docs/SECURITY_ASSESSMENT.md) and [workflow verification](docs/END_TO_END_VERIFICATION.md).

Both images built and their isolated Compose services became healthy. The packaged DEMO browser flow confirmed a verified replacement and persisted stock, approval and audit effects. A backend restart reused the existing database/index without duplicate seed records. This changelog is a local project record; no remote release or tag was published.

### Known limits

SQLite and in-process login throttling do not provide multi-host guarantees. Internet-facing TLS, monitoring, automated backup/restore, formal accessibility assessment, prompt-injection resistance, Python vulnerability inventory and genuine OpenAI/Gemini connectivity remain unverified. Payment and refund effects are simulated. Two moderate development-only npm advisories remain in the pinned contract generator tree.
