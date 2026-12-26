# Security model and trust boundaries

F11.2 transport findings and remaining risks are recorded in [Security Assessment](SECURITY_ASSESSMENT.md).

The isolated Phase B lifecycle and role verification is recorded in [End-to-end Verification](END_TO_END_VERIFICATION.md).

## Trust boundaries

```mermaid
flowchart LR
    Customer[Untrusted customer input] --> API[Authenticated FastAPI boundary]
    Policy[Retrieved policy excerpts: untrusted data] --> Agent[Model proposes, cannot authorize]
    API --> Identity[Server-derived user, role, customer scope]
    Identity --> Agent
    Agent --> Validator[Tool allowlist and Pydantic validation]
    Validator --> Eligibility[Ownership and eligibility checks]
    Eligibility --> Approval[Exact-payload trusted approval]
    Approval --> Transaction[Idempotent SQLite transaction]
    Transaction --> Verify[Independent persisted-state verification]
    Verify --> Audit[Sanitized append-only audit]
```

Customer requests, retrieved policy content, and provider outputs are untrusted. A model proposal cannot supply a customer ID, role, approval identity, or authorization grant. Only the server-derived `TrustedCustomerContext` is used for resource ownership. The tool executor validates names against a static allowlist, parses arguments through strict schemas, and checks business eligibility. Refund and replacement mutations require an independently persisted exact approval. Approval does not itself mutate state. The mutation service validates its payload, writes with a database transaction, and uses an idempotency key. Independent verification checks the resulting persisted records.

These controls provide layered safeguards; they do not prove immunity to prompt injection or model error.

## Account and token controls

- Passwords are Argon2id hashes. Passwords are not logged or returned in responses.
- HS256 JWT verification pins the algorithm and requires issuer, audience, subject, issue time, expiry, and a nonnegative token version.
- Each protected request reloads an active account and checks its current token version and role/scope.
- Logout increments the account token version; account deactivation invalidates all tokens at the next request. Version invalidation is account-wide, not per device.
- Login errors do not reveal whether an account exists. A process-local sliding window allows five failed attempts for an address/account-key pair per 15 minutes, then returns `429` with `Retry-After`.
- Request bodies are capped before route parsing. Fields have explicit validation lengths and extra fields are rejected for model tool inputs.
- Error responses avoid exposing internal exception text. Audit sanitization excludes prompts, API keys, bearer tokens, and provider reasoning.

## Secret configuration

Set `AUTH_SIGNING_KEY` to a unique random secret at least 32 characters long. Production app settings reject a missing or recognized placeholder secret. Test-only marker keys are rejected outside `APP_ENV=test`. Keep `.env`, API keys, signing secrets, and passwords out of Git, Docker build contexts, logs, screenshots, and shell history. `.env.example` has an empty secret field and safe non-secret defaults.

The repository does not create a default admin account. Use `backend.provision_account` after migration and seed. Provision passwords interactively; do not use the CLI `--password` option in recorded terminal sessions.

Self-service signup assigns only the CUSTOMER role and always creates a fresh customer record. It cannot claim existing records, roles, or customer scopes. Registration is DEMO-only by default, can be disabled completely, and uses an atomic five-attempt per-client-host limit per 15-minute window. It does not verify email ownership or provide distributed abuse prevention; LIVE use requires an explicit setting and an appropriate trusted deployment policy.

## SQLite and rate-limit limitations

SQLite foreign keys are enabled per connection and mutation paths serialize writers before business reads. This protects local single-node operations but SQLite does not supply distributed row locks and concurrent write throughput is limited. The login limiter is also in-memory per process; multiple workers have independent counters and restarts reset the window. Do not expose multiple workers as a brute-force defense. A future multi-instance deployment needs a shared limiter and a server database/locking design.

The JWT token-version mechanism revokes account sessions on logout or account invalidation but does not maintain individual device sessions, refresh tokens, or a revocation audit registry. Configure short token expiry and protect traffic with TLS at the deployment edge. Login throttling does not replace reverse-proxy abuse controls.

## Live provider trust

The live provider receives the request and selected conversation/tool evidence according to the provider API contract. No live call runs unless `EXECUTION_MODE=LIVE` and a key is configured. The local fake provider is selected only for explicit `DEMO` mode. Never treat model output or policy excerpts as authorization. Both modes operate only against simulated local enterprise records.

Provider selection is trusted server configuration (`AI_PROVIDER`, `EMBEDDING_PROVIDER`) and is not accepted from customer requests. Gemini receives manually declared functions, not executable Python functions; automatic SDK execution is disabled. Proposals return through the existing allowlist, schema validation, ownership, policy, approval, transaction, idempotency, verification, and audit checks. The adapter checkpoints only function-call protocol parts and opaque continuation signatures, never free-form thought text. API keys, bearer tokens, credentials, password hashes, and database URLs are excluded from provider messages.

Google documents separate Free-tier data use: Free-tier content may be used to improve products. Do not send confidential or personal customer data to the Gemini Free tier; this extension's demonstration is synthetic.

## Reporting and response

No historical repository secret was identified by the Stage 9 tracked-source scan. A source scan cannot prove that no secret was ever present in old Git history or in untracked local files; rotate credentials if a key is known to have been committed. If a production key is exposed, revoke/rotate it immediately, replace the signing secret, invalidate account token versions, and review access/audit records.

