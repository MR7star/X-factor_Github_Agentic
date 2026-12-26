import { useQuery } from "@tanstack/react-query";
import { Check, CircleHelp, LogOut, Monitor, Moon, RefreshCw, Sun, UserRound } from "lucide-react";
import { Link } from "react-router";
import type { AuthenticatedAccount } from "@/api/auth";
import { apiRequest, publicStatusRequest } from "@/api/client";
import type { ReadinessResponse, RuntimeInfoResponse } from "@/api/generated";
import { queryKeys } from "@/api/query-keys";
import { roleLabels } from "@/components/layout/navigation";
import { PageContainer, PageHeader, PageSection } from "@/components/layout/page-layout";
import { useTheme, type ThemePreference } from "@/components/shared/theme-provider";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth/auth-context";
import { RuntimeInfoPanel } from "@/features/dashboard/runtime-info-panel";

const themes = [
  { value: "dark", label: "Dark", detail: "Use the dark color scheme.", icon: Moon },
  { value: "light", label: "Light", detail: "Use the light color scheme.", icon: Sun },
  { value: "system", label: "System", detail: "Follow this device's color scheme.", icon: Monitor },
] satisfies { value: ThemePreference; label: string; detail: string; icon: typeof Moon }[];
const panelStyle = "min-w-0 border-t border-border py-5";

export default function SettingsPage() {
  const { state, logout } = useAuth();
  if (state.status !== "authenticated") return null;
  return (
    <Settings
      key={state.sessionId}
      account={state.account}
      sessionId={state.sessionId}
      expiresAt={state.expiresAt}
      logout={logout}
    />
  );
}

function Settings({
  account,
  sessionId,
  expiresAt,
  logout,
}: {
  account: AuthenticatedAccount;
  sessionId: string;
  expiresAt: string;
  logout: () => Promise<unknown>;
}) {
  const { theme, setTheme } = useTheme();
  const readiness = useQuery({
    queryKey: queryKeys.authenticated(sessionId, "health", "ready"),
    queryFn: ({ signal }) => publicStatusRequest<ReadinessResponse>("/health/ready", signal),
    staleTime: 15_000,
    retry: false,
  });
  const runtime = useQuery({
    queryKey: queryKeys.authenticated(sessionId, "runtime"),
    queryFn: ({ signal }) => apiRequest<RuntimeInfoResponse>("/api/v1/runtime", { signal }),
    enabled: account.role === "ADMIN",
    staleTime: 30_000,
    retry: false,
  });
  const expiry = new Date(expiresAt);
  return (
    <PageContainer>
      <PageHeader
        section="Preferences"
        title="Settings"
        description="Manage how your workspace looks and review your account."
      />
      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:gap-x-12">
        <PageSection
          title="Signed-in account"
          description="Your account and access level."
          className={panelStyle}
        >
          <dl className="grid gap-3 divide-y divide-border text-sm [&>div]:pb-3 [&>div:last-child]:pb-0">
            <div>
              <dt className="text-muted-foreground">Email address</dt>
              <dd className="mt-1 font-medium wrap-anywhere">{account.email}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Role</dt>
              <dd className="mt-1 font-medium">{roleLabels[account.role]}</dd>
            </div>
            {account.customer_id && (
              <div>
                <dt className="text-muted-foreground">Linked customer ID</dt>
                <dd className="mt-1 font-mono text-xs wrap-anywhere">{account.customer_id}</dd>
              </div>
            )}
            <div>
              <dt className="text-muted-foreground">Session expiry</dt>
              <dd className="mt-1">
                {Number.isNaN(expiry.valueOf())
                  ? "Not available"
                  : `${new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(expiry)} UTC`}
              </dd>
            </div>
          </dl>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link to="/account">
                <UserRound aria-hidden="true" /> Account details
              </Link>
            </Button>
            <Button type="button" variant="outline" onClick={() => void logout()}>
              <LogOut aria-hidden="true" /> Sign out
            </Button>
          </div>
        </PageSection>
        <PageSection
          title="Appearance"
          description="Choose a theme. Your selection is saved on this device."
          className={panelStyle}
        >
          <div role="group" aria-label="Appearance preference" className="grid gap-3">
            {themes.map(({ value, label, detail, icon: Icon }) => (
              <Button
                key={value}
                type="button"
                variant="outline"
                aria-pressed={theme === value}
                onClick={() => setTheme(value)}
                className="grid h-auto min-h-16 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 whitespace-normal px-4 py-3 text-left aria-pressed:border-primary aria-pressed:bg-accent"
              >
                <span className="grid size-8 place-items-center text-muted-foreground">
                  <Icon aria-hidden="true" />
                </span>
                <span className="grid gap-1">
                  <span>{label}</span>
                  <span className="text-xs font-normal text-muted-foreground">{detail}</span>
                </span>
                <Check
                  aria-hidden="true"
                  className={theme === value ? "opacity-100" : "opacity-0"}
                />
              </Button>
            ))}
          </div>
        </PageSection>
        <PageSection
          title="Service status"
          description="Check whether the database is available. This check covers database access only."
          className={panelStyle}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="status" className="flex items-center gap-2 text-sm font-medium">
              <span
                aria-hidden="true"
                className={`size-2 rounded-full ${readiness.isPending ? "bg-muted-foreground" : readiness.isSuccess ? "bg-success" : "bg-warning"}`}
              />
              {readiness.isPending
                ? "Checking service readiness"
                : readiness.isSuccess
                  ? "Database ready"
                  : "Service readiness unavailable"}
            </p>
            <Button
              type="button"
              variant="outline"
              disabled={readiness.isFetching}
              onClick={() => void readiness.refetch()}
            >
              <RefreshCw aria-hidden="true" /> Refresh readiness
            </Button>
          </div>
        </PageSection>
        <PageSection
          title="Account support"
          description="For account changes or access problems, contact your organization’s administrator."
          className={panelStyle}
        >
          <p className="text-sm leading-6 text-muted-foreground">
            Profile and password changes are managed outside this workspace.
          </p>
          <Button asChild variant="outline" className="mt-4">
            <Link to="/help">
              <CircleHelp aria-hidden="true" /> Open Help Center
            </Link>
          </Button>
        </PageSection>
        {account.role === "ADMIN" && (
          <PageSection
            title="Runtime information"
            description="Review configured AI providers and reported runtime status. Live connectivity must be verified separately."
            className={`${panelStyle} lg:col-span-2`}
          >
            <div className="space-y-2 text-sm">
              <RuntimeInfoPanel
                loading={runtime.isPending}
                error={runtime.isError}
                data={runtime.data}
              />
            </div>
            <Button
              className="mt-4"
              type="button"
              variant="outline"
              disabled={runtime.isFetching}
              onClick={() => void runtime.refetch()}
            >
              <RefreshCw aria-hidden="true" /> Refresh runtime information
            </Button>
          </PageSection>
        )}
      </div>
    </PageContainer>
  );
}
