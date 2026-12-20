# F11.2 security assessment

The review covered FastAPI authentication, scoped reads, approvals, enterprise tools, agent/RAG trust boundaries, evidence transport, configuration, browser session handling, and dependency reports. Tests use migrated temporary SQLite and synthetic records. This is a local security assessment, not a penetration test or a live-provider validation.

## Corrected findings

- **Authorized evidence disclosure (moderate):** the audit and verification endpoints serialized generic persisted dictionaries, including internal approval and verification fields. Typed public projections now allow only recorded identifiers, chronology, outcomes, supported operation/approval/policy references, safe reason codes and selected evidence. Refund minor units become exact two-decimal strings. Raw tool input/output, arbitrary nested metadata, idempotency keys, allocation internals, raw exception-like strings, unrestricted current-state snapshots and policy excerpts are omitted. Persisted evidence and verifier algorithms remain unchanged. This intentionally removes fields from the HTTP contract; consumers of the former generic response must adapt.
- **Production debug setting (low):** production configuration now rejects `DEBUG=true`, avoiding inadvertent debug behavior if a deployment enables the option.

The HTTP regression injects internal markers into a temporary execution's verification, approval and audit rows and checks the actual response bytes for customer owner, assigned approver and administrator. It also checks anonymous, cross-customer, unassigned-approver and removed-assignment denial, unknown event type, ordering, malformed/expired/wrong-issuer/wrong-audience/wrong-subject/wrong-version JWTs and logout revocation. Frontend adapters consume exact money strings and omit internal call IDs.

## Reviewed safeguards and limits

Server-derived identity, customer ownership and assignment checks remain authoritative. The agent tool allowlist, strict argument schemas, exact approval payload hash, consumption, lease and idempotency checks are unchanged. Retrieved policies and customer/provider text remain untrusted data; this assessment does not establish prompt-injection immunity. Financial persistence uses integer minor units. Existing approval and concurrency tests cover decision races and rollback on audit-write failure; SQLite results do not establish multi-host locking guarantees. Generic response error handling and request-body caps remain in place. The browser retains tokens in session memory and clears session-scoped queries on account change; a compromised same-origin script could still act as the user.

The application has no CORS middleware, so it does not opt in cross-origin API reads. F12's local Nginx package adds a same-origin CSP, browser security headers and a 1 MiB proxy limit. Browser inspection found the earlier inline theme initializer blocked by `script-src 'self'`; it was moved to a local static file so inline scripts remain disallowed. Inline styles remain permitted for current React/Radix presentation. Internet-facing TLS, ingress review and shared login throttling remain deployment responsibilities. The in-process rate limiter resets on restart and is separate per worker. No production asset or tracked source review can prove that historical secrets were never exposed. Genuine provider keys and persistent customer data were not accessed.

## Dependencies

The pinned `@hey-api/openapi-ts@0.90.10` and nested `semver@7.7.3` retain two moderate development-only npm advisories (`GHSA-hhx9-57xq-r5rw`, `GHSA-rfgr-cjwv-66j6`). A trial of `@hey-api/openapi-ts@0.97.3` produced six advisories, including three critical and one high, through its new transitive dependencies, so the package and lockfile were restored. No forced upgrade was applied. The generator runs only on trusted local OpenAPI output; treat untrusted schemas as unsafe until a verified upgrade path is available. Runtime npm audit and full npm audit results are recorded in the final verification report. `pip check` checks installed consistency, not known vulnerabilities; `pip-audit` is unavailable in this environment, so the Python vulnerability inventory is incomplete.

## Evidence

See `backend/tests/test_evidence_transport.py`, the existing approval/security tests, and [end-to-end verification](END_TO_END_VERIFICATION.md) for final command outputs. The public schemas are in `backend/app/api/schemas/evidence.py`.
