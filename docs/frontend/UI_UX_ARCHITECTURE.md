# UI/UX Architecture

The application shell section describes F3.1 and F3.2. The product experience below guides later stages.

## F3.1 application shell

The permanent shell uses the original X-Factor mark in a shared brand tile, a compact sticky header, a distinct sidebar surface, and a restrained active-route treatment with both a marker and a color change. The workspace introduces the current account and the next planned tools. Planned cards carry a label and have no actions or simulated data.

F3.2 varies the Overview label, copy, and upcoming-capability cards using only the role confirmed by `/auth/me`. Customer receives “My workspace,” approver receives “Approval workspace,” and administrator receives “Operations workspace.” Navigation/breadcrumb terms are “My Overview,” “Approval Overview,” and “Operations Overview.” Cards communicate planned availability as text and are not operational links. A guarded direct route displays role-specific unavailable copy without loading data. The current page patterns do not show business counts, customer records, policy status, activity or runtime health.

At 1024px and above the sidebar is 248px expanded or 72px collapsed. The browser stores its collapsed preference locally. Below 1024px a modal drawer replaces it and closes on selection, Escape, or a switch to desktop. At 768px tablet and 375px mobile widths, the same drawer is used and controls remain touch-sized. The expanded and collapsed sidebar, drawer, account popover, and breadcrumb links use semantic navigation and visible focus. The drawer traps focus and returns it to the opener after dismissal. Following a drawer link moves focus to the content region. Sidebar labels truncate instead of widening the layout; the complete link label remains available to assistive technology/tooltips. Email is breakable in the landing/account content and truncated in the sidebar with an accessible full account label.

Light, dark, and system themes share semantic surface, border, text, and focus colors. The shell adds a header surface, an active navigation color, and a tinted workspace panel. The sidebar width transition respects reduced motion. The sign-in page uses the same brand tile and product descriptor. The accessibility target is WCAG 2.2 AA, with a formal assistive technology review pending.

## Product experience

Design the application as an enterprise resolution operations console, not a chat transcript. The primary objects are customer requests, orders/payments, policy evidence, approval decisions, persisted operations, verification results, and audit events. A request composer is one part of the resolution workspace, not the whole application.

Use a collapsible left navigation rail/sidebar, a compact top bar with identity/runtime status, a primary content region, and contextual drawers for evidence and resource details. On desktop, the resolution workspace can use three columns; on tablet, collapse the evidence panel into a drawer; on mobile, use a single-column flow with clear back navigation. Customer and approver landing pages should prioritize their immediate task.

## Proposed design tokens

| Token          | Recommendation                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Typography     | Inter or system sans-serif for interface; tabular numerals for money/counters; monospace only for IDs and technical references |
| Type scale     | 12/14/16/18/20/24/30/36 px; body 14–16 px; dense table labels 12–13 px; page title 24–30 px                                    |
| Spacing        | 4 px base; 4/8/12/16/24/32/40/48 px scale                                                                                      |
| Light surfaces | Canvas `#F6F7F9`; surface `#FFFFFF`; raised surface `#FFFFFF`; divider `#E4E7EC`; text `#101828`; muted text `#667085`         |
| Dark surfaces  | Canvas `#101318`; surface `#171B22`; raised `#1E242D`; divider `#303844`; text `#F2F4F7`; muted `#98A2B3`                      |
| Brand/action   | Deep navy `#17324D` with accessible focus outline; blue action `#2563EB`; never use color alone to convey status               |
| Status         | Success `#16803C`; warning `#A15C00`; error `#B42318`; info `#175CD3`; neutral `#475467`; pair with icon and visible label     |
| Radius         | 6 px controls, 8 px cards, 12 px large panels; avoid excessive pill surfaces                                                   |
| Elevation      | One subtle shadow for menus/dialogs; borders and surface contrast establish ordinary hierarchy                                 |
| Motion         | 120–180 ms transitions for menus/drawers; respect `prefers-reduced-motion`; no simulated processing/progress                   |
| Breakpoints    | 640 px phone, 768 px compact/tablet, 1024 px desktop sidebar, 1280 px wide workspace; adapt layouts rather than clip tables    |

