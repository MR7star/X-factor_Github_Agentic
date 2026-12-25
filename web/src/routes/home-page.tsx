import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { Link } from "react-router";
import { Database, RefreshCw } from "lucide-react";
import { CustomerInbox, ApproverInbox } from "@/features/dashboard/role-inbox";
import { MetricCard } from "@/features/dashboard/metric-card";
import { RuntimeInfoPanel } from "@/features/dashboard/runtime-info-panel";
import {
  backendHealthLabel,
  databaseReadinessLabel,
  overallServiceStatus,
} from "@/features/dashboard/service-status";
import { useAuth } from "@/features/auth/auth-context";
import { apiRequest, publicStatusRequest } from "@/api/client";
import { queryKeys } from "@/api/query-keys";
import type {
  DashboardSummaryResponse,
  HealthResponse,
  PolicyReadinessResponse,
  ReadinessResponse,
  RuntimeInfoResponse,
} from "@/api/generated";
import { PageContainer, PageHeader } from "@/components/layout/page-layout";
import {
  approvalDestination,
  financialDestination,
  historyDestination,
  orderDestination,
} from "@/components/layout/navigation";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState } from "@/components/shared/states";

const AnalyticsSection = lazy(() =>
  import("@/features/dashboard/analytics-section").then(({ AnalyticsSection }) => ({
    default: AnalyticsSection,
  })),
);

const metricSpec = [
  ["executions", "Executions", "Requests and operational executions"],
  [
    "pending_approvals",
    "Paused executions",
    "Executions paused for approval; not the actionable queue count",
  ],
  ["orders", "Orders", "Orders within your authorized scope"],
  ["payments", "Payments", "Payments within your authorized scope"],
  ["refunds", "Refunds", "Refunds within your authorized scope"],
] as const;
type MetricKey = keyof DashboardSummaryResponse;

function Info({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0">
      <h2 className="text-base font-semibold">{title}</h2>
      <div className="mt-3 space-y-2 text-sm text-muted-foreground">{children}</div>
    </section>
  );
}

export function HomePage() {
  const { state } = useAuth();
  if (state.status !== "authenticated") return null;
  return <Dashboard account={state.account} sessionId={state.sessionId} />;
}

