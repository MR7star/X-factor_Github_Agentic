import { ArrowUpRight, ShieldCheck, Workflow } from "lucide-react";
import { Link } from "react-router";
import { BrandMark } from "@/components/shared/brand-mark";
import { ThemeSwitcher } from "@/components/shared/theme-switcher";
import { Button } from "@/components/ui/button";

export function HomePage() {
  return (
    <main className="min-h-screen px-5 py-6 sm:px-8 sm:py-8">
      <header className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4">
        <BrandMark />
        <ThemeSwitcher />
      </header>
      <section className="mx-auto grid min-h-[calc(100vh-9rem)] w-full max-w-7xl items-center gap-12 py-16 lg:grid-cols-[minmax(0,1.15fr)_minmax(20rem,.85fr)] lg:gap-20">
        <div className="max-w-3xl">
          <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground">
            <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />
            Enterprise Resolution Platform
          </p>
          <h1 className="max-w-2xl text-4xl font-semibold tracking-[-0.04em] sm:text-5xl lg:text-6xl">
            Resolve complex operations with clarity.
          </h1>
          <p className="mt-6 max-w-xl text-base leading-7 text-muted-foreground sm:text-lg">
            A composed workspace for accountable enterprise resolution, policy-guided actions, and
            independently verified outcomes.
          </p>
          {import.meta.env.DEV && (
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Button asChild>
                <Link to="/__design-system">
                  Explore the interface foundation
                  <ArrowUpRight aria-hidden="true" />
                </Link>
              </Button>
              <span className="text-sm text-muted-foreground">
                Foundation preview · development only
              </span>
            </div>
          )}
          <p className="mt-8 max-w-lg text-sm leading-6 text-muted-foreground">
            The React client is under construction. No enterprise data, account session, or
            operational actions are connected in this foundation stage.
          </p>
        </div>
        <div className="relative mx-auto w-full max-w-lg">
          <div
            aria-hidden="true"
            className="absolute -inset-6 rounded-[2rem] bg-primary/5 blur-2xl"
          />
          <div className="relative rounded-2xl border border-border bg-card p-6 shadow-card sm:p-8">
            <div className="flex items-center gap-3 border-b border-border pb-5">
              <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Workflow aria-hidden="true" className="size-5" />
              </div>
              <div>
                <p className="text-sm font-semibold">Resolution lifecycle</p>
                <p className="text-xs text-muted-foreground">Built for accountable outcomes</p>
              </div>
            </div>
            <ol className="mt-6 space-y-5">
              {[
                ["01", "Understand the request", "Structured context and policy evidence"],
                ["02", "Review consequential actions", "Human approval where required"],
                ["03", "Verify the outcome", "Independent checks and clear audit"],
              ].map(([number, title, detail], index) => (
                <li className="flex gap-4" key={number}>
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border font-mono text-xs text-muted-foreground">
                    {number}
                  </span>
                  <div className="min-w-0 flex-1 border-b border-border pb-4 last:border-0 last:pb-0">
                    <p className="text-sm font-medium">{title}</p>
                    <p className="mt-1 text-sm text-muted-foreground">{detail}</p>
                  </div>
                  {index === 2 && (
                    <ShieldCheck aria-hidden="true" className="mt-1 size-4 text-success" />
                  )}
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>
      <footer className="mx-auto flex max-w-7xl items-center justify-between border-t border-border pt-5 text-xs text-muted-foreground">
        <span>X-Factor · Enterprise Resolution Platform</span>
        <span>Foundation preview only</span>
      </footer>
    </main>
  );
}