Use semantic tokens in CSS variables so light/dark themes share component semantics. Theme preference may be local UI state; the backend does not store it.

## Components and interaction rules

- **Buttons:** primary for one page-level action, secondary for navigation/neutral action, destructive for irreversible decision/cancel; disable during an in-flight request and expose busy state without fabricated completion.
- **Forms:** labels always visible; field-level validation before submit plus authoritative server errors; preserve user input on recoverable errors. Use the existing request limits and payload constraints.
- **Cards:** use for small summary counters only when backed by `/dashboard/summary`; no hardcoded business metrics.
- **Tables:** sticky headers where useful, compact but readable rows, responsive horizontal overflow only as a last resort, accessible row actions, explicit empty and error states. Show only data authorized by backend scope.
- **Badges:** textual status plus color/icon. Unknown future status strings should render as neutral `Unknown status (<value>)`, not crash.
- **Dialogs/drawers:** approval decision details, confirmation, customer/order context, and policy references; trap focus, close with Escape where safe, restore focus to the trigger.
- **Tooltips:** supplementary only; do not hide critical policy, error, or status meaning in hover-only UI.
- **Skeletons:** reflect the actual endpoint data being loaded. Use a stable loading state, never fictional execution steps.
- **Empty states:** distinguish no records, no policy match, unavailable index, expired approval, and insufficient permissions.
- **Notifications:** announce confirmed result from the API. For a timeout after a POST, state that the outcome is unknown and offer a refresh/reconcile action before retry.
- **Keyboard/accessibility:** WCAG 2.2 AA target; visible focus; logical headings; landmarks; keyboard-operable nav/dialogs/tables; labels and error associations; live region for async status; minimum 4.5:1 normal text contrast; reduced-motion support.

## Page feasibility and data mapping

| Proposed page        | Existing API support                                                                     | Frontend-only transformation                                                                                         | Backend extension needed / unavailable                                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Login/session        | Login, `/auth/me`, logout, bearer contract                                               | Password form, token kept in memory, role-aware routing, 401 re-login                                                | Cookie/refresh/session restore would change backend                                                                                              |
| Overview             | Runtime and five scoped counters                                                         | Counter cards; recent execution rows can be derived from first page of execution list                                | Recent activity feed, richer metrics, global/customer resource counts and trend time series unavailable                                          |
| Resolution workspace | Synchronous submit, detail/list, customer approval state, resume, cancel                 | Observable timeline built from `current_step`, status, counters, final response; related audit endpoint after return | True live progress, event feed, generic recovery/resume unavailable                                                                              |
| Enterprise Explorer  | Account, orders, products, inventory, payments, refunds, replacement history, warehouses | Tables, money formatting, detail drawers; page order list at max 100 but no offset                                   | Customer search/list, product detail, pagination/filter/sort, read scope for product/inventory/warehouse decisions, direct mutations unavailable |
| Policy Intelligence  | readiness, active documents/details, semantic search with citations and score            | Category selector, result cards, excerpt/citation rendering, no-match/unavailable states                             | Index readiness route is coarse; no upload/ingestion/admin/version activation or policy filters by customer                                      |
| Approval Center      | Pending list/detail and approve/reject                                                   | Review drawer, exact operation diff, confirm decision, refresh authoritative result                                  | Pagination/filter/search and decision history endpoint are absent; historical decisions can appear via execution audit                           |
| Execution History    | Offset/limit list, detail, approval state, cancel/resume                                 | Client-side status facets only for current loaded page; display status/counters                                      | Server status/search filters, sort control, total history search, arbitrary recovery unavailable                                                 |
| Verification & Audit | Scoped event history and verification endpoint                                           | Timeline grouping, code labels, evidence viewer, status explanations                                                 | Verification list independent of execution path/pagination unavailable; do not invent                                                            |
| Settings             | `/auth/me`, runtime                                                                      | Display role/profile/runtime; theme preference local                                                                 | Profile update, password update, provider changes, user/role management unavailable                                                              |

