import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useId, useState } from "react";
import { Link } from "react-router";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiRequest } from "@/api/client";
import { queryKeys } from "@/api/query-keys";
import type { DashboardAnalyticsResponse } from "@/api/generated";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import type { AuthenticatedAccount } from "@/api/auth";

type RangeDays = 7 | 30 | 90;

const rangeOptions: { value: RangeDays; label: string }[] = [
  { value: 7, label: "Last 7 days" },
  { value: 30, label: "Last 30 days" },
  { value: 90, label: "Last 90 days" },
];

function humanizeStatus(status: string): string {
  return status
    .toLowerCase()
    .split("_")
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(" ");
}

function formatDay(value: string): string {
  const day = new Date(`${value}T00:00:00Z`);
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(day);
}

function formatTimestamp(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  }).format(new Date(value));
}

export function AnalyticsSection({
  account,
  sessionId,
}: {
  account: AuthenticatedAccount;
  sessionId: string;
}) {
  const [rangeDays, setRangeDays] = useState<RangeDays>(30);
  const analytics = useQuery({
    queryKey: queryKeys.authenticated(sessionId, "dashboard", "analytics", rangeDays),
    queryFn: ({ signal }) =>
      apiRequest<DashboardAnalyticsResponse>("/api/v1/dashboard/analytics", {
        query: { range_days: rangeDays },
        signal,
      }),
    staleTime: 30_000,
    retry: false,
  });
  const chartId = useId().replaceAll(":", "");
  const data = analytics.data;
  const heading =
    account.role === "CUSTOMER"
      ? "My execution activity"
      : account.role === "APPROVER"
        ? "Scoped execution activity"
        : "Execution activity";

  return (
    <section aria-labelledby="analytics-title" className="mt-4 space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="analytics-title" className="text-lg font-semibold tracking-tight">
            {heading}
          </h2>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Creation dates use UTC. Status counts reflect the latest recorded state.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="grid gap-1">
            <label htmlFor="analytics-range" className="text-xs font-medium text-muted-foreground">
              Date range (UTC)
            </label>
            <select
              id="analytics-range"
              className="h-10 min-w-32 rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={rangeDays}
              onChange={(event) => setRangeDays(Number(event.target.value) as RangeDays)}
            >
              {rangeOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => void analytics.refetch()}
            disabled={analytics.isFetching}
            aria-label="Refresh analytics"
          >
            <RefreshCw aria-hidden="true" className="size-4" /> Refresh
          </Button>
        </div>
      </header>

      {analytics.isLoading && <LoadingState label="Loading analytics" />}
      {analytics.isError && (
        <div className="space-y-2">
          <ErrorState
            title="Analytics unavailable"
            description="We could not load execution analytics. Your dashboard summary remains available."
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => void analytics.refetch()}
            disabled={analytics.isFetching}
          >
            Retry analytics
          </Button>
          {data && (
            <p className="text-xs text-muted-foreground">
              Showing the last successfully loaded analytics while retrying.
            </p>
          )}
        </div>
      )}

      {data && (
        <>
          <div className="grid items-start gap-7 @4xl:grid-cols-[minmax(0,1.65fr)_minmax(16rem,1fr)] @4xl:gap-10">
            <section
              aria-labelledby="activity-chart-title"
              className="min-w-0 border-t border-border pt-5"
            >
              <h3 id="activity-chart-title" className="text-sm font-semibold">
                Executions created over time
              </h3>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {data.total_executions} in the selected {data.range_days}-day window · UTC dates
              </p>
              {data.total_executions === 0 && (
                <p className="mt-3 text-sm text-muted-foreground">
                  No executions were created during this period. The chart below shows zero counts.
                </p>
              )}
              <div
                className="mt-4 h-52 min-w-0 overflow-x-clip sm:h-56"
                role="img"
                aria-label={`Execution creation activity, ${data.total_executions} total over ${data.range_days} UTC days`}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={data.activity}
                    margin={{ top: 8, right: 8, bottom: 0, left: -16 }}
                    accessibilityLayer
                  >
                    <defs>
                      <linearGradient id={chartId} x1="0" x2="0" y1="0" y2="1">
                        <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.14} />
                        <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
                    <XAxis
                      dataKey="date"
                      tickFormatter={formatDay}
                      minTickGap={24}
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                    />
                    <YAxis
                      allowDecimals={false}
                      axisLine={false}
                      tickLine={false}
                      width={36}
                      tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                    />
                    <Tooltip
                      labelFormatter={(label) => formatDay(String(label))}
                      formatter={(value) => [Number(value), "Executions created"]}
                      contentStyle={{
                        background: "var(--popover)",
                        borderColor: "var(--border)",
                        color: "var(--popover-foreground)",
                        borderRadius: "0.5rem",
                      }}
                    />
                    <Area
                      type="linear"
                      dataKey="created_count"
                      name="Executions created"
                      stroke="var(--chart-1)"
                      fill={`url(#${chartId})`}
                      strokeWidth={1.8}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <details className="mt-3 text-sm">
                <summary className="w-fit cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  View daily activity data
                </summary>
                <div className="mt-2 max-h-48 overflow-auto rounded-md border border-border">
                  <table className="w-full text-left">
                    <caption className="sr-only">
                      Execution records created for each UTC date
                    </caption>
                    <thead className="sticky top-0 bg-muted text-xs">
                      <tr>
                        <th scope="col" className="px-3 py-2">
                          UTC date
                        </th>
                        <th scope="col" className="px-3 py-2 text-right">
                          Created
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.activity.map((bucket) => (
                        <tr key={bucket.date} className="border-t border-border">
                          <th scope="row" className="px-3 py-2 font-normal">
                            {bucket.date}
                          </th>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {bucket.created_count}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </section>

            <section
              aria-labelledby="status-distribution-title"
              className="min-w-0 border-t border-border pt-5"
            >
              <h3 id="status-distribution-title" className="text-sm font-semibold">
                Current status distribution
              </h3>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Share of executions in the selected period.
              </p>
              <ul
                className="mt-4 grid gap-x-6 gap-y-2 @2xl:grid-cols-2 @4xl:grid-cols-1"
                aria-label="Execution counts by current status"
              >
                {data.status_distribution.map(({ status, count }, index) => (
                  <li
                    key={status}
                    className="grid min-w-0 grid-cols-[minmax(0,1fr)_22%] items-center gap-3"
                  >
                    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 text-xs">
                      <span className="min-w-0 break-words text-[0.8125rem]">
                        {humanizeStatus(status)}
                      </span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {count} ·{" "}
                        {data.total_executions
                          ? Math.round((count / data.total_executions) * 100)
                          : 0}
                        %
                      </span>
                    </div>
                    <div
                      className="h-1.5 overflow-hidden rounded-full bg-muted"
                      role="presentation"
                    >
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${data.total_executions ? (count / data.total_executions) * 100 : 0}%`,
                          backgroundColor: `var(--chart-${(index % 5) + 1})`,
                        }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(18rem,1fr)]">
            <section
              aria-labelledby="recent-activity-title"
              className="min-w-0 border-t border-border pt-5"
            >
              <h3 id="recent-activity-title" className="text-sm font-semibold">
                Recent execution activity
              </h3>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Up to 10 records in this date range, newest first. Times are UTC.
              </p>
              {data.recent_executions.length === 0 ? (
                <p className="mt-4 text-sm text-muted-foreground">
                  No recent execution records in this period.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-border" aria-label="Recent execution records">
                  {data.recent_executions.map((execution) => (
                    <li
                      key={execution.execution_id}
                      className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 first:pt-1"
                    >
                      <div className="min-w-0">
                        <Link
                          className="font-mono text-xs underline focus-visible:outline-2 focus-visible:outline-ring"
                          title={execution.execution_id}
                          to={`/resolution/executions/${execution.execution_id}`}
                        >
                          Execution {execution.execution_id.slice(0, 8)}
                        </Link>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Created {formatTimestamp(execution.created_at)}
                        </p>
                      </div>
                      <span className="max-w-full break-words rounded-full border border-border px-2.5 py-1 text-xs font-medium">
                        {humanizeStatus(execution.status)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section
              aria-labelledby="verification-outcomes-title"
              className="min-w-0 border-t border-border pt-5"
            >
              <h3 id="verification-outcomes-title" className="text-sm font-semibold">
                Verification attempts
              </h3>
              <Link
                className="mt-2 inline-block text-sm font-medium text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
                to="/verification"
              >
                Open Verification Center
              </Link>
              <Link
                className="ms-3 inline-block text-sm text-primary underline focus-visible:outline-2 focus-visible:outline-ring"
                to="/audit"
              >
                Open Audit Center
              </Link>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {data.verification_attempts} persisted attempt records verified during this period.
                Multiple attempts for one execution count separately.
              </p>
              <ul className="mt-3 space-y-2" aria-label="Verification attempts by outcome">
                {data.verification_outcomes.map(({ status, count }) => (
                  <li key={status} className="flex justify-between gap-3 text-sm">
                    <span>{humanizeStatus(status)}</span>
                    <span className="tabular-nums text-muted-foreground">{count}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
          {analytics.isFetching && (
            <p className="text-xs text-muted-foreground" role="status">
              Refreshing analytics…
            </p>
          )}
          {data.total_executions === 0 && data.verification_attempts === 0 && (
            <EmptyState
              title="No analytics for this period"
              description="No scoped executions or verification attempts were recorded in the selected UTC date range."
            />
          )}
        </>
      )}
    </section>
  );
}
