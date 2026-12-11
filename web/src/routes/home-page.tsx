import { LogOut, ShieldCheck } from "lucide-react";
import { BrandMark } from "@/components/shared/brand-mark";
import { ThemeSwitcher } from "@/components/shared/theme-switcher";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/features/auth/auth-context";

const roleLabels = {
  CUSTOMER: "Customer",
  APPROVER: "Approver",
  ADMIN: "Administrator",
} as const;

export function HomePage() {
  const { state, logout } = useAuth();
  if (state.status !== "authenticated") return null;

  return (
    <main className="min-h-screen bg-background px-5 py-5 text-foreground sm:px-8 sm:py-7">
      <header className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-4">
        <BrandMark />
        <div className="flex items-center gap-3">
          <ThemeSwitcher />
          <Button variant="outline" aria-label="Sign out" onClick={() => void logout()}>
            <LogOut aria-hidden="true" />
            <span className="hidden sm:inline">Sign out</span>
            <span className="sm:hidden">Exit</span>
          </Button>
        </div>
      </header>

      <section className="mx-auto max-w-7xl py-16 sm:py-24">
        <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground">
          <ShieldCheck aria-hidden="true" className="size-3.5 text-primary" />
          Signed in and verified
        </p>
        <h1 className="max-w-3xl text-4xl font-semibold tracking-[-0.04em] sm:text-5xl">
          Welcome to your workspace.
        </h1>
        <p className="mt-5 max-w-2xl text-base leading-7 text-muted-foreground sm:text-lg">
          Your account is connected. The enterprise workspace and operational tools will arrive in
          subsequent stages.
        </p>

        <Card className="mt-10 max-w-xl">
          <CardHeader>
            <CardTitle>Account details</CardTitle>
            <CardDescription>Confirmed by the X-Factor service for this session.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-col gap-1 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
              <span className="text-sm text-muted-foreground">Email address</span>
              <span className="break-all text-sm font-medium">{state.account.email}</span>
            </div>
            <div className="flex flex-col gap-1 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
              <span className="text-sm text-muted-foreground">Account role</span>
              <span className="text-sm font-medium">{roleLabels[state.account.role]}</span>
            </div>
          </CardContent>
        </Card>
      </section>
    </main>
  );
}