### Capability labels for product planning

“Supported” means a current route provides the data or action. “Frontend-only transformation” means display/layout/cache behavior can be added without changing the wire contract. “Backend extension” means the UI must not promise it until an API contract is separately approved and implemented. Full page-by-page migration status is in [FEATURE_PARITY_MATRIX.md](FEATURE_PARITY_MATRIX.md).

## Role-specific navigation

The permission matrix is based on backend dependencies, not hidden navigation:

| Role       | Landing/navigation proposal                                                                             | Backend boundary                                                                                                                                                                                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CUSTOMER` | Overview, New resolution, My orders/payments/refunds/replacements, Policy evidence, My history, Profile | Can submit requests, view own execution/resources, resume approved operation, cancel eligible own execution. `/resources/me` is customer-only. Customer API exposure currently includes global products/inventory/warehouses; resolve P1 scope finding before using inventory as customer data. |
| `APPROVER` | Approval queue first, scoped overview, scoped execution/audit history, Policy evidence, Profile         | Read/decide approvals for assigned customer scopes; cannot decide own initiated execution; can read scoped executions/resources and audit. Cannot submit or resume/cancel customer execution endpoints.                                                                                         |
| `ADMIN`    | Operations overview, global history/resources, approvals, audit/verification, runtime                   | Current backend gives global reads for dashboard/executions/resources, approval read/decide, and can-access audit. It has no admin account, role, customer-scope, data-edit, policy-ingestion, or configuration endpoints. Do not add unsupported admin controls.                               |

Hiding a link improves navigation but never authorizes a request. The API remains the security boundary and every protected route must still be called with server-validated identity.

## Resolution workspace layout

```mermaid
flowchart LR
  A[Request list and filters] --> B[Selected execution]
  B --> C[Observable status, step, counters, final response]
  B --> D[Approval checkpoint and confirmed action]
  B --> E[Customer and order context]
  B --> F[Policy citations and excerpts]
  B --> G[Independent verification]
  B --> H[Ordered audit events]
