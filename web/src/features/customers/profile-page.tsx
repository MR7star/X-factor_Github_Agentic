import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { ApiError, apiRequest } from "@/api/client";
import type {
  MyCustomerApiV1ResourcesMeGetData,
  MyCustomerApiV1ResourcesMeGetResponse,
} from "@/api/generated";
import { queryKeys } from "@/api/query-keys";
import { PageContainer, PageHeader } from "@/components/layout/page-layout";
import { CopyButton } from "@/components/shared/copy-button";
import { IdentifierText } from "@/components/shared/identifier";
import { ErrorState, LoadingState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth/auth-context";

const profilePath: MyCustomerApiV1ResourcesMeGetData["url"] = "/api/v1/resources/me";

function readProfile(data: MyCustomerApiV1ResourcesMeGetResponse) {
  const { id, name, email, phone } = data ?? {};
  if (
    typeof id !== "string" ||
    typeof name !== "string" ||
    typeof email !== "string" ||
    (phone !== null && typeof phone !== "string")
  ) {
    throw new ApiError("invalid_response", "The customer profile returned unexpected data.");
  }
  return { id, name, email, phone };
}

export function CustomerProfilePage() {
  const { state } = useAuth();
  if (state.status !== "authenticated" || state.account.role !== "CUSTOMER") return null;
  return <Profile sessionId={state.sessionId} />;
}

function Profile({ sessionId }: { sessionId: string }) {
  const profile = useQuery({
    queryKey: queryKeys.authenticated(sessionId, "customers", "profile"),
    queryFn: async ({ signal }) =>
      readProfile(await apiRequest<MyCustomerApiV1ResourcesMeGetResponse>(profilePath, { signal })),
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  return (
    <PageContainer>
      <PageHeader
        section="My Records"
        title="Customer Profile"
        description="Contact information from the enterprise customer record linked to your account."
        actions={
          <Button
            variant="outline"
            disabled={profile.isFetching}
            onClick={() => void profile.refetch()}
          >
            <RefreshCw aria-hidden="true" /> Refresh profile
          </Button>
        }
      />
      {profile.isPending && <LoadingState label="Loading customer profile" />}
      {profile.isError && (
        <div className="space-y-3">
          <ErrorState
            title="Customer profile unavailable"
            description="We could not load the enterprise customer profile for this account."
          />
          <Button
            variant="outline"
            disabled={profile.isFetching}
            onClick={() => void profile.refetch()}
          >
            Retry profile
          </Button>
        </div>
      )}
      {profile.isSuccess && (
        <section
          aria-label="Enterprise customer record"
          className="max-w-3xl rounded-lg border border-border bg-card p-5 sm:p-6"
        >
          <h2 className="text-xl font-semibold wrap-anywhere">{profile.data.name}</h2>
          <dl className="mt-4 grid gap-4 border-t border-border pt-4 text-sm sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="mb-1 text-muted-foreground">Contact email</dt>
              <dd className="wrap-anywhere">{profile.data.email}</dd>
            </div>
            <div>
              <dt className="mb-1 text-muted-foreground">Phone</dt>
              <dd>{profile.data.phone ?? "Unavailable"}</dd>
            </div>
            <div className="min-w-0 sm:col-span-2">
              <dt className="mb-1 text-muted-foreground">Customer ID</dt>
              <dd className="flex flex-wrap items-center gap-2">
                <IdentifierText value={profile.data.id} label="customer ID" />
                <CopyButton label="customer ID" value={profile.data.id} sessionId={sessionId} />
              </dd>
            </div>
          </dl>
        </section>
      )}
    </PageContainer>
  );
}
