import { useCallback, useState } from "react";
import { useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, RefreshCw } from "lucide-react";
import { PageContainer, PageHeader, PageSection } from "@/components/layout/page-layout";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { queryKeys } from "@/api/query-keys";
import { useAuth } from "@/features/auth/auth-context";
import { readinessDescription } from "./policy-api";
import { policyDocumentQuery, policyLibraryQuery, policyReadinessQuery } from "./policy-queries";
import { PolicySearch } from "./policy-search";

export default function PolicyPage() {
  const { state } = useAuth();
  if (state.status !== "authenticated") return null;
  return <PolicyWorkspace key={state.sessionId} sessionId={state.sessionId} />;
}

function PolicyWorkspace({ sessionId }: { sessionId: string }) {
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const [denied, setDenied] = useState(false);
  const [filter, setFilter] = useState(searchParams.get("identifier")?.slice(0, 96) ?? "");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const authorizationLost = useCallback(() => {
    setDenied(true);
    setSelectedId(null);
    queryClient.removeQueries({ queryKey: queryKeys.authenticated(sessionId, "policy") });
  }, [queryClient, sessionId]);
  const readiness = useQuery({
    ...policyReadinessQuery(sessionId, authorizationLost),
    enabled: !denied,
  });
  const library = useQuery({
    ...policyLibraryQuery(sessionId, authorizationLost),
    enabled: !denied,
  });
  const document = useQuery({
    ...policyDocumentQuery(sessionId, selectedId ?? "", authorizationLost),
    enabled: !!selectedId && !denied,
  });
  const forbidden =
    denied ||
    readiness.data === null ||
    library.data === null ||
    (selectedId !== null && document.data === null);
  if (forbidden) {
    return (
      <PageContainer>
        <PageHeader
          section="Intelligence"
          title="Policy Intelligence"
          description="Policy access is no longer available for this session."
        />
        <ErrorState
          title="Policy access unavailable"
          description="Protected policy content has been removed. Sign in again if you believe this is unexpected."
        />
      </PageContainer>
    );
  }

  const rows = library.data ?? [];
  const term = filter.trim().toLocaleLowerCase();
  const filtered = rows.filter((row) =>
    [row.title, row.policy_identifier, row.category].some((value) =>
      value.toLocaleLowerCase().includes(term),
    ),
  );
  return (
    <PageContainer>
      <PageHeader
        section="Intelligence"
        title="Policy Intelligence"
        description="Explore the authorized policy library and retrieve source passages. Retrieved text is evidence, not an eligibility decision."
      />
      <div
        className="mb-7 rounded-xl border border-border bg-card p-4 sm:p-5"
        aria-label="Policy index readiness"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-semibold">Policy retrieval availability</h2>
            {readiness.isLoading ? (
              <p className="mt-1 text-sm text-muted-foreground">Checking availability…</p>
            ) : readiness.isError ? (
              <p className="mt-1 text-sm text-muted-foreground">
                Availability check failed. Index status is unknown.
              </p>
            ) : readiness.data ? (
              <>
                <p className="mt-1 text-sm">{readinessDescription(readiness.data)}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {readiness.data.retrieval_mode.toUpperCase()} mode ·{" "}
                  {readiness.data.embedding_provider} embeddings · Provider connectivity{" "}
                  {readiness.data.embedding_connectivity === "unknown"
                    ? "unverified"
                    : "not applicable"}
                </p>
              </>
            ) : null}
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void readiness.refetch()}
            disabled={readiness.isFetching}
            aria-label="Refresh policy availability"
          >
            <RefreshCw aria-hidden="true" /> Refresh
          </Button>
        </div>
      </div>
      <div className="grid min-w-0 gap-8 xl:grid-cols-[minmax(0,1.45fr)_minmax(20rem,0.85fr)]">
        <div className="min-w-0">
          <PolicySearch
            documents={rows}
            onInspect={setSelectedId}
            onAuthorizationLoss={authorizationLost}
          />
        </div>
        <PageSection
          title="Policy library"
          description="Filter the loaded document metadata. Filtering does not submit a semantic search."
          className="min-w-0"
        >
          <label htmlFor="policy-filter" className="block text-sm font-medium">
            Filter documents
          </label>
          <input
            id="policy-filter"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            className="mt-2 h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring"
            placeholder="Title, identifier, or category"
          />
          <div className="mt-4">
            {library.isLoading ? (
              <LoadingState label="Loading policy library" />
            ) : library.isError ? (
              <>
                <ErrorState
                  title="Policy library unavailable"
                  description="Document metadata could not be loaded."
                />
                <Button className="mt-3" variant="outline" onClick={() => void library.refetch()}>
                  Retry library
                </Button>
              </>
            ) : filtered.length === 0 ? (
              <EmptyState
                title={term ? "No matching documents" : "No active documents"}
                description={
                  term ? "Try another library filter." : "No active policy documents are available."
                }
              />
            ) : (
              <ul className="space-y-2" aria-label="Policy documents">
                {filtered.map((row) => (
                  <li key={row.id} className="min-w-0 rounded-lg border border-border bg-card p-4">
                    <div className="flex gap-3">
                      <BookOpen
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0 text-primary"
                      />
                      <div className="min-w-0 flex-1">
                        <h3 className="wrap-anywhere text-sm font-semibold">{row.title}</h3>
                        <p className="mt-1 wrap-anywhere text-xs text-muted-foreground">
                          {row.policy_identifier} · Version {row.version}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {row.category} · Effective {row.effective_date}
                        </p>
                        <Button
                          className="mt-2"
                          variant="link"
                          onClick={() => setSelectedId(row.id)}
                        >
                          Inspect document
                        </Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </PageSection>
      </div>
      <Sheet
        open={selectedId !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
      >
        <SheetContent
          className="w-[min(48rem,95vw)]"
          aria-describedby="policy-inspection-description"
        >
          <SheetHeader>
            <SheetTitle>Policy document inspection</SheetTitle>
            <SheetDescription id="policy-inspection-description">
              Full sections returned by the authorized document endpoint.
            </SheetDescription>
          </SheetHeader>
          {document.isLoading ? (
            <div className="mt-6">
              <LoadingState label="Loading policy document" />
            </div>
          ) : document.isError ? (
            <div className="mt-6">
              <ErrorState
                title="Document unavailable"
                description="The document could not be loaded or may no longer be active."
              />
            </div>
          ) : document.data ? (
            <div className="mt-6 min-w-0 space-y-6">
              <div>
                <h3 className="wrap-anywhere text-xl font-semibold">{document.data.title}</h3>
                <p className="mt-1 wrap-anywhere text-sm text-muted-foreground">
                  {document.data.policy_identifier} · Version {document.data.version} ·{" "}
                  {document.data.category} · Effective {document.data.effective_date}
                </p>
              </div>
              {document.data.sections.map((section) => (
                <section
                  key={section.section_identifier}
                  className="min-w-0 border-t border-border pt-4"
                >
                  <h4 className="wrap-anywhere font-semibold">{section.section_title}</h4>
                  <p className="mt-1 wrap-anywhere text-xs text-muted-foreground">
                    Section {section.section_identifier}
                  </p>
                  <p className="mt-3 whitespace-pre-wrap wrap-anywhere text-sm leading-7">
                    {section.text}
                  </p>
                </section>
              ))}
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </PageContainer>
  );
}
