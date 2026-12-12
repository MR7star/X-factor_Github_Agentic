import { ArrowDown, ArrowUpRight, Compass, ShieldCheck } from "lucide-react";
import { Link } from "react-router";
import { AccountIcon } from "@/components/layout/account-menu";
import {
  accountDetails,
  plannedFeaturesFor,
  roleLabels,
  roleWorkspaces,
} from "@/components/layout/navigation";
import { navigationIcon } from "@/components/layout/navigation-icons";
import { PageContainer, PageHeader, PageSection } from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth/auth-context";

export function HomePage() {
  const { state } = useAuth();
  if (state.status !== "authenticated") return null;
  const { account } = state;
  const workspace = roleWorkspaces[account.role];
  const planned = plannedFeaturesFor(account.role);

  return (
    <PageContainer>
      <PageHeader
        section={workspace.section}
        title={workspace.title}
        description={workspace.description}
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <section
          aria-labelledby="workspace-title"
          className="workspace-intro relative isolate flex min-h-60 flex-col items-start overflow-hidden rounded-xl border border-primary/25 p-6 sm:p-7"
        >
          <span className="mb-5 grid size-10 place-items-center rounded-lg border border-primary/25 bg-card text-primary">
            <Compass aria-hidden="true" className="size-5" />
          </span>
          <h2 id="workspace-title" className="text-xl font-semibold tracking-tight">
            Get oriented
          </h2>
          <p className="mt-2 mb-5 max-w-sm text-sm leading-6 text-muted-foreground">
            {workspace.guidance}
          </p>
          <Button asChild variant="outline" className="mt-auto bg-card">
            <a href="#planned-heading">
              See planned tools <ArrowDown aria-hidden="true" />
            </a>
          </Button>
        </section>

        <section
          aria-labelledby="session-title"
          className="flex min-w-0 flex-col rounded-xl border border-border bg-card p-6"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="session-title" className="text-base font-semibold">
                Your account
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Identity verified for this session.
              </p>
            </div>
            <ShieldCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
          </div>
          <div className="my-5 flex min-w-0 items-center gap-3 rounded-lg border border-border bg-background p-3">
            <AccountIcon />
            <div className="min-w-0">
              <p className="text-sm font-medium break-all">{account.email}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{roleLabels[account.role]}</p>
            </div>
          </div>
          <Button
            asChild
            variant="ghost"
            className="mt-auto self-start px-0 text-primary hover:bg-transparent hover:underline"
          >
            <Link to={accountDetails.route}>
              View account details <ArrowUpRight aria-hidden="true" />
            </Link>
          </Button>
        </section>
      </div>

      <PageSection
        title="Upcoming capabilities"
        description="These areas are still in development."
        className="mt-8 border-t border-border pt-7"
      >
        <ul className="mt-4 grid gap-3 sm:grid-cols-3">
          {planned.map(({ id, icon, label, description }) => {
            const Icon = navigationIcon(icon);
            return (
              <li
                key={id}
                className="flex min-w-0 flex-col rounded-xl border border-border bg-card p-4 sm:p-5"
              >
                <div className="mb-4 flex items-center justify-between gap-2">
                  <span className="grid size-9 shrink-0 place-items-center rounded-md border border-border bg-secondary text-secondary-foreground">
                    <Icon aria-hidden="true" className="size-[1.125rem]" />
                  </span>
                  <span className="rounded border border-border px-2 py-0.5 text-[0.6875rem] font-medium text-muted-foreground">
                    Planned
                  </span>
                </div>
                <h3 className="text-sm font-semibold">{label}</h3>
                <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{description}</p>
              </li>
            );
          })}
        </ul>
      </PageSection>
    </PageContainer>
  );
}
