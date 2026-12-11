# Streamlit to React Feature Parity Matrix

“Current” describes what the Streamlit pages do today. “API support” describes existing FastAPI capabilities. React status is **not started**. Items marked as backend work must not be represented by frontend-only filtering or fabricated data.

| Streamlit page / feature | Current behavior | API contract | React parity plan | State / gap |
|---|---|---|---|---|
| `app.py` login | Email/password form, stores bearer in `st.session_state`, then calls `/auth/me` | `POST /auth/login`, `GET /auth/me` | Login route, memory token, identity bootstrap | Supported; refresh re-login is current contract |
| `app.py` nav | Overview/workspace/history/enterprise/policy/audit; approval item for approver/admin | Role in `/auth/me` | Responsive role-aware nav; do not use nav as authorization | Supported transformation |
| Shared logout | POST logout, clear local token even if API is unavailable | `POST /auth/logout` increments token version | Clear memory/query cache, then best-effort revoke | Supported |
| Overview runtime | Mode, reasoning/embedding provider/model, index ready | `GET /runtime` | Runtime panel with non-secret metadata | Supported |
| Overview counters | Execution, pending approval, orders, payments, refunds | `GET /dashboard/summary` scoped counts | Data cards, skeleton/error/empty states | Supported; no trends/recent activity endpoint |
| New resolution | Request form max 4,000; one key reused on retry until success, then new key | `POST /executions` with optional `Idempotency-Key` | Request composer, duplicate-submit prevention, exact key reuse | Supported |
| Execution result | Shows status, final response or processing text, approval ID, raw JSON | `ExecutionView` response | Structured summary and next action, no raw JSON as primary UI | Supported transformation |
| Execution detail | Fetch by last execution ID | `GET /executions/{id}` | Route by execution ID, scoped detail | Supported |
| Approval checkpoint | Show approval status/expiry; customer can resume after approval | `GET /executions/{id}/approval`, `POST /executions/{id}/resume` | Explicit status, expiry, resume confirmation; refetch on outcome uncertainty | Supported; no general recovery endpoint |
| Cancel execution | No current Streamlit button | `POST /executions/{id}/cancel` | Add only after desired cancel semantics clarified; show server-confirmed result | API supported, current Streamlit parity has no control |
| Enterprise account | JSON response from `/resources/me` | Customer-only profile route | Customer profile card | Supported only for CUSTOMER; no account editing |
| Enterprise orders | Scoped list; first 50 default and no detail navigation in current page | `GET /resources/orders?limit=` and order detail | Table/detail drawer, load detail by UUID | Supported, no offset/search/status filters |
| Enterprise payments/refunds | JSON list | `/resources/payments`, `/resources/refunds` | Tables, detail references | Supported read-only; no payment/refund API mutation |
| Enterprise replacements | JSON list | `/resources/replacements` | History table linked to order | Supported read-only |
| Enterprise products/inventory/warehouses | JSON lists | `/resources/products`, `/inventory`, `/warehouses` | Reference tables | API currently exposes global data to any authenticated role; security decision required before customer use |
| Policy readiness | Displays `status` from route | `GET /policy/readiness` | Distinguish coarse configured status from runtime validated FAISS readiness | Supported with honest label; backend readiness mismatch remains |
| Policy search | Category selector, min query guidance, JSON results, active documents | `POST /policy/search`, `/documents`, `/documents/{id}` | Search, evidence excerpts/citations, score, doc detail | Supported; global corpus; `unavailable` and `no_match` differ |
| Execution history | First 50 rows and selected detail | `GET /executions?limit=50`, detail | Paginated table with offset and detail page | Supported; server-side search/status/sort unavailable |
| Audit timeline | User selects execution and manually loads timeline | `GET /audit/executions/{id}` | Ordered timeline, safe event display | Supported, unpaginated |
| Independent verification | User selects execution and loads verification results | `GET /verification/executions/{id}` | Verification type/status/reason/evidence presentation | Supported, unpaginated; never render INCONCLUSIVE as success |
| Approval queue | Approver/admin gets pending approvals; decision reason; approve/reject | `/approvals`, detail, `/approve`, `/reject` | Prioritized queue + operation/policy/customer review and confirm | Supported; add in-flight lock/refetch due no decision idempotency |
| Search executions | Not implemented in Streamlit | No search endpoint | Defer until backend supports query/search | Backend extension |
| Status filter across full history | Not implemented | List endpoint lacks status filter | Client-only for loaded page only; label scope; proper control needs API | Backend extension for global filtering |
| Customer list or switch customer | Not implemented | No customer list endpoint | Do not expose | Unavailable/admin extension required |
| Resource create/update/delete | Not implemented | No resource administration endpoints | Do not expose | Unavailable |
| Real-time progress | Workspace says “processing” while submit request awaits; no event stream | Synchronous submit and persisted history only | Wait honestly; after return show persisted status; optional light polling for known nonterminal ID | No in-flight progress stream |
| Theme/settings | No theme or account setting page | `/auth/me`, `/runtime` read-only | Local light/dark preference; display-only account/runtime | Theme frontend-only; account/provider setting unsupported |

## Retirement gate for Streamlit

Keep `app.py`, `frontend/`, Streamlit dependencies and `Dockerfile.frontend` until all are demonstrated:

- React customer/approver/admin sign-in, role-specific navigation, token expiry, logout revocation, and scope enforcement.
- Parity for every supported row above, including no-match/unavailable/error states.
- Backend resource authorization finding is resolved or explicitly accepted and reflected in UI visibility.
- Request idempotency, approval decisions, approved resumption, rejection, cancellation, timeout reconciliation, and customer isolation verified.
- Policy citations and independent verification states displayed from backend evidence.
- Keyboard/screen-reader/accessibility and responsive layouts reviewed.
- Unit, integration, security, and E2E tests pass using deterministic fixtures/DEMO mode with no live model quota.
- Production build and reverse-proxy/Docker readiness verified; docs and operator runbooks updated.
- A rollback window and supported old/new frontend routing plan are exercised.

Only then propose Streamlit retirement as a separately reviewed change.
