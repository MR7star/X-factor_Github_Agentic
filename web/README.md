# X-Factor Web Foundation

React foundation for the X-Factor Enterprise Resolution Platform. The existing Python `frontend/` and Streamlit application remain the supported operational interface while this client is built in stages.

## Stack and version decisions

- Node.js `>=22.22.0`; verified locally with Node.js 24.15.0 and npm 11.12.1.
- React 19.3, TypeScript 6.0, Vite 8, Tailwind CSS 4.
- shadcn/ui-compatible source primitives backed by Radix UI; components live in this repository for review and customization.
- TanStack Query, React Router, Recharts, Lucide React, and Motion are installed as the approved application foundation.
- Vitest, React Testing Library, and Playwright provide component and browser testing.

Versions are exact-pinned with a committed npm lockfile. TypeScript 6.0 is used because the selected current typescript-eslint release supports TypeScript below 6.1; TypeScript 7 is not yet in that peer range. Vite 8 and its React plugin require Node 20.19+ or 22.12+; React Router 8 requires Node 22.22+. The selected versions satisfy the installed Node runtime and declared peer ranges.

## Prerequisites and installation

Use Node.js 22.22 or newer (24 LTS/current is recommended) and npm 11 or compatible.

```powershell
cd web
npm ci
```

## Development and quality commands

```powershell
npm run dev          # React development server (default http://localhost:5173)
npm run build        # Type-check and production build into dist/
npm run preview      # Serve the production build locally
npm run lint         # ESLint
npm run format:check # Prettier formatting check
npm run typecheck    # Strict TypeScript project check
npm run test         # Vitest unit and component suite
npm run test:watch   # Vitest watch mode
npm run coverage     # Vitest with V8 coverage
npm run test:e2e     # Playwright browser smoke tests
```

Playwright requires its Chromium browser. Install the project browser binary if needed:

```powershell
npx playwright install chromium
```

The browser suite starts an isolated Vite development server on `127.0.0.1:4173`; it does not seed or connect to the configured development database or make AI provider requests.

## Design system preview

Run the development server and open [`/__design-system`](http://localhost:5173/__design-system). The preview is compiled out of production builds. Its sample row is explicitly labelled illustrative and is not live enterprise data. The production `/` page is a minimal branded foundation with no login, API requests, or operational actions.

The UI uses semantic CSS custom properties for light and dark surfaces, primary/accent colors, neutral surfaces, status colors, focus rings, sidebar and chart palette. Light, dark, and system preference selection defaults to dark when unset. The provider synchronizes with system changes and stores only `xfactor-theme` in local storage. No business data, tokens, or credentials are persisted by this stage.

Reusable primitives in `src/components/ui/` include buttons, inputs, labels, cards, badges, separators, tooltips, dropdown menus, dialogs, sheets, skeletons, alerts, tabs, selects, tables, and avatars. Shared elements include the geometric X-Factor mark, theme selector, safe loading/error/empty states, and centralized execution/approval/verification status badges.

## Structure

```text
src/
  app/                 providers and route composition
  components/shared/   brand, themes, status and feedback states
  components/ui/       accessible shadcn-style primitives
  lib/                 class and status helpers
  routes/              foundation, development preview and not-found pages
  styles/              global styles and semantic tokens
  test/                shared Vitest setup
e2e/                   Playwright browser smoke tests
```

## Development API proxy

Vite forwards browser requests under `/api` and `/health` to `http://127.0.0.1:8000` without rewriting paths. This preserves the backend's `/api/v1` routes and keeps requests same-origin during local development. No API client or live backend calls are implemented in F1. The proxy forwards requests only; it does not inject credentials or expose secrets. Production reverse-proxy configuration is deferred.

## Accessibility and current limitations

Controls use semantic elements, visible keyboard focus, accessible names and labels, Radix-managed dialog/drawer focus, status text plus icons, and reduced-motion behavior. Responsive layout is checked at 375, 768, 1024, 1440, and 1920 pixels. Automated checks are not a formal WCAG 2.2 AA certification and do not replace manual screen-reader review.

Authentication, protected routes, API integration, application navigation shell, business records, metrics, approvals, execution workflows, audit displays, and real-time behavior are intentionally deferred to later frontend stages. The backend, database, FAISS indexes, Python dependencies, Streamlit frontend, Docker, and CI are unchanged by this foundation.
