import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/features/auth/auth-context";
import { loginDestination } from "@/features/auth/login-destination";
import { AuthPageLayout } from "./auth-page-layout";

type LoginNavigationState = { from?: unknown; expired?: unknown; registeredEmail?: unknown };

function readNavigationState(value: unknown): LoginNavigationState {
  return value && typeof value === "object" ? (value as LoginNavigationState) : {};
}

function loginErrorMessage(error: ApiError): string {
  if (error.kind === "unauthorized") return "The email or password is incorrect.";
  if (error.kind === "rate_limited") return "Too many sign-in attempts. Wait before trying again.";
  return error.message;
}

export function LoginPage() {
  const { login, state } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const navigationState = readNavigationState(location.state);
  const [email, setEmail] = useState(
    typeof navigationState.registeredEmail === "string" ? navigationState.registeredEmail : "",
  );
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitError, setSubmitError] = useState<ApiError | null>(null);
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const isSubmitting = state.status === "authenticating";
  const retrySeconds = retryAt === null ? 0 : Math.max(0, Math.ceil((retryAt - now) / 1000));

  useEffect(() => {
    if (retryAt === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [retryAt]);

  const error = submitError ?? (state.status === "authentication-error" ? state.error : null);
  const visibleError = useMemo(() => (error ? loginErrorMessage(error) : null), [error]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting || retrySeconds > 0) return;
    setSubmitError(null);
    try {
      const account = await login(email, password);
      if (account)
        navigate(loginDestination(navigationState.from, account.role), {
          replace: true,
          state: null,
        });
    } catch (reason) {
      const normalized =
        reason instanceof ApiError
          ? reason
          : new ApiError("invalid_response", "Sign-in could not be completed.");
      setSubmitError(normalized);
      if (normalized.kind === "rate_limited" && normalized.retryAfterSeconds !== undefined) {
        setNow(Date.now());
        setRetryAt(Date.now() + normalized.retryAfterSeconds * 1000);
      }
    }
  }

  return (
    <AuthPageLayout>
      <div className="grid gap-2">
        <h1 className="text-3xl leading-tight font-semibold tracking-[-0.045em] sm:text-4xl">
          Welcome back
        </h1>
        <p className="text-sm leading-6 text-muted-foreground">
          Sign in to your X-Factor workspace.
        </p>
      </div>
      {typeof navigationState.registeredEmail === "string" && (
        <p
          role="status"
          className="rounded-lg border border-success/40 bg-success/5 p-3 text-sm text-success"
        >
          Account created. Sign in with your new password to continue.
        </p>
      )}
      {(navigationState.expired === true || state.status === "session-expired") && (
        <p
          className="rounded-lg border border-border bg-muted p-3 text-sm text-muted-foreground"
          role="status"
        >
          Your session expired. Sign in again to continue.
        </p>
      )}
      {state.status === "unauthenticated" && state.logoutUnconfirmed && (
        <p
          className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
          role="status"
        >
          You are signed out in this browser, but the service could not confirm token revocation.
        </p>
      )}
      {visibleError && (
        <p
          className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
          role="alert"
        >
          {visibleError}
          {error?.kind === "rate_limited" && retrySeconds > 0 && (
            <span className="mt-1 block">Try again in {retrySeconds} seconds.</span>
          )}
        </p>
      )}
      <form className="grid gap-4 [&_input]:h-11 [&_input]:text-base" onSubmit={handleSubmit}>
        <div className="auth-field">
          <Label htmlFor="login-email">Email address</Label>
          <Input
            id="login-email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            maxLength={320}
            placeholder="you@company.com"
            value={email}
            onChange={(event) => setEmail(event.currentTarget.value)}
            onBlur={() => setEmail((value) => value.trim().toLowerCase())}
            disabled={isSubmitting || retrySeconds > 0}
          />
        </div>
        <div className="auth-field">
          <Label htmlFor="login-password">Password</Label>
          <div className="auth-password">
            <Input
              id="login-password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
              minLength={1}
              maxLength={1024}
              className="pe-11"
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
              disabled={isSubmitting || retrySeconds > 0}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setShowPassword((value) => !value)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              disabled={isSubmitting}
            >
              {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </Button>
          </div>
        </div>
        <Button
          className="w-full"
          size="lg"
          type="submit"
          disabled={isSubmitting || retrySeconds > 0}
          aria-busy={isSubmitting}
        >
          {isSubmitting ? "Signing in…" : retrySeconds > 0 ? `Wait ${retrySeconds}s` : "Sign in"}
          {!isSubmitting && retrySeconds === 0 && <ArrowRight aria-hidden="true" />}
        </Button>
      </form>
      <div className="grid gap-2 pt-1">
        <p className="text-center text-sm text-muted-foreground">
          New customer?{" "}
          <Link
            to="/signup"
            className="font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          >
            Sign up
          </Link>
        </p>
        <p className="mx-auto max-w-[38ch] text-center text-xs leading-5 text-muted-foreground">
          Approver and administrator access is managed by your organization.
        </p>
      </div>
    </AuthPageLayout>
  );
}
