import { lazy, Suspense } from "react";
import { Navigate, Outlet, useLocation } from "react-router";
import { LoadingState } from "@/components/shared/states";
import type { AuthenticatedRole } from "@/api/auth";
import { useAuth } from "@/features/auth/auth-context";
import { loginDestination } from "@/features/auth/login-destination";

const AccessDeniedPage = lazy(() =>
  import("@/features/auth/access-denied-page").then(({ AccessDeniedPage }) => ({
    default: AccessDeniedPage,
  })),
);

function currentDestination(location: ReturnType<typeof useLocation>): string {
  return `${location.pathname}${location.search}${location.hash}`;
}

export function RequireAuth() {
  const { state } = useAuth();
  const location = useLocation();
  if (state.status === "authenticating") {
    return (
      <main className="mx-auto flex min-h-screen max-w-5xl items-center px-6">
        <LoadingState label="Signing in" />
      </main>
    );
  }
  if (state.status !== "authenticated") {
    return (
      <Navigate
        to="/login"
        replace
        state={{
          from:
            state.status === "unauthenticated" && !state.signedOut
              ? currentDestination(location)
              : undefined,
          expired: state.status === "session-expired",
        }}
      />
    );
  }
  return <Outlet />;
}

export function RequireRole({ roles }: { roles: readonly AuthenticatedRole[] }) {
  const { state } = useAuth();
  if (state.status !== "authenticated") return <Navigate to="/login" replace />;
  if (!roles.includes(state.account.role)) {
    return (
      <Suspense fallback={<LoadingState label="Checking access" />}>
        <AccessDeniedPage />
      </Suspense>
    );
  }
  return <Outlet />;
}

export function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const { state } = useAuth();
  const location = useLocation();
  const navigationState =
    location.state && typeof location.state === "object"
      ? (location.state as { from?: unknown })
      : undefined;
  if (state.status === "authenticated") {
    return (
      <Navigate
        to={loginDestination(navigationState?.from, state.account.role)}
        replace
        state={null}
      />
    );
  }
  return children;
}
