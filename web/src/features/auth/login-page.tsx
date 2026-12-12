import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, LockKeyhole, ShieldCheck } from "lucide-react";
import { useLocation, useNavigate } from "react-router";
import { ApiError } from "@/api/client";
import { BrandMark } from "@/components/shared/brand-mark";
import { ThemeSwitcher } from "@/components/shared/theme-switcher";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/features/auth/auth-context";
import { safeInternalDestination } from "@/features/auth/safe-destination";

type LoginNavigationState = { from?: unknown; expired?: unknown };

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
  const destination = safeInternalDestination(navigationState.from) ?? "/";
  const [email, setEmail] = useState("");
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
      await login(email, password);
      navigate(destination, { replace: true });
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
    <main className="min-h-screen bg-background px-5 py-5 text-foreground sm:px-8 sm:py-7">
      <header className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <BrandMark label={false} className="brand-tile" />
          <div>
            <p className="text-sm font-semibold tracking-tight">X-Factor</p>
            <p className="hidden text-xs text-muted-foreground sm:block">Enterprise operations</p>
          </div>
        </div>
        <ThemeSwitcher />
      </header>

      <section className="mx-auto grid min-h-[calc(100vh-6rem)] w-full max-w-7xl items-center gap-12 py-12 lg:grid-cols-[minmax(0,1.1fr)_minmax(21rem,.9fr)] lg:gap-20">
        <div className="max-w-2xl">
          <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground">
            <ShieldCheck aria-hidden="true" className="size-3.5 text-primary" />
            Account-secured workspace
          </p>
          <h1 className="max-w-xl text-4xl font-semibold tracking-[-0.04em] sm:text-5xl lg:text-6xl">
            Move complex work forward with confidence.
          </h1>
          <p className="mt-6 max-w-xl text-base leading-7 text-muted-foreground sm:text-lg">
            Sign in to access your X-Factor workspace for policy-guided enterprise resolution.
          </p>
          <div className="mt-10 hidden max-w-lg grid-cols-2 gap-3 sm:grid">
            <div className="rounded-xl border border-border bg-card/70 p-4">
              <span className="mb-3 grid size-9 place-items-center rounded-lg bg-primary/10 text-primary">
                <LockKeyhole aria-hidden="true" className="size-4" />
              </span>
              <p className="text-sm font-medium">Private by design</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Your session stays in this browser tab.
              </p>
            </div>
            <div className="rounded-xl border border-border bg-card/70 p-4">
              <span className="mb-3 grid size-9 place-items-center rounded-lg bg-primary/10 text-primary">
                <ShieldCheck aria-hidden="true" className="size-4" />
              </span>
              <p className="text-sm font-medium">Verified access</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Your account permissions are confirmed by the service.
              </p>
            </div>
          </div>
        </div>

        <Card className="mx-auto w-full max-w-md">
          <CardHeader className="space-y-2 p-6 sm:p-7">
            <CardTitle className="text-2xl tracking-tight">Welcome back</CardTitle>
            <CardDescription>Enter your account details to continue.</CardDescription>
          </CardHeader>
          <CardContent className="px-6 pb-6 sm:px-7 sm:pb-7">
            {navigationState.expired === true && (
              <p
                className="mb-5 rounded-lg border border-border bg-muted px-3.5 py-3 text-sm text-muted-foreground"
                role="status"
              >
                Your session expired. Sign in again to continue.
              </p>
            )}
            {state.status === "unauthenticated" && state.logoutUnconfirmed && (
              <p
                className="mb-5 rounded-lg border border-destructive/40 bg-destructive/5 px-3.5 py-3 text-sm text-destructive"
                role="status"
              >
                You are signed out in this browser, but the service could not confirm token
                revocation.
              </p>
            )}
            {visibleError && (
              <p
                className="mb-5 rounded-lg border border-destructive/40 bg-destructive/5 px-3.5 py-3 text-sm text-destructive"
                role="alert"
              >
                {visibleError}
                {error?.kind === "rate_limited" && retrySeconds > 0 && (
                  <span className="mt-1 block">Try again in {retrySeconds} seconds.</span>
                )}
              </p>
            )}
            <form className="space-y-5" onSubmit={handleSubmit}>
              <div className="space-y-2">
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
              <div className="space-y-2">
                <Label htmlFor="login-password">Password</Label>
                <div className="relative">
                  <Input
                    id="login-password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    minLength={1}
                    maxLength={1024}
                    className="pr-12"
                    value={password}
                    onChange={(event) => setPassword(event.currentTarget.value)}
                    disabled={isSubmitting || retrySeconds > 0}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute right-0 top-0"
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
                {isSubmitting
                  ? "Signing in…"
                  : retrySeconds > 0
                    ? `Wait ${retrySeconds}s`
                    : "Sign in"}
                {!isSubmitting && retrySeconds === 0 && <ArrowRight aria-hidden="true" />}
              </Button>
            </form>
            <p className="mt-5 text-center text-xs leading-5 text-muted-foreground">
              Access is managed by your organization. Contact your administrator if you need an
              account.
            </p>
          </CardContent>
        </Card>
      </section>
      <p className="mx-auto max-w-7xl pb-1 text-center text-xs text-muted-foreground">
        © {new Date().getFullYear()} X-Factor · Enterprise Resolution Platform
      </p>
    </main>
  );
}
