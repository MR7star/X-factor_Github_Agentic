/* eslint-disable react-refresh/only-export-components -- This module exports the route tree, not a rendered component. */
import { lazy } from "react";
import type { RouteObject } from "react-router";
import { accountDetails, overview, protectedFeatureRoutes } from "@/components/layout/navigation";
import { PublicOnlyRoute, RequireAuth, RequireRole } from "@/features/auth/route-guards";

const LoginPage = lazy(() =>
  import("@/features/auth/login-page").then(({ LoginPage }) => ({ default: LoginPage })),
);
const AccessDeniedPage = lazy(() =>
  import("@/features/auth/access-denied-page").then(({ AccessDeniedPage }) => ({
    default: AccessDeniedPage,
  })),
);
const NotFoundPage = lazy(() =>
  import("@/routes/not-found-page").then(({ NotFoundPage }) => ({ default: NotFoundPage })),
);

const AppShell = lazy(() =>
  import("@/components/layout/app-shell").then(({ AppShell }) => ({ default: AppShell })),
);
const HomePage = lazy(() =>
  import("@/routes/home-page").then(({ HomePage }) => ({ default: HomePage })),
);
const AccountPage = lazy(() =>
  import("@/routes/account-page").then(({ AccountPage }) => ({ default: AccountPage })),
);
const FeatureUnavailablePage = lazy(() =>
  import("@/routes/feature-unavailable-page").then(({ FeatureUnavailablePage }) => ({
    default: FeatureUnavailablePage,
  })),
);

const DesignSystemPage = import.meta.env.DEV
  ? lazy(() =>
      import("@/routes/design-system-page").then((module) => ({
        default: module.DesignSystemPage,
      })),
    )
  : null;
const AuthRolePreview = import.meta.env.DEV
  ? lazy(() =>
      import("@/routes/auth-role-preview").then((module) => ({
        default: module.AuthRolePreview,
      })),
    )
  : null;
const InteractionPreviewPage = import.meta.env.DEV
  ? lazy(() =>
      import("@/routes/interaction-preview").then((module) => ({
        default: module.InteractionPreviewPage,
      })),
    )
  : null;

export const appRoutes: RouteObject[] = [
  {
    path: "/login",
    element: (
      <PublicOnlyRoute>
        <LoginPage />
      </PublicOnlyRoute>
    ),
  },
  {
    element: <RequireAuth />,
    children: [
      {
        path: overview.route,
        element: <AppShell />,
        handle: { breadcrumb: overview.label, destination: overview.route },
        children: [
          { index: true, element: <HomePage /> },
          {
            path: accountDetails.route,
            element: <AccountPage />,
            handle: { breadcrumb: accountDetails.breadcrumb },
          },
          {
            path: "access-denied",
            element: <AccessDeniedPage />,
            handle: { breadcrumb: "Access denied" },
          },
          ...protectedFeatureRoutes().map((route) => ({
            path: route.route.replace(/^\//, ""),
            element: <RequireRole roles={route.roles} />,
            children: [
              {
                index: true,
                element: <FeatureUnavailablePage />,
                handle: {
                  breadcrumb: route.entries[0]?.breadcrumb ?? "Unavailable capability",
                  roleBreadcrumbs: Object.fromEntries(
                    route.entries.flatMap((entry) =>
                      entry.roles.map((role) => [role, entry.breadcrumb]),
                    ),
                  ),
                  featureEntries: route.entries,
                },
              },
            ],
          })),
          ...(import.meta.env.DEV && AuthRolePreview
            ? [
                {
                  element: <RequireRole roles={["APPROVER"]} />,
                  children: [
                    {
                      path: "__auth-role-boundary",
                      element: <AuthRolePreview />,
                      handle: { breadcrumb: "Role boundary preview" },
                    },
                  ],
                },
              ]
            : []),
          ...(import.meta.env.DEV && InteractionPreviewPage
            ? [
                {
                  path: "__interaction-preview",
                  element: <InteractionPreviewPage />,
                  handle: { breadcrumb: "Interaction preview" },
                },
              ]
            : []),
        ],
      },
    ],
  },
  ...(import.meta.env.DEV && DesignSystemPage
    ? [{ path: "/__design-system", element: <DesignSystemPage /> }]
    : []),
  { path: "*", element: <NotFoundPage /> },
];