function Dashboard({
  account,
  sessionId,
}: {
  account: import("@/api/auth").AuthenticatedAccount;
  sessionId: string;
}) {
  const summaryKey = queryKeys.authenticated(sessionId, "dashboard", "summary");
  const runtimeKey = queryKeys.authenticated(sessionId, "runtime");
  const readinessKey = queryKeys.authenticated(sessionId, "health", "ready");
  const summary = useQuery({
    queryKey: summaryKey,
    queryFn: ({ signal }) =>
      apiRequest<DashboardSummaryResponse>("/api/v1/dashboard/summary", { signal }),
    staleTime: 15_000,
  });
  const runtime = useQuery({
    queryKey: runtimeKey,
    queryFn: ({ signal }) => apiRequest<RuntimeInfoResponse>("/api/v1/runtime", { signal }),
    staleTime: 30_000,
    enabled: account.role === "ADMIN",
  });
  const health = useQuery({
    queryKey: queryKeys.authenticated(sessionId, "health"),
    queryFn: ({ signal }) => publicStatusRequest<HealthResponse>("/health", signal),
    staleTime: 15_000,
  });
  const ready = useQuery({
    queryKey: readinessKey,
    queryFn: ({ signal }) => publicStatusRequest<ReadinessResponse>("/health/ready", signal),
    retry: false,
    staleTime: 15_000,
  });
  const policy = useQuery({
    queryKey: queryKeys.authenticated(sessionId, "policy", "readiness"),
    queryFn: ({ signal }) =>
      apiRequest<PolicyReadinessResponse>("/api/v1/policy/readiness", { signal }),
    staleTime: 30_000,
  });
  const title =
    account.role === "CUSTOMER"
      ? "My Overview"
      : account.role === "APPROVER"
        ? "Approval Overview"
        : "Operations Overview";
  const description =
    account.role === "CUSTOMER"
      ? "Manage your requests and orders."
      : account.role === "APPROVER"
        ? "Review decisions within your assigned customer scope."
        : "Monitor executions, verification and system health.";
  const refresh = async () => {
    await Promise.all([
      summary.refetch(),
      ...(account.role === "ADMIN" ? [runtime.refetch()] : []),
      health.refetch(),
      ready.refetch(),
      policy.refetch(),
    ]);
  };
  const metrics: MetricKey[] =
    account.role === "CUSTOMER"
      ? ["executions", "orders", "payments", "refunds"]
      : ["executions", "pending_approvals", "orders", "payments", "refunds"];
  const status = overallServiceStatus(health, ready);
  const statusLabel = status === "Degraded" ? "Degraded · database unavailable" : status;
  const updated = summary.dataUpdatedAt
    ? new Date(summary.dataUpdatedAt).toLocaleTimeString()
    : null;
  return (
    <PageContainer className="@container">
      <PageHeader
        section={
          account.role === "ADMIN"
            ? "Operations"
            : account.role === "APPROVER"
              ? "Approvals"
              : "Customer workspace"
        }
        title={title}
        description={description}
        actions={
          <Button
            variant="outline"
            onClick={() => void refresh()}
            disabled={
              summary.isFetching ||
              runtime.isFetching ||
              health.isFetching ||
              ready.isFetching ||
              policy.isFetching
            }
            aria-label="Refresh dashboard"
          >
            <RefreshCw aria-hidden="true" className="size-4" /> Refresh
          </Button>
        }
      />
      <div
        className={
          account.role === "ADMIN"
            ? "mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"
            : "sr-only"
        }
        role="status"
        aria-live="polite"
      >
        <span className="inline-flex items-center gap-2">
          <Database aria-hidden="true" className="size-4" />
          Service status: {statusLabel}
        </span>
        <span className="text-muted-foreground">
          {updated ? `Summary updated ${updated}` : "Not yet updated"}
        </span>
      </div>
      {summary.isError && !summary.data && (
        <div className="mb-5">
          <ErrorState
            title="Summary unavailable"
            description="We could not load scoped dashboard counts. Other service panels remain available."
          />
          <Button className="mt-2" variant="outline" onClick={() => void summary.refetch()}>
            Retry summary
          </Button>
        </div>
      )}
      <div className="grid min-w-0 gap-7">
        {account.role === "APPROVER" && <ApproverInbox sessionId={sessionId} />}
        <div className="metric-strip min-w-0 overflow-hidden rounded-lg border border-border bg-card">
          <div
            aria-label="Workspace metrics"
            className={
              account.role === "CUSTOMER"
                ? "grid grid-cols-2 @lg:grid-cols-4"
                : "grid grid-cols-2 @lg:grid-cols-3 @4xl:grid-cols-5"
            }
          >
            {metrics.map((key) => {
              const spec = metricSpec.find((item) => item[0] === key)!;
              return (
                <MetricCard
                  key={key}
                  label={
                    key === "executions" && account.role === "CUSTOMER" ? "My executions" : spec[1]
                  }
                  hint={spec[2]}
                  loading={summary.isLoading}
                  error={summary.isError && !summary.data}
                  value={summary.data?.[key]}
                  destination={
                    key === "executions"
                      ? historyDestination(account.role)
                      : key === "pending_approvals"
                        ? approvalDestination(account.role)
                        : key === "orders"
                          ? orderDestination(account.role)
                          : key === "payments" || key === "refunds"
                            ? financialDestination(key, account.role)
                            : undefined
                  }
                />
              );
            })}
          </div>
        </div>
        {account.role === "CUSTOMER" && <CustomerInbox sessionId={sessionId} />}
      </div>
      <details
        open={account.role === "ADMIN" ? true : undefined}
        className="mt-7 border-t border-border pt-5"
      >
        <summary className="cursor-pointer rounded text-sm font-medium transition-colors hover:text-muted-foreground">
          Execution analytics
        </summary>
        <Suspense
          fallback={
            <div className="mt-6">
              <div className="h-5 w-48 animate-pulse rounded bg-muted motion-reduce:animate-none" />
              <div className="mt-3 h-64 animate-pulse rounded-xl border border-border bg-card motion-reduce:animate-none" />
            </div>
          }
        >
          <AnalyticsSection account={account} sessionId={sessionId} />
        </Suspense>
      </details>
      {summary.isSuccess && Object.values(summary.data).every((n) => n === 0) && (
        <div className="mt-4">
          <EmptyState
            title="No records yet"
            description="Counts will appear here when records exist in your authorized workspace."
          />
        </div>
      )}
      <section
        aria-label="Your account"
        className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border pt-5 text-sm"
      >
        <h2 className="me-auto text-sm font-medium">Your account</h2>
        <p className="min-w-0 break-all">{account.email}</p>
        <p className="text-muted-foreground">
          {account.role === "ADMIN"
            ? "Administrator"
            : account.role === "APPROVER"
              ? "Approver"
              : "Customer"}
        </p>
      </section>
      <details
        open={account.role === "ADMIN" ? true : undefined}
        className="mt-6 border-t border-border pt-5"
      >
        <summary className="cursor-pointer rounded text-sm font-medium transition-colors hover:text-muted-foreground">
          System information
        </summary>
        <div className="mt-4 grid gap-4 @xl:grid-cols-2 @4xl:grid-cols-3">
          {account.role === "ADMIN" && (
            <Info title="AI runtime">
              <RuntimeInfoPanel
                loading={runtime.isLoading}
                error={runtime.isError}
                data={runtime.data}
              />
            </Info>
          )}
          <Info title="Policy availability">
            <p>
              {policy.isLoading
                ? "Checking availability"
                : policy.isError
                  ? "Status unavailable"
                  : policy.data?.index_ready
                    ? "Available for retrieval"
                    : `Unavailable · ${policy.data?.index_status}`}
            </p>
            <p>An available index does not guarantee a result for every query.</p>
            <Link
              className="inline-flex min-h-10 items-center font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
              to="/policies"
            >
              Open Policy Intelligence
            </Link>
          </Info>
          <Info title="Service health">
            <p>Backend: {backendHealthLabel(health)}</p>
            <p>Database readiness: {databaseReadinessLabel(ready)}</p>
            <p>Health and database readiness do not test AI providers.</p>
          </Info>
        </div>
      </details>
    </PageContainer>
  );
}
