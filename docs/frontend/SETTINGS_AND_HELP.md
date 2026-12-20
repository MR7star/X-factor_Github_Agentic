# Settings and Help (F10)

## Supported settings

The authenticated `/settings` route shows the identity returned by `/api/v1/auth/me`: email, role, optional linked customer ID, and the current in-memory session expiry. It links to existing account details and invokes the established sign-out flow. The appearance control uses the existing `xfactor-theme` local-storage preference (`dark`, `light`, or `system`); no access token, enterprise data, approval payload, audit record, or verification evidence is stored there. The shared header theme switcher reads the same preference.

The page reads `/health/ready` to report database readiness. It fetches `/api/v1/runtime` only for administrators and presents the existing non-secret `RuntimeInfoPanel`. Provider name and configuration state are descriptive; they do not prove provider connectivity, quota, or successful execution. The page makes no provider request. Customers and approvers do not request administrator runtime information. There is no account-edit, password-change, preference-save, or server settings endpoint, so the page offers none of those actions.

## Help content

The authenticated `/help` route explains X-Factor, DEMO mode, customer request submission, human approval, customer resume and eligible cancellation, execution history, verification outcomes, audit evidence, and unknown-outcome reconciliation. Customer guidance states that customers cannot approve their own requests. Operator guidance links to the authorized approval queue and avoids suggesting customer submission. Completion, approval, tool invocation, and verification are presented as distinct facts. The content distinguishes available workspaces from unavailable password and server-preference features.

Settings and Help are lazy routes with sidebar, account-menu, static command-palette, and breadcrumb entries. The pages use existing buttons, panels, responsive grids, visible focus styles, and role-aware links. They add no production API operation, persistence table, or dependency.

## Verification and limits

Focused tests cover role-specific account fields, appearance changes, administrator-only runtime reads, service readiness, sign-out, account replacement, and customer/operator guidance. An isolated regular-bundle browser test checks theme persistence through a new login after reload, role switching, mobile layouts and the absence of settings business POSTs or off-origin requests. Captures under `web/test-results/f10/` are ignored. These tests use temporary migrated SQLite/FAISS, fictional records, DEMO/fake providers and blank genuine provider credentials.

The focused unit run passed **22 tests in two files**; one isolated regular-bundle browser case passed. Seven ignored screenshots were reviewed. The first mobile Help capture exposed a test navigation mistake: direct reload returned to sign-in because the access token is in memory. The test now follows the account-menu Help link and asserts the Help heading before capturing. The F10 build had no Vite warning; its entry was **475.72 kB raw / 150.93 kB gzip**, Settings **4.27 / 1.69 kB**, and Help **4.53 / 1.70 kB**.

The in-memory access token does not survive reload; the theme preference does. Readiness reports database connectivity, not enterprise operation availability or live AI-provider connectivity. No server-managed settings or password-change capability exists. Formal assistive-technology certification remains F11.2 work.