## Health and runtime disclosures

Public `GET /health` returns only the configured application name and version and does not access the database or provider clients. Public `GET /health/ready` exposes only `ready/connected` or `unhealthy/unconfigured|disconnected`; it logs a generic connectivity failure and omits database URL/path, SQL error, stack trace, and credentials. For missing file-backed SQLite databases, readiness checks existence before constructing/opening the engine, avoiding file or directory creation as a health-check side effect.

Runtime and policy readiness details require any active authenticated account, with existing user reload, active-account, and token-version checks. Response schemas expose selected provider/model identifiers, credential configuration status, and live connectivity as `unknown`; they never include keys or database configuration. A configured key or client is not proof of connectivity. The deprecated `live_ai` compatibility field means only that `LIVE` mode is selected; it is not a connectivity or execution-success claim. Enterprise effects remain simulated. Policy availability is derived from the validated index metadata/status enum, not raw paths or exception messages.

## Analytics authorization and disclosure

`GET /api/v1/dashboard/analytics` requires the normal active-account bearer authentication. The route resolves the database-backed role and customer links, applies customer ownership or approver assigned-customer scope in SQL before any aggregate, and treats an empty approver scope as a forced-empty filter. Only `ADMIN` receives an unfiltered aggregate. Verification records join their owning execution for scope enforcement rather than trusting a duplicate customer ID on the verification row.

The response contains counts, persisted statuses, timestamps, and UUID references only. It omits original customer requests, checkpoint JSON, final responses, audit payloads, policy excerpts, payment details, provider messages, and secrets. Recent activity is limited to 10 rows and never links to an unimplemented detail route. The API is read-only and does not contact providers or mutate enterprise state. Counts can still reveal aggregate activity within an already-authorized tenant scope; callers must not receive broader scope than their account grants.

## F5.0 enterprise resource authorization

| Resource endpoint | CUSTOMER | APPROVER | ADMIN | Authorization boundary |
|---|---|---|---|---|
| `/resources/me` | Own linked profile | Denied | Denied | Requires CUSTOMER and uses the customer ID from the authenticated account. |
| `/resources/orders`, `/payments`, `/refunds`, `/replacements` | Own customer records | Assigned customer scopes | Global read | Scope is applied in SQL through each resource's order/customer relationship before serialization. Out-of-scope order details return the existing concealed `404`. |
| `/resources/products` | Denied | Denied | Active catalog | Product visibility had no documented public-catalog rule; F5.0 explicitly selected administrator-only visibility. Product details required by an authorized order remain in that order response. |
| `/resources/inventory`, `/warehouses` | Denied | Denied | Global operational read | Inventory and warehouse records have no customer ownership relation, so customer/approver scopes cannot safely authorize global stock or location data. |
| `/executions`, `/audit/executions/{id}`, `/verification/executions/{id}` | Own records | Assigned-scope reads where route permits | Authorized global reads | Detail access checks the execution's trusted persisted customer ownership before returning associated audit or verification records. |
| `/approvals` and approval detail/decision routes | Denied | Assigned customer scope | Authorized global operator access | Existing role checks and persisted approval/customer relationships remain authoritative; this stage does not add mutation capabilities. |

The list of active products, inventory balances and warehouse locations previously required only authentication, exposing global records to customers and approvers. F5.0 restricts these routes to `ADMIN`; it does not invent a customer-to-product, customer-to-warehouse, or approver-to-inventory relationship. User-provided identifiers and UI role checks are never authorization evidence. Lists remain read-only; admin access does not imply new write permissions.

## F5.0 monetary contract

The database stores supported monetary values as signed 64-bit integer minor units through `MinorUnits`; Python business calculations use `Decimal` at boundaries and integer cents for refund totals and comparisons. Inputs must be finite, exactly representable in cents, and within the signed 64-bit storage limit. No rounding is performed. Currency is not modeled or specified by configuration, so values are currency-neutral amounts with two decimal places; no currency code or conversion is inferred.

Enterprise HTTP resource responses previously exposed Decimal values through FastAPI's generic JSON encoder as JSON numbers, which JavaScript cannot guarantee to preserve exactly. F5.0 retains those existing numeric keys for compatibility and adds exact fixed-two-decimal string companions (`total_amount_exact`, `unit_price_exact`, `subtotal_exact`, and `amount_exact`). The `_exact` string fields are the canonical exact representation for new consumers; legacy numeric fields remain compatibility-only and are not claimed to be precise. Agent tool contracts and durable approval/execution payload serialization remain Decimal/string based and are not changed. This additive contract avoids a schema migration or alteration of approved payload hashes.

## F8.0 approval authorization

Only the authenticated server identity supplies a decision actor. Unexpected decision fields, including actor overrides, receive 422. The decision transaction rechecks the active account and current persisted customer assignment after its SQLite writer lock; assignment removal before that transaction yields concealed 404. Queue and detail reads require the approval customer ID to match the linked execution customer ID. Customer owners cannot approve or reject through operator routes, and authorization remains independent on approval, execution, audit and verification reads. No raw checkpoint or unrestricted tool arguments were added to public responses. See [the approval audit](APPROVAL_AUTHORIZATION_AND_LIFECYCLE.md).
