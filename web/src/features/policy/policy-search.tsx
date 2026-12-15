import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, StaleSessionError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState } from "@/components/shared/states";
import type { PolicyDocumentSummary, PolicySearchResponse } from "./policy-api";
import { searchPolicies } from "./policy-api";
import { PolicyEvidenceList } from "./policy-evidence";

type SearchState =
  | { status: "initial" }
  | { status: "loading"; query: string }
  | { status: "cancelled" }
  | { status: "success"; query: string; response: PolicySearchResponse }
  | { status: "error"; query: string; message: string };

function searchError(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.kind) {
      case "validation":
        return "The query was rejected. Use between 3 and 1,000 characters.";
      case "rate_limited":
        return "The provider is busy or rate limited. You may try again explicitly later.";
      case "timeout":
        return "The search timed out. You may try again explicitly.";
      case "network":
        return "The search service could not be reached.";
      default:
        return "Policy search is unavailable. You may try again explicitly.";
    }
  }
  return "Policy search is unavailable. You may try again explicitly.";
}

export function PolicySearch({
  documents,
  onInspect,
  onAuthorizationLoss,
}: {
  documents: PolicyDocumentSummary[];
  onInspect: (id: string) => void;
  onAuthorizationLoss: () => void;
}) {
  const [query, setQuery] = useState("");
  const [state, setState] = useState<SearchState>({ status: "initial" });
  const controller = useRef<AbortController | null>(null);
  const current = useRef(0);
  const inFlightQuery = useRef<string | null>(null);

  useEffect(
    () => () => {
      current.current += 1;
      controller.current?.abort();
    },
    [],
  );

  function cancel() {
    current.current += 1;
    controller.current?.abort();
    controller.current = null;
    inFlightQuery.current = null;
    setState({ status: "cancelled" });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitted = query.trim();
    if (submitted.length < 3 || submitted.length > 1000) {
      setState({
        status: "error",
        query: submitted,
        message: "Enter between 3 and 1,000 characters.",
      });
      return;
    }
    if (inFlightQuery.current === submitted) return;
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    inFlightQuery.current = submitted;
    const sequence = ++current.current;
    setState({ status: "loading", query: submitted });
    try {
      const response = await searchPolicies({ query: submitted }, request.signal);
      if (sequence !== current.current || request.signal.aborted) return;
      setState({ status: "success", query: submitted, response });
    } catch (error) {
      if (
        sequence !== current.current ||
        request.signal.aborted ||
        error instanceof StaleSessionError
      )
        return;
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        onAuthorizationLoss();
        return;
      }
      setState({ status: "error", query: submitted, message: searchError(error) });
    } finally {
      if (sequence === current.current) {
        controller.current = null;
        inFlightQuery.current = null;
      }
    }
  }

  return (
    <div className="space-y-5">
      <form
        onSubmit={(event) => void submit(event)}
        className="rounded-xl border border-border bg-card p-5"
      >
        <label htmlFor="policy-query" className="block text-sm font-semibold">
          Search policy passages
        </label>
        <p className="mt-1 text-sm text-muted-foreground">
          Submit a query to retrieve matching passages. In LIVE mode, this may call the configured
          embedding provider.
        </p>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end">
          <textarea
            id="policy-query"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            maxLength={1000}
            rows={2}
            className="min-w-0 flex-1 resize-y rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring"
            placeholder="For example: What are the return conditions?"
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <div className="flex gap-2">
            <Button
              type="submit"
              disabled={state.status === "loading" && state.query === query.trim()}
            >
              Search policies
            </Button>
            {state.status === "loading" && (
              <Button type="button" variant="outline" onClick={cancel}>
                Cancel search
              </Button>
            )}
          </div>
        </div>
      </form>
      <div role="status" aria-live="polite" className="sr-only">
        {state.status === "loading"
          ? "Searching policy passages"
          : state.status === "cancelled"
            ? "Search cancelled"
            : ""}
      </div>
      {state.status === "initial" && (
        <EmptyState
          title="No search submitted"
          description="Search explicitly to retrieve passages from the available policy index."
        />
      )}
      {state.status === "cancelled" && (
        <EmptyState
          title="Search cancelled"
          description="No results were retained from the cancelled request. You can submit another search."
        />
      )}
      {state.status === "loading" && (
        <p className="text-sm text-muted-foreground">Searching for “{state.query}”…</p>
      )}
      {state.status === "error" && (
        <ErrorState title="Search unavailable" description={state.message} />
      )}
      {state.status === "success" && (
        <section aria-label="Policy search results" className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold">Results for “{state.query}”</h2>
            <p className="text-sm text-muted-foreground">
              Similarity is a normalized vector inner product. It is not confidence, eligibility, or
              a policy decision.
            </p>
          </div>
          {state.response.retrieval_status === "unavailable" ? (
            <ErrorState
              title="Retrieval unavailable"
              description="The configured provider or policy index could not complete this search. Check availability and retry explicitly."
            />
          ) : state.response.results.length ? (
            <PolicyEvidenceList
              results={state.response.results}
              documents={documents}
              onInspect={onInspect}
            />
          ) : (
            <EmptyState
              title="No relevant passages"
              description="The search completed, but no passages met the configured retrieval criteria."
            />
          )}
        </section>
      )}
    </div>
  );
}
