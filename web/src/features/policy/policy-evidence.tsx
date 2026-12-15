import type { PolicyDocumentSummary, PolicyEvidence } from "./policy-api";
import { Button } from "@/components/ui/button";

export function PolicyEvidenceList({
  results,
  documents,
  onInspect,
}: {
  results: PolicyEvidence[];
  documents: PolicyDocumentSummary[];
  onInspect: (id: string) => void;
}) {
  return (
    <ol className="space-y-4" aria-label="Retrieved policy passages">
      {results.map((item) => {
        const document = documents.find(
          (row) => row.policy_identifier === item.policy_identifier && row.version === item.version,
        );
        return (
          <li
            key={item.chunk_identifier}
            className="min-w-0 rounded-xl border border-border bg-card p-5 shadow-sm"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Retrieved passage
                </p>
                <h3 className="mt-1 wrap-anywhere text-base font-semibold">{item.title}</h3>
                <p className="mt-1 wrap-anywhere text-sm text-muted-foreground">
                  {item.policy_identifier} · Version {item.version} · {item.section_title}
                </p>
              </div>
              <span
                className="rounded-md border border-border px-2 py-1 text-xs tabular-nums"
                title="Normalized vector inner product, not a probability or policy decision"
              >
                Similarity {item.score.toFixed(4)}
              </span>
            </div>
            <p className="mt-4 whitespace-pre-wrap wrap-anywhere border-l-2 border-primary/60 pl-4 text-sm leading-7">
              {item.excerpt}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
              <span className="wrap-anywhere">
                Section {item.section_identifier} · Chunk {item.chunk_identifier}
              </span>
              {document && (
                <Button size="sm" variant="outline" onClick={() => onInspect(document.id)}>
                  Inspect document
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
