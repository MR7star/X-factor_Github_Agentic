# X-Factor workspace design

## Theme and controls

Use the semantic tokens in `web/src/styles/globals.css`. Light mode uses a #fafafa canvas with white surfaces. Dark mode uses #09090b with #111113 surfaces. Foreground and primary action colors reverse with the theme. Keep the pre-render color in `index.html` and `public/theme-init.js` aligned with the theme provider.

Geist Variable Latin is served locally from `web/src/styles/fonts` under the included SIL Open Font License. Use tabular figures for comparisons and monospace for identifiers. The muted light text uses #69696d for contrast. Reserve status colors for outcomes and pair them with text.

Use a single page heading and align the main task with it. Group related numbers in one strip. Separate repeated records with rules. Use the shared controls, visible keyboard focus, reduced-motion styling and responsive record table. Keep the mobile navigation trigger available when the sidebar is hidden.

## Role priorities

- Customers can start a request alongside recent activity and check orders below.
- Approvers can scan pending work and expiration information before opening a review.
- Administrators can check service status, execution trends and recent activity.

Show the recorded response first in execution details. Separate human decisions, execution and independent verification. Use the expandable log for event-level details and retain access to evidence and identifiers. Derive every status from the existing response.

## Browser review

Use the isolated Playwright setup in `web/e2e` for resolution, approval and execution workflows. Review the login form, three role overviews, approvals, execution details and data tables in both themes. Check keyboard interaction and long values at narrow widths. Keep fixture screenshots in ignored test results.
