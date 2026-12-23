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
            className="min-w-0 rounded-lg border border-border bg-card p-4 shadow-card"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="mt-1 wrap-anywhere text-base font-semibold">{item.title}</h3>
                <p className="mt-1 wrap-anywhere text-sm text-muted-foreground">
                  {item.policy_identifier} · Version {item.version} · {item.section_title}
                </p>
              </div>
            </div>
            <p className="mt-4 whitespace-pre-wrap wrap-anywhere border-l-2 border-primary/60 pl-4 text-sm leading-6">
              {item.excerpt}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
              <details className="min-w-0 flex-1">
                <summary className="cursor-pointer font-medium">Source details</summary>
                <p className="mt-2 wrap-anywhere">
                  Section {item.section_identifier} · Chunk {item.chunk_identifier}
                </p>
                <p
                  className="mt-1 tabular-nums"
                  title="Normalized vector inner product, not a probability or policy decision"
                >
                  Similarity {item.score.toFixed(4)}
                </p>
              </details>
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
