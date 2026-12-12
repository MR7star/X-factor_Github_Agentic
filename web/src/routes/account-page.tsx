import { ShieldCheck } from "lucide-react";
import { roleLabels } from "@/components/layout/navigation";
import { PageContainer, PageHeader } from "@/components/layout/page-layout";
import { CopyButton } from "@/components/shared/copy-button";
import { useAuth } from "@/features/auth/auth-context";

export function AccountPage() {
  const { state } = useAuth();
  if (state.status !== "authenticated") return null;
  const { email, role } = state.account;
  return (
    <PageContainer>
      <PageHeader
        section="Account"
        title="Account details"
        description="Review the identity and role X-Factor confirmed for your current session."
      />
      <section
        aria-labelledby="identity-title"
        className="max-w-2xl rounded-xl border border-border bg-card p-6"
      >
        <h2 id="identity-title" className="flex items-center gap-2 text-base font-semibold">
          <ShieldCheck aria-hidden="true" className="size-5 text-primary" /> Signed-in identity
        </h2>
        <dl className="mt-5 divide-y divide-border border-t border-border text-sm">
          <div className="grid gap-1 py-4 sm:grid-cols-[8rem_minmax(0,1fr)]">
            <dt className="text-muted-foreground">Email address</dt>
            <dd className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 break-all font-medium">{email}</span>
              <CopyButton value={email} label="email address" sessionId={state.sessionId} />
            </dd>
          </div>
          <div className="grid gap-1 pt-4 sm:grid-cols-[8rem_minmax(0,1fr)]">
            <dt className="text-muted-foreground">Role</dt>
            <dd className="font-medium">{roleLabels[role]}</dd>
          </div>
        </dl>
      </section>
    </PageContainer>
  );
}
