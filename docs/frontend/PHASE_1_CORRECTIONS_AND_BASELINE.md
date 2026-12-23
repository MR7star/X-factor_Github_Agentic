# Phase 1 corrections and frontend baseline

## Refund verification

`Refund.amount` is stored as SQLite integer cents through the SQLAlchemy `MinorUnits` type and exposed to Python as `Decimal` major units. The former verifier applied SQL `SUM` to this mapped attribute. SQLAlchemy then applied the `MinorUnits` result conversion to the aggregate, dividing the raw cent total by 100. Converting that result with `int()` and labeling it as cents divided it again and discarded fractional cents. A single 39.90 refund therefore appeared as `39` minor units in evidence, equivalent to 0.39. The payment limit comparison mixed that mislabeled total with `3990` genuine cents.

The verifier now reads each relevant refund amount, converts each `Decimal` once with `to_minor_units`, and sums Python integers. It checks processed and reserved totals against the payment amount, and checks that `REFUNDED` means the processed total equals the payment while `PARTIALLY_REFUNDED` means it is smaller. The record must still be processed, match the authorized operation and expected amount, and have its approval consumed. No floating-point arithmetic or schema change is involved. The refund service already used per-row cent conversion; replacement verification sums integer quantities and does not have this defect.

| Case | Former evidence | Correct evidence |
| --- | ---: | ---: |
| 39.90 processed refund and 39.90 payment | Processed `39`, applicable `39`, payment `3990` cents | Processed `3990`, applicable `3990`, payment `3990` cents |
| 39.90 processed plus 0.01 processed against 39.90 payment | Aggregate could appear below the payment limit | Processed `3991` exceeds payment `3990`; verification fails |

Previously persisted verification records and their evidence are historical facts about what the old verifier reported. This change does **not** rewrite them or automatically revoke a past `VERIFIED` result. Any decision requiring corrected historical evidence must explicitly re-verify the operation against current ledger state and preserve the original record and audit trail. The original live failure cannot be inferred from this local reproduction alone.

## Authentication and usability

Successful login uses the newly authenticated profile role to choose a destination. An implemented, authorized deep link is preserved; an unavailable or unauthorized link goes to that role's overview. Logout clears the in-memory access token and React Query cache, marks the transition as a sign-out, and prevents the previous route from becoming the next account's login destination. Direct navigation after login remains subject to the existing route and backend authorization checks. The command palette and header read the same platform shortcut label. The existing dialog components already contain explicit focus restoration for the command palette, mobile navigation and approval decisions; the keyboard browser checks remain the reproduction gate for additional focus changes.

The shared `IdentifierText` component abbreviates UUIDs visually, keeps the complete value for accessibility and tooltips, and truncates inside narrow layouts. Copy controls still receive the full value and give success or failure feedback. Identifier presentation was applied to approval, execution, verification, audit, resolution, order, customer, product, warehouse, payment and refund views. Human-readable order and reference values remain readable. Links retain their full IDs in the destination.

## Frontend foundation for Phase 2

