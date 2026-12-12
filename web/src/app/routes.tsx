/* eslint-disable react-refresh/only-export-components -- This module exports the route tree, not a rendered component. */
import { lazy } from "react";
import type { RouteObject } from "react-router";
import { accountDetails, overview } from "@/components/layout/navigation";
import { AccessDeniedPage } from "@/features/auth/access-denied-page";
import { LoginPage } from "@/features/auth/login-page";
import { PublicOnlyRoute, RequireAuth, RequireRole } from "@/features/auth/route-guards";
import { NotFoundPage } from "@/routes/not-found-page";

const AppShell = lazy(() =>
  import("@/components/layout/app-shell").then(({ AppShell }) => ({ default: AppShell })),
);
const HomePage = lazy(() =>
  import("@/routes/home-page").then(({ HomePage }) => ({ default: HomePage })),
);
const AccountPage = lazy(() =>
  import("@/routes/account-page").then(({ AccountPage }) => ({ default: AccountPage })),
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
            handle: { breadcrumb: accountDetails.label },
          },
          {
            path: "access-denied",
            element: <AccessDeniedPage />,
            handle: { breadcrumb: "Access denied" },
          },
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
        ],
      },
    ],
  },
  ...(import.meta.env.DEV && DesignSystemPage
    ? [{ path: "/__design-system", element: <DesignSystemPage /> }]
    : []),
  { path: "*", element: <NotFoundPage /> },
];
