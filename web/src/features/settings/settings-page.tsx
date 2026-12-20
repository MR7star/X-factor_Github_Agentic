import { useQuery } from "@tanstack/react-query";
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

const themes: { value: ThemePreference; label: string; detail: string }[] = [
  { value: "dark", label: "Dark", detail: "Use the dark color scheme." },
  { value: "light", label: "Light", detail: "Use the light color scheme." },
  { value: "system", label: "System", detail: "Follow this device's color scheme." },
];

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
        description="Review your current account and adjust the appearance of this browser."
      />
      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <PageSection
          title="Signed-in account"
          description="Identity and role are supplied by the current authenticated session."
        >
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="text-muted-foreground">Email address</dt>
              <dd className="font-medium break-all">{account.email}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Role</dt>
              <dd className="font-medium">{roleLabels[account.role]}</dd>
            </div>
            {account.customer_id && (
              <div>
                <dt className="text-muted-foreground">Linked customer ID</dt>
                <dd className="font-mono wrap-anywhere">{account.customer_id}</dd>
              </div>
            )}
            <div>
              <dt className="text-muted-foreground">Session expiry</dt>
              <dd>
                {Number.isNaN(expiry.valueOf())
                  ? "Not available"
                  : `${new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(expiry)} UTC`}
              </dd>
            </div>
          </dl>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link to="/account">Account details</Link>
            </Button>
            <Button type="button" variant="outline" onClick={() => void logout()}>
              Sign out
            </Button>
          </div>
        </PageSection>
        <PageSection
          title="Appearance"
          description="This non-sensitive choice is saved only in this browser."
        >
          <div
            role="group"
            aria-label="Appearance preference"
            className="grid gap-2 sm:grid-cols-3"
          >
            {themes.map(({ value, label, detail }) => (
              <Button
                key={value}
                type="button"
                variant={theme === value ? "default" : "outline"}
                aria-pressed={theme === value}
                onClick={() => setTheme(value)}
                className="h-auto min-h-16 flex-col items-start whitespace-normal text-left"
              >
                <span>{label}</span>
                <span className="text-xs font-normal opacity-80">{detail}</span>
              </Button>
            ))}
          </div>
        </PageSection>
      </div>
      <PageSection
        title="Service readiness"
        description="A fresh database readiness check is performed when this page needs one; it does not test AI-provider connectivity."
      >
        <p role="status" className="text-sm">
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
          Refresh readiness
        </Button>
      </PageSection>
      {account.role === "ADMIN" && (
        <PageSection
          title="Runtime information"
          description="Configured provider names and status are reported by the existing administrator-only endpoint. This does not establish live connectivity."
        >
          <div className="space-y-2 text-sm">
            <RuntimeInfoPanel
              loading={runtime.isPending}
              error={runtime.isError}
              data={runtime.data}
            />
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={runtime.isFetching}
            onClick={() => void runtime.refetch()}
          >
            Refresh runtime information
          </Button>
        </PageSection>
      )}
      <p className="text-sm text-muted-foreground">
        Account profile edits, password changes, and server-managed preferences are not available in
        this application.
      </p>
    </PageContainer>
  );
}