```

Left panel: new request, previous executions, client-side status filters for loaded results, pagination controls. Center: request text, response, server-returned status/step/counters, approved checkpoints, retry/recovery status when present in audit, final response. Right: customer/order/payment context, policy evidence, approval details, persisted operation, independent verification. Do not show model private reasoning, internal prompts, raw provider output, API credentials, continuation metadata, or raw stack traces.

Current pagination can only use execution `limit`/`offset`; search and filters cannot be server-side yet. Approval history and audit data should be loaded on demand to avoid repeated large payloads.

## F3.3 shared interaction patterns

The authenticated header includes a compact search/action trigger, session notification center, existing appearance control, breadcrumbs, and account menu. At narrow widths the action controls remain icon-sized with accessible names. The command palette and notification history use the shared accessible dialog/sheet primitives, themed surfaces, visible focus, bounded content, keyboard dismissal, and focus restoration. Toast severity is stated in text and icon as well as color; error feedback is persistent long enough to read and remains generic. History is not a second live region, avoiding duplicate announcements.

Motion is short and nonessential; `motion-reduce` removes entry effects and `motion-safe` gates animation. Toasts use responsive bottom placement; notification history uses a full-height right sheet that fits the viewport on mobile. The notification center explicitly says history belongs only to the current session. It contains real interaction feedback only; no sample enterprise notifications are shown.

Palette search is local application navigation/action search, not global enterprise search. Confirmation dialogs ask for explicit confirmation and show inline error feedback, but no business action is wired during F3.3. The email copy control confirms only after the clipboard promise resolves. Automated contrast and keyboard checks are evidence, not a formal WCAG 2.2 AA conformance claim; manual screen-reader review remains.

## F4.1 role dashboards

The overview now presents real scoped counters, role-specific headings and honest empty/error states. Customers see personal execution, order, payment and refund counts; approvers and administrators also see the backend's explicitly pending approval counter. Runtime provider/model, credential configuration, embedding dimension, and connectivity status are administrator-only. Customer and approver panels focus on the workspace/scope and service availability. LIVE means selected mode; provider connectivity remains visibly unverified. No fake trends, amounts, charts, or business actions are shown. Manual refresh is keyboard accessible, blocks repeated clicks while fetching, retains cached values during background refresh, and reports the last successful summary retrieval time. Runtime and policy failures remain independent from successfully loaded summary data.

## F4.2 analytics presentation

The Overview extends the existing hierarchy with a UTC range selector, a primary execution-created-by-day area chart, an exact persisted-status distribution, a compact recent-activity list, and a verification-attempt summary. Customer headings say “My execution activity”; approver headings say “Scoped execution activity”; administrators see “Execution activity.” All values come from backend-scoped persisted records. `PAUSED_FOR_APPROVAL` is displayed as its exact current execution status; the existing summary's pending counter remains explicitly an execution count.

The range control is a native select labeled “Date range (UTC)” and offers 7, 30, and 90 calendar dates. The chart uses UTC date ticks, numeric counts, a truthful zero series, and a keyboard-operable details table. The status presentation includes readable labels, counts, and percentages, with text retained independent of its chart-token color. Recent entries show only a shortened UUID reference, current status, and UTC creation time. No prompts, outcomes, artificial severity, unsupported duration, or real-time claims are shown. Errors preserve the other dashboard panels and have a dedicated retry.

## F5.1 explorer presentation

The order explorer uses the same workspace shell as the dashboards. Customers see My Orders. Approvers see Scoped Orders and customer IDs. Administrators see Orders and customer IDs. The list describes the returned count and recent-order limit. Search and status filters apply to loaded records and can be reset. Backend newest-first ordering is preserved.

Each row has an explicit View details link. The detail page shows the order status, identifier, UTC creation time, exact total and line items. Customer contact fields are on Customer Profile, separate from My Account. Desktop tables switch to labeled cards below 1024 CSS pixels. Theme tokens, keyboard controls, live feedback, semantic status badges and shared clipboard feedback apply. A concealed detail failure uses the same unavailable message as a missing order.

## F5.2 administrator resource presentation

Operators browse desktop tables or labeled cards. Each record has an explicit Inspect button. The shared inspection sheet constrains content to the viewport, supports Escape and restores focus to the initiating control when it is still visible. Product and warehouse panels show their authorized identifiers and expose shared copy feedback. The inventory panel shows product and warehouse IDs, available and reserved quantities, and links to matching loaded records. Stock badges carry text independent of color. The inventory view reports the number of loaded and displayed records. Resource failures receive a read-only retry, with a distinct state for an empty list or a filter with no matches.

## F5.3 financial explorer presentation

Financial explorers use the shared desktop table and responsive cards. Role-specific labels explain the account scope. Exact amounts use tabular digits and can wrap when necessary. Status badges contain text, with a neutral presentation for unknown states. The views identify operations as simulated and show UTC creation times.

Inspect buttons open keyboard-operable sheets with copy feedback, Escape and focus restoration. Relationship links and filters identify the selected related record and the loaded scope. Counts distinguish empty lists from filter misses. Read-only retry and a refresh warning distinguish failures from empty responses. Authorization loss hides cached information. The workspace retains the existing reduced-motion behavior and WCAG 2.2 AA design target.

## F6 policy presentation

The policy workspace puts availability above a deliberate search form and a metadata library. Evidence is the main result, with full returned passages, actual section/chunk references and raw normalized inner-product similarity. A responsive two-column layout stacks search before library on narrow screens. The inspection sheet shows full returned sections as safe text and retains Radix keyboard behavior. Untouched, loading, cancelled, empty, unavailable and denied states are distinct. Twenty isolated captures and viewport checks are documented in [the F6 audit](POLICY_INTELLIGENCE.md); these checks are not formal WCAG certification.

## F7.1 resolution presentation

The customer request, runtime context, exact-text confirmation, pending submission and persisted outcome are visually distinct. The responsive layout stacks request before service context on narrow screens. Form labels, field-level alerts, a pending live region, text status badges and Radix dialog behavior support keyboard and screen-reader use. Request and agent text are rendered literally, with no HTML interpretation or fake progress. The approval pause and outcome-unknown states have separate explanations. Mobile and theme captures are kept under ignored `web/test-results/f7.1/`; visual checks are not formal WCAG certification. See [the F7.1 audit](RESOLUTION_WORKSPACE.md).

## F7.2 execution visualization

The detail page places the persisted overview before a numbered activity timeline. Each event has a text label, recorded sequence, actor, and UTC time where present; native disclosure shows only supported sanitized fields. Empty and failed history have separate explanations. The timeline stacks within the existing responsive shell and uses text alongside its connector. Twenty-two isolated captures are kept under ignored `web/test-results/f7.2/`. These checks do not constitute formal WCAG certification. See [the F7.2 audit](EXECUTION_VISUALIZATION.md).

F7.3 places resolution evidence after recorded activity and independent verification in its own section. It uses headings, text outcomes, native keyboard disclosures and explicit empty/error states. Policy references are labeled historical; their library link is labeled current. A verified result applies to its individual persisted attempt and is never inferred from a completed agent status. Twenty-two ignored visual captures are under `web/test-results/f7.3/`; formal WCAG certification remains outstanding. See [the F7.3 audit](RESOLUTION_EVIDENCE.md).

## Human Approval Center

The operator queue uses the existing responsive record table and cards. Detail and confirmation use the shared status badge, dialog, and asynchronous button. Long identifiers and decision reasons wrap, amounts keep the original precision, and status text accompanies color. Keyboard focus returns to the review trigger if it remains available. The decision confirmation separates the human decision from execution and verification. Customer controls explain the simulated effects and use the same confirmation pattern. See the [workspace guide](HUMAN_APPROVAL_CENTER.md).

## Execution History Center

The shared record table and mobile cards present loaded and scoped counts, text statuses, UTC times, safe request previews and distinct loading, empty, error and access loss states. See [Execution History](EXECUTION_HISTORY.md).

## Independent Verification Center

The Center reuses the responsive record table and mobile cards for execution discovery. It shows the selected execution, loaded attempt counts, local filters, and the existing read-only verification disclosure. Text identifies each outcome and unavailable evidence. The 22 numbered visual states, including actual and controlled outcomes, are described in [Independent Verification Center](INDEPENDENT_VERIFICATION_CENTER.md).

## Execution Audit Center

The Center uses the same responsive discovery table and mobile cards, followed by a sequence-ordered event timeline. Text categories distinguish attempted and committed operations, tool events, approvals, recovery and verification. Event details expose only supported metadata. See [Audit Center](AUDIT_CENTER.md).

## Settings and Help

Settings presents role-aware identity, existing appearance choices, readiness and administrator runtime information in responsive panels. Help uses concise role-specific guidance and links only to available workspaces. The account menu and sidebar expose both routes. See [Settings and Help](SETTINGS_AND_HELP.md).

## F11.1 consolidated visual review

The 25-capture review spans all three role workspaces, both themes, mobile navigation, approval, verification and audit evidence. At 375 pixels, header breadcrumbs previously reduced to fragments; they now remain available to assistive technology while the visible header uses the page heading below it for context. Breadcrumbs display normally from 640 pixels upward. Shared cards, status tokens, responsive tables, controls and disclosures remained coherent without a component redesign. See [Visual polish and responsiveness](VISUAL_POLISH_AND_RESPONSIVENESS.md) for the capture manifest, viewport checks and limitations.
