/* eslint-disable react-refresh/only-export-components -- This module exports the route tree, not a rendered component. */
import { lazy } from "react";
import type { RouteObject } from "react-router";
import {
  accountDetails,
  approvalEntries,
  approvalsPath,
  customerProfile,
  financialEntries,
  financialPaths,
  historyEntries,
  orderEntries,
  ordersPath,
  overview,
  protectedFeatureRoutes,
  resourceDestination,
  type ResourceKind,
} from "@/components/layout/navigation";
import { PublicOnlyRoute, RequireAuth, RequireRole } from "@/features/auth/route-guards";

const LoginPage = lazy(() =>
  import("@/features/auth/login-page").then(({ LoginPage }) => ({ default: LoginPage })),
);
const SignupPage = lazy(() => import("@/features/auth/signup-page"));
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
const CustomerProfilePage = lazy(() =>
  import("@/features/customers/profile-page").then(({ CustomerProfilePage }) => ({
    default: CustomerProfilePage,
  })),
);
const OrdersPage = lazy(() =>
  import("@/features/orders/orders-page").then(({ OrdersPage }) => ({ default: OrdersPage })),
);
const OrderDetailPage = lazy(() =>
  import("@/features/orders/order-detail-page").then(({ OrderDetailPage }) => ({
    default: OrderDetailPage,
  })),
);
const resourcePages = {
  products: lazy(() => import("@/features/resources/products-page")),
  inventory: lazy(() => import("@/features/resources/inventory-page")),
  warehouses: lazy(() => import("@/features/resources/warehouses-page")),
};
const financialPages = {
  payments: lazy(() => import("@/features/financial-records/payments-page")),
  refunds: lazy(() => import("@/features/financial-records/refunds-page")),
};
const PolicyPage = lazy(() => import("@/features/policy/policy-page"));
const ResolutionPage = lazy(() => import("@/features/resolution/resolution-page"));
const ExecutionDetailPage = lazy(() => import("@/features/resolution/execution-detail-page"));
const ExecutionHistoryPage = lazy(
  () => import("@/features/execution-history/execution-history-page"),
);
const VerificationCenterPage = lazy(
  () => import("@/features/verification/verification-center-page"),
);
const AuditCenterPage = lazy(() => import("@/features/audit/audit-center-page"));
const SettingsPage = lazy(() => import("@/features/settings/settings-page"));
const HelpPage = lazy(() => import("@/features/settings/help-page"));
const ApprovalQueuePage = lazy(() => import("@/features/approvals/approval-queue-page"));
const ApprovalDetailPage = lazy(() => import("@/features/approvals/approval-detail-page"));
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
    path: "/signup",
    element: (
      <PublicOnlyRoute>
        <SignupPage />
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
            path: customerProfile.route,
            element: <RequireRole roles={customerProfile.roles} />,
            children: [
              {
                index: true,
                element: <CustomerProfilePage />,
                handle: { breadcrumb: customerProfile.breadcrumb },
              },
            ],
          },
          {
            path: ordersPath,
            element: <RequireRole roles={orderEntries.flatMap((entry) => entry.roles)} />,
            handle: {
              breadcrumb: "Orders",
              destination: ordersPath,
              roleBreadcrumbs: Object.fromEntries(
                orderEntries.flatMap((entry) =>
                  entry.roles.map((role) => [role, entry.breadcrumb]),
                ),
              ),
            },
            children: [
              { index: true, element: <OrdersPage /> },
              {
                path: ":orderId",
                element: <OrderDetailPage />,
                handle: { breadcrumb: "Order details" },
              },
            ],
          },
          {
            path: "access-denied",
            element: <AccessDeniedPage />,
            handle: { breadcrumb: "Access denied" },
          },
          ...(["payments", "refunds"] as const).map((kind) => {
            const entries = financialEntries(kind);
            const Page = financialPages[kind];
            return {
              path: financialPaths[kind],
              element: <RequireRole roles={entries.flatMap((entry) => entry.roles)} />,
              handle: {
                breadcrumb: entries[0].breadcrumb,
                roleBreadcrumbs: Object.fromEntries(
                  entries.flatMap((entry) => entry.roles.map((role) => [role, entry.breadcrumb])),
                ),
              },
              children: [{ index: true, element: <Page /> }],
            };
          }),
          ...Object.entries(resourcePages).map(([kind, Page]) => {
            const entry = resourceDestination(kind as ResourceKind);
            return {
              path: entry.route,
              element: <RequireRole roles={entry.roles} />,
              children: [
                { index: true, element: <Page />, handle: { breadcrumb: entry.breadcrumb } },
              ],
            };
          }),
          {
            path: "policies",
            element: <RequireRole roles={["CUSTOMER", "APPROVER", "ADMIN"]} />,
            children: [
              {
                index: true,
                element: <PolicyPage />,
                handle: { breadcrumb: "Policy Intelligence" },
              },
            ],
          },
          {
            path: "resolution",
            element: <RequireRole roles={["CUSTOMER"]} />,
            children: [
              {
                index: true,
                element: <ResolutionPage />,
                handle: { breadcrumb: "New Resolution" },
              },
              {
                path: "order/:orderId",
                element: <ResolutionPage />,
                handle: { breadcrumb: "Resolve order issue" },
              },
            ],
          },
          {
            path: "resolution/executions/:executionId",
            element: <RequireRole roles={["CUSTOMER", "APPROVER", "ADMIN"]} />,
            children: [
              {
                index: true,
                element: <ExecutionDetailPage />,
                handle: { breadcrumb: "Execution record" },
              },
            ],
          },
          ...[...new Set(historyEntries.map((entry) => entry.route))].map((path) => {
            const entries = historyEntries.filter((entry) => entry.route === path);
            return {
              path,
              element: <RequireRole roles={entries.flatMap((entry) => entry.roles)} />,
              handle: {
                breadcrumb: entries[0].breadcrumb,
                roleBreadcrumbs: Object.fromEntries(
                  entries.flatMap((entry) => entry.roles.map((role) => [role, entry.breadcrumb])),
                ),
              },
              children: [{ index: true, element: <ExecutionHistoryPage /> }],
            };
          }),
          {
            path: "verification",
            element: <RequireRole roles={["CUSTOMER", "APPROVER", "ADMIN"]} />,
            children: [
              {
                index: true,
                element: <VerificationCenterPage />,
                handle: { breadcrumb: "Verification Center" },
              },
            ],
          },
          {
            path: "audit",
            element: <RequireRole roles={["CUSTOMER", "APPROVER", "ADMIN"]} />,
            children: [
              {
                index: true,
                element: <AuditCenterPage />,
                handle: { breadcrumb: "Audit Center" },
              },
            ],
          },
          { path: "settings", element: <SettingsPage />, handle: { breadcrumb: "Settings" } },
          { path: "help", element: <HelpPage />, handle: { breadcrumb: "Help" } },
          {
            path: approvalsPath.replace(/^\//, ""),
            element: <RequireRole roles={["APPROVER", "ADMIN"]} />,
            handle: {
              breadcrumb: "Human Approval Center",
              destination: approvalsPath,
              roleBreadcrumbs: Object.fromEntries(
                approvalEntries.flatMap((entry) =>
                  entry.roles.map((role) => [role, entry.breadcrumb]),
                ),
              ),
            },
            children: [
              { index: true, element: <ApprovalQueuePage /> },
              {
                path: ":approvalId",
                element: <ApprovalDetailPage />,
                handle: { breadcrumb: "Approval detail" },
              },
            ],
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
