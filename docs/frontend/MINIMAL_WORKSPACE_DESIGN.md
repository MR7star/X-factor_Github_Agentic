# Responsive workspace review

See [Workspace visual system](WORKSPACE_VISUAL_SYSTEM.md) for the current color, typography and navigation guidance.

The sign-in and signup pages share a single form column at narrow widths. The browser checks exercise both themes, compare the password control and visibility button center lines, and check the page width. Customer, approver and administrator overviews use separate role-scoped data. After registration, the customer signs in with their email prefilled.

## Browser review

From `web/`, use the project Python environment and the isolated Playwright fixture. Run the full suite with the development server so the role-boundary, interaction and design previews are available.

```powershell
$env:PYTHON = (Resolve-Path ../venv/Scripts/python.exe).Path
$env:XF_E2E_PRODUCTION = '0'
npm run test:e2e -- --workers=1 --reporter=list --output=test-results/browser-review
```

For a production build check, run these targeted tests in a separate terminal from `web/`.

```powershell
$env:PYTHON = (Resolve-Path ../venv/Scripts/python.exe).Path
npm run build
$env:XF_E2E_PRODUCTION = '1'
npm run test:e2e -- --workers=1 --reporter=list --output=test-results/minimal-run e2e/minimal-redesign.spec.ts e2e/signup.spec.ts e2e/auth-integration.spec.ts
```

The fixture uses a temporary database and policy index with fake providers. The visual test checks horizontal overflow in both themes at 320, 375, 768, 1024, 1440 and 1920 px. It saves images in the ignored `web/test-results/layout-polish/` directory.
