import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { authApi, parseAuthenticatedAccount } from "@/api/auth";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthPageLayout } from "./auth-page-layout";

export default function SignupPage() {
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [retrySeconds, setRetrySeconds] = useState(0);
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => () => requestRef.current?.abort(), []);
  useEffect(() => {
    if (retrySeconds <= 0) return;
    const timer = window.setTimeout(
      () => setRetrySeconds((remaining) => Math.max(0, remaining - 1)),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [retrySeconds]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestRef.current || retrySeconds > 0) return;
    setError("");
    if (!name.trim() || password.length < 12 || password !== confirmation) {
      setError(
        !name.trim()
          ? "Enter your name."
          : password.length < 12
            ? "Use at least 12 characters for your password."
            : "The passwords do not match.",
      );
      return;
    }
    const controller = new AbortController();
    requestRef.current = controller;
    setPending(true);
    try {
      const account = parseAuthenticatedAccount(
        await authApi.signup(
          { name: name.trim(), email: email.trim().toLowerCase(), password },
          controller.signal,
        ),
      );
      if (account.role !== "CUSTOMER" || !account.customer_id)
        throw new Error("Unexpected account response");
      if (!controller.signal.aborted)
        navigate("/login", { replace: true, state: { registeredEmail: account.email } });
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (reason instanceof ApiError) {
        setError(
          reason.kind === "network" || reason.kind === "timeout"
            ? "Registration could not be confirmed. Try signing in before submitting again."
            : reason.message,
        );
        if (reason.kind === "rate_limited") setRetrySeconds(reason.retryAfterSeconds ?? 60);
      } else {
        setError("Registration could not be confirmed. Try signing in before submitting again.");
      }
    } finally {
      requestRef.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  const disabled = pending || retrySeconds > 0;
  return (
    <AuthPageLayout>
      <div className="grid gap-2">
        <h1 className="text-3xl leading-tight font-semibold tracking-[-0.045em] sm:text-4xl">
          Create your account
        </h1>
        <p className="text-sm leading-6 text-muted-foreground">
          Start with a new customer workspace.
        </p>
      </div>
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
        >
          {error}
          {retrySeconds > 0 && ` Try again in ${retrySeconds} seconds.`}
        </p>
      )}
      <form className="grid gap-4 [&_input]:h-11 [&_input]:text-base" onSubmit={submit}>
        <div className="auth-field">
          <Label htmlFor="signup-name">Full name</Label>
          <Input
            id="signup-name"
            autoComplete="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={255}
            required
            disabled={disabled}
            placeholder="Your name"
          />
        </div>
        <div className="auth-field">
          <Label htmlFor="signup-email">Email address</Label>
          <Input
            id="signup-email"
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            maxLength={320}
            required
            disabled={disabled}
            placeholder="you@company.com"
          />
        </div>
        <div className="auth-field">
          <Label htmlFor="signup-password">Password</Label>
          <div className="auth-password">
            <Input
              id="signup-password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              minLength={12}
              maxLength={1024}
              required
              disabled={disabled}
              className="pe-11"
              aria-describedby="password-help"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              disabled={pending}
              onClick={() => setShowPassword((value) => !value)}
            >
              {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </Button>
          </div>
          <p id="password-help" className="text-xs text-muted-foreground">
            Use at least 12 characters.
          </p>
        </div>
        <div className="auth-field">
          <Label htmlFor="signup-confirmation">Confirm password</Label>
          <Input
            id="signup-confirmation"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            minLength={12}
            maxLength={1024}
            required
            disabled={disabled}
          />
        </div>
        <Button className="w-full" size="lg" type="submit" disabled={disabled} aria-busy={pending}>
          {pending
            ? "Creating account…"
            : retrySeconds > 0
              ? `Wait ${retrySeconds}s`
              : "Create account"}
          {!disabled && <ArrowRight aria-hidden="true" />}
        </Button>
      </form>
      <div className="grid gap-2 border-t border-border pt-4">
        <p className="text-center text-sm text-muted-foreground">
          Already have an account?{" "}
          <Link
            to="/login"
            className="font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          >
            Sign in
          </Link>
        </p>
        <p className="text-center text-xs leading-5 text-muted-foreground">
          Self-service registration is for new customers. Contact your administrator for enterprise
          access or existing records.
        </p>
      </div>
    </AuthPageLayout>
  );
}
