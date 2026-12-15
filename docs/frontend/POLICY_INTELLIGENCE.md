# F6 Policy Intelligence Workspace

## API and authorization audit

All four existing policy operations require an active bearer token. The backend currently permits CUSTOMER, APPROVER and ADMIN to use each one against the shared active corpus; it does not apply per-customer or approver scope to policies. Unauthenticated calls return `401`. The separate `/api/v1/runtime` provider overview is also authenticated and available to all three roles, although the existing dashboard displays its detailed panel only for ADMIN. Backend authorization remains the boundary. F6 corrected only the missing `select` and `PolicyDocument` imports in the list/detail routes, after separate authorization.

| Operation | Request | Actual response and limitations |
| --- | --- | --- |
| `GET /api/v1/policy/readiness` | No parameters | Typed `status`, `retrieval_mode`, `index_status`, `index_ready`, embedding provider/model/dimension, configuration and connectivity. It validates index state without contacting the embedding provider. |
| `GET /api/v1/policy/documents` | No parameters | Active documents ordered by identifier and descending version. Each has UUID `id`, `policy_identifier`, `title`, `version`, `source`, `effective_date`, `category`. No pagination. |
| `GET /api/v1/policy/documents/{document_id}` | UUID path parameter | Identifier, title, version, source, effective date, category and ordered `sections`, each with identifier, title and full text. Missing/inactive is `404`; invalid UUID is `422`. |
| `POST /api/v1/policy/search` | JSON `query` trimmed to 3–1,000 characters; optional category enum; optional `result_count` from 1–10, default 5 | `retrieval_status` is `matched`, `no_match`, or `unavailable`. Matches include policy identifier/title/version, section identifier/title, chunk identifier, excerpt, raw score and source. Validation errors are `422`. Provider or index failures return `unavailable`; any internal message is ignored by the UI. |

The generated OpenAPI contracts for document list/detail and search responses are generic `dict` shapes. The frontend adapter checks the known fields at runtime and uses generated path and request types. The library shows actual title, identifier, version, category and effective date. It filters loaded metadata in the browser. Full document inspection is available from the authorized detail route. Search results show actual retrieved passages, section and chunk IDs and a link to a matching active document when present. The UI omits the backend `source` string because arbitrary stored values may be internal paths. It invents no page numbers, legal citations or policy conclusions.

| Capability | Customer | Approver | Admin |
| --- | --- | --- | --- |
| Policy library and document inspection | Yes | Yes | Yes |
| Explicit semantic search | Yes | Yes | Yes |
| Policy readiness | Yes | Yes | Yes |
| Runtime provider details | Yes (API) | Yes (API) | Yes (API and dashboard) |

## Existing RAG flow and score

In DEMO, `FakeEmbeddingProvider` supplies deterministic 384-dimensional token-hash vectors. In LIVE, trusted server settings select OpenAI or Gemini embeddings. No search request chooses a provider. Ingestion stores document/chunk metadata and vectors in SQLite and builds a checksummed FAISS generation. The search route validates input, opens the compatible index, verifies manifest checksums, model/dimensions and active-policy fingerprint, embeds the query, L2-normalizes it, ranks with `IndexFlatIP`, applies policy/category/UTC effective-date filters and the configured minimum score, then returns up to the bounded top-K. The default minimum score remains **0.15**. The score is a normalized inner product (cosine similarity for these normalized vectors), not confidence, eligibility or probability. Search does not call the reasoning model. A ready index does not prove LIVE provider connectivity.

The backend distinguishes ready, unconfigured, empty, missing, corrupt, stale and incompatible index states. Readiness status is cached briefly, while each search validates again. Provider failures, missing configuration, incompatible or corrupt indexes and failed retrieval yield a safe unavailable state. The frontend does not expose raw backend messages or automatically rebuild indexes.

## Frontend lifecycle and security

`/policies` is a lazy route under the existing authenticated shell. The navigation registry supplies sidebar, breadcrumb and command palette access for all three authorized roles; the dashboard readiness panel links to it. The command palette indexes only the trusted route label. It does not index policy passages or submit search. The page uses theme tokens, a responsive evidence-first layout and a keyboard-operable Radix inspection sheet. Search input is labeled; Enter submits, Shift+Enter inserts a line break, and a live region announces loading/cancellation. The page was checked for horizontal overflow at 375, 768, 1024, 1440 and 1920 CSS pixels. Formal WCAG certification is not claimed.

Readiness, library metadata and selected-document reads use session-keyed TanStack Query entries with AbortSignals, no automatic retry and no focus refetch. The dashboard and workspace share the readiness key. Search uses component state, not a query: only an explicit submit sends a POST; duplicate in-flight submissions are blocked; a replacement aborts the old browser request; a sequence rejects late responses. Cancelling the browser request does not guarantee the backend provider has stopped. No search history is kept, and query text/results are never placed in URLs or browser storage. Logout, expiry and account replacement clear the auth query cache and unmount the keyed search state. A `401` or `403` hides and discards policy content. An ordinary later error cannot restore it.

Document sections and excerpts are rendered as ordinary React text with preserved line breaks. They are not interpreted as HTML, Markdown instructions, scripts, images or links. Script-shaped fixture content is displayed literally in unit and browser tests. Retrieved text is evidence only; the workspace performs no eligibility decision or enterprise mutation.

## Deterministic isolated integration

The Playwright setup migrates a temporary SQLite database, writes three fictional policy Markdown files to a temporary directory, uses the existing ingestion service with `FakeEmbeddingProvider`, and builds a real local FAISS generation. The backend harness checks that its database and index resolve inside its temporary directory and asserts the fake provider. Its environment clears Gemini/OpenAI credentials. The browser test checks for off-origin requests; backend provider selection is checked before ingestion and search. This verifies no external provider was selected in the isolated process, without claiming LIVE connectivity. Browser and API tests cover all three roles, unauthenticated denial, genuine local retrieval, source identifiers, score presentation, category no-match, document inspection, account switching and controlled failure states. No persistent database, policy document directory or FAISS index is used.

Run `npm run test:e2e -- --workers=1 e2e/policy.spec.ts` from `web/`. Twenty ignored captures live under `web/test-results/f6/`. Normal captures use real isolated backend fixtures; no-match, missing-index and provider-failure captures use explicit controlled responses. The full frontend verification results and bundle measurements are in the implementation roadmap.

In the development browser's React StrictMode, policy metadata can start an initial request that is cancelled on the temporary remount; the active mount completes one read per account session. Semantic POST requests are not made during mounting and are not repeated. The browser case records one completed library read for each of the customer, approver and administrator sessions, two completed document inspections, and one explicit customer search. This development-only request behavior is a remaining optimization opportunity for ordinary metadata reads.

## Deferred

The API has no policy administration, upload, edit, delete, pagination, server metadata search, arbitrary document filter or index rebuild contract. The frontend does not expose retrieval thresholds, embedding model selection, source filesystem paths, generated answers, policy decisions, agent execution or mutation tools. Large libraries may incur proportional transfer and rendering cost because the list is unpaginated. LIVE provider connectivity and latency have not been verified here. The existing accepted development-only OpenAPI generator advisory remains a dependency exception.

F7.1's isolated agent fixture also copies the two existing fictional DEMO eligibility documents into the temporary corpus. This adds documents for deterministic agent approval tests without changing production policy ingestion or the F6 workspace contract.