- **Tokens and themes:** `web/src/styles/globals.css` defines dark and light CSS custom properties for surfaces, text, semantic colors, chart colors and elevation, mapped into Tailwind 4 with `@theme inline`. Theme switching is a shared provider and control.
- **Typography:** the sans stack requests Inter, then Segoe UI and system fonts; monospace uses Cascadia Code and fallbacks. No bundled Inter font is configured, so appearance depends on locally available fonts. Heading and body scales are mostly utility classes.
- **Shared elements:** Radix-backed dialogs, sheets, dropdowns, selects and tooltips; shared buttons, status badges, loading/error/empty states, record tables, copy control, page headers and metric cards. These provide accessible labels and keyboard behavior, though dense record cards and controls merit a fresh visual review during Phase 2.
- **Shell and navigation:** `AppShell` owns the desktop sidebar, mobile drawer, breadcrumbs, account menu, theme switcher, notifications and command palette. `navigation.ts` centralizes route visibility and role availability. `app/routes.tsx` lazy-loads workspaces and uses authentication and role guards; backend permissions remain authoritative.
- **Dashboards:** role-specific overview content uses shared metric cards and analytics panels. Data comes from scoped backend endpoints, with independent loading and error states.
- **Responsive behavior:** Tailwind defaults are used, especially `sm` (640 px), `md` (768 px) and `lg` (1024 px). The desktop sidebar appears at `lg`; smaller widths use a drawer. Tables switch to record cards below `lg`. The shell uses `min-w-0` for flexible regions and ID text now truncates within them.
- **Dependencies:** React 19, React Router 8, TanStack Query 5, Tailwind 4, Radix UI, Lucide, Motion and Recharts. Vite 8, TypeScript 6, Vitest 5 and Playwright provide build and test tooling. No new dependency was added in Phase 1.

The redesign capture test uses the existing isolated FastAPI and Vite harness. It creates temporary migrated SQLite and policy-index paths, DEMO accounts and blank real provider keys. The 24 role/theme/viewport images are written to the Git-ignored `web/test-results/redesign-after/` directory at 375, 768, 1024 and 1440 px. The six original release screenshots were reproduced from `49bec25` in a separately built snapshot and copied to `web/test-results/redesign-before/`.

## Enterprise redesign sprint

The shared palette now uses slate surfaces and restrained indigo accents, with distinct semantic success, warning and error colors. The application shell is more compact, with a consistent shortcut label, a visible runtime mode on desktop and role information in the workspace navigation. Login uses a centered sign-in form. Shared page headers, metric cards, mobile record cards and tables use tighter spacing and surfaces.

Customer dashboards prioritize new resolution requests, recent requests that may need attention, and recent authorized orders. Approver dashboards show the actionable approval queue, sorted by expiry, with the recorded operation, customer context and review link. The administrator retains scoped operational metrics, activity trends, verification outcomes and runtime information. Customer and approver analytics and system information are expandable. The existing API limits apply to the recent requests and order lists; the approval queue exposes pending decisions only, so the dashboard does not invent a decision history.

The resolution form offers issue suggestions and the selected order summary while retaining the existing explicit confirmation. Execution detail shows the persisted outcome and separate verification results first, summarizes recorded workflow stages in sequence, and lets users expand long technical event histories. Policy source details disclose identifiers and similarity separately from the excerpt. Enterprise and governance workspaces use the shared design system and abbreviated identifiers with full-value inspection and copying in supported detail views.

All checks use the existing isolated database and policy-index harness. No application API or migration was added. Historical verification results are left intact. The mobile layout is verified by the browser at the four capture widths; the full technical evidence remains available and longer records naturally require scrolling when expanded.

### Verification results

- Complete backend suite: 273 passed, 90% backend coverage (97% for the refund verifier), with one upstream AnyIO/Pytest deprecation warning. The 10 refund precision regressions passed, including the original aggregate reproduction and signed 64-bit minor-unit boundary cases.
- Complete frontend unit suite: 257 passed in 39 files. TypeScript, ESLint, Prettier, Vite production build and OpenAPI generated-contract verification passed. The entry chunk is 476.30 kB raw / 151.08 kB gzip.
- The production browser suite covering analytics, dashboards, execution visualization and policy passed all 13 cases. Three authentication and account switching tests passed. The final responsive capture and identifier checks passed both cases in a separate production run, and the replacement/refund regression passed in a separate production run with an assertion for the recorded approval decision. Windows Vite process exit code `3221226505` interrupted wider reruns; the affected tests passed with fresh isolated servers, preserving all assertions.
- The original desktop customer light dashboard screenshot is 1440 × 1957 px; the redesigned screenshot is 1440 × 965 px with the same fixture scope. The condensed content prioritizes request and order information while preserving expandable analytics and service information.
