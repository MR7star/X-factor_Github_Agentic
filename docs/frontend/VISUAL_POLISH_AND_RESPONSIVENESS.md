# F11.1 visual polish and responsive review

## Scope and decision

The review covered login and the authenticated customer, approver, and administrator workspaces: dashboards, customer profile, orders, products, inventory, warehouses, payments, refunds, policy intelligence, resolution, execution detail, approval queue/detail, history, verification, audit, settings, and help. The shared page headers, cards, statuses, tables and mobile cards, search and filter controls, empty/loading/error states, dialogs, inspection disclosures, and light/dark tokens were inspected in the existing design system. There was no evidence for a broad redesign or a new component library.

At 375 CSS pixels the header breadcrumb labels collapsed into fragments beside the navigation and action buttons. The breadcrumb remains in the accessibility tree but is visually hidden below the `sm` breakpoint; the full page heading and navigation drawer remain visible. At 768 pixels and above the breadcrumb remains visible. The isolated browser asserts these states and checks page-wide horizontal overflow at 375, 768, 1024, 1440 and 1920 pixels. Existing responsive tables/cards and bounded dialogs were preserved. Long UUIDs, exact monetary strings, request text, verification evidence and audit metadata remained readable in the captured layouts.

The first capture pass revealed two screenshots taken while route data was still loading, despite network-idle. The browser acceptance test now waits for loading status to disappear and for the approval action/product count to appear before those captures. A later contact-sheet review also caught a Verification Center image before its selected-record section appeared; the test now asserts its zero-attempt state before capture and resets scrolling immediately. This corrects visual evidence timing without changing application fetch behavior or increasing global timeouts.

## Capture manifest

The 25 screenshots and a contact sheet are under ignored `web/test-results/f11.1/`:

| # | State | # | State | # | State |
|---|---|---|---|---|---|
| 01 | Login, dark | 02 | Customer dashboard, dark | 03 | Customer dashboard, light |
| 04 | Policy Intelligence | 05 | Resolution submission | 06 | Customer pending execution detail |
| 07 | Verification Center, pending | 08 | Audit Center, pending | 09 | Execution History |
| 10 | Customer Settings | 11 | Customer Help | 12 | Mobile navigation |
| 13 | Mobile execution detail | 14 | Mobile Settings | 15 | Mobile Help |
| 16 | Approver dashboard | 17 | Approval queue | 18 | Loaded approval detail |
| 19 | Mobile approval dialog | 20 | Mobile verified evidence | 21 | Mobile audit event inspection |
| 22 | Administrator dashboard | 23 | Products with exact large amount | 24 | Inventory |
| 25 | Warehouses | | | | |

The acceptance browser creates one fictional replacement request, records an approver decision, resumes as the owner, and reads the persisted verified outcome. It uses temporary migrated SQLite and FAISS paths, DEMO/fake providers, blank genuine provider keys, and an isolated local release preview. It checks for unexpected external browser requests. Browser captures are evidence for visual review, not formal WCAG or screen-reader certification.

## Bundle and tooling

The F11.1 focused production build emitted no Vite warnings. Its entry is 475.72 kB raw / 150.92 kB Vite gzip, compared with the F9.2 baseline of 474.97 / 150.74 kB. The CSS change does not add route JavaScript. Audit, Settings and Help remain lazy routes at 11.10 / 3.72 kB, 4.27 / 1.69 kB and 4.53 / 1.70 kB respectively. The dashboard chart remains a separate 422.63 / 119.82 kB chunk. No request behavior or caching semantics were changed for visual polish.

The final build contains 63 JavaScript assets totaling 1,206.90 kB raw (actual bytes) and 383.22 kB summed Vite gzip (sum of rounded per-asset values), versus 59 assets and 1,185.01 / 373.07 kB at F9.2. The entry increased 0.75 kB raw (0.16%) and 0.18 kB gzip (0.12%) across F9.3, F10 and F11.1; the visual CSS change itself adds no entry JavaScript.

The guarded release-preview fixture remains the reliable Windows visual check. Earlier development Vite optimizer child exits were intermittent and have not been tied to a reproducible application defect; a passing release-preview run does not prove the development optimizer issue is fixed. An inherited approval 503 may reflect an uncertain write outcome and must be reconciled rather than hidden. The consolidated serial Playwright run passed 77/77 in 7.3 minutes; the final capture correction passed one focused browser rerun. The full frontend unit and coverage runs each passed 250/250 in 37 files. Coverage was 86.49% statements, 80.34% branches, 86.81% functions and 90.08% lines. Ten isolated backend regressions passed. The complete backend suite remains historical rather than newly executed.

Run the focused check from `web` with `npx playwright test e2e/zz-visual-polish.spec.ts --workers=1`. Its screenshots are Git-ignored. Remaining work includes formal assistive-technology review, typed backend projections for broader audit/verification responses, and the later roadmap stages.
