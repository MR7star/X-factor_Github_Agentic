import { Badge } from "@/components/ui/badge";
import { getStatusPresentation, type StatusKind } from "@/lib/statuses";

export function StatusBadge({ kind, status }: { kind: StatusKind; status: string }) {
  const presentation = getStatusPresentation(kind, status);
  const Icon = presentation.icon;
  return (
    <Badge variant={presentation.tone} title={presentation.description}>
      <Icon aria-hidden="true" className="size-3.5" />
      <span>{presentation.label}</span>
      <span className="sr-only">{presentation.description}</span>
    </Badge>
  );
}
