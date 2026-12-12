import { PageContainer, PageHeader } from "@/components/layout/page-layout";
import { useMatches } from "react-router";
import { navigationRegistry } from "@/components/layout/navigation";
import { useAuth } from "@/features/auth/auth-context";

export function FeatureUnavailablePage() {
  const { state } = useAuth();
  const match = useMatches().at(-1);
  const routeEntries =
    match?.handle && typeof match.handle === "object" && "featureEntries" in match.handle
      ? match.handle.featureEntries
      : undefined;
  const featureId =
    Array.isArray(routeEntries) && state.status === "authenticated"
      ? routeEntries.find(
          (entry) =>
            typeof entry === "object" &&
            entry !== null &&
            "roles" in entry &&
            Array.isArray(entry.roles) &&
            entry.roles.includes(state.account.role),
        )
      : undefined;
  const entry =
    featureId && typeof featureId === "object" && "id" in featureId
      ? navigationRegistry.find((item) => item.id === featureId.id)
      : undefined;
  if (!entry) return null;
  return (
    <PageContainer>
      <PageHeader
        section={`${entry.availability} capability`}
        title={entry.label}
        description={entry.description ?? "This capability is not available yet."}
      />
      <section className="max-w-2xl rounded-xl border border-border bg-card p-5">
        <p className="text-sm text-muted-foreground">
          {entry.availability === "unsupported"
            ? "This capability is not supported by the current API and is unavailable. No business data was requested."
            : "This area is planned and currently unavailable. No business data was requested."}
        </p>
      </section>
    </PageContainer>
  );
}
