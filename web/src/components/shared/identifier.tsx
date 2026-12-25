import { CopyButton } from "./copy-button";
import { shortenIdentifier } from "./identifier-format";

export function IdentifierText({
  value,
  label,
  className = "",
}: {
  value: string;
  label: string;
  className?: string;
}) {
  return (
    <span
      className={`inline-block max-w-full min-w-0 truncate align-bottom font-mono text-xs tracking-[-0.015em] tabular-nums ${className}`}
      title={value}
      aria-label={`${label}: ${value}`}
    >
      <span aria-hidden="true">{shortenIdentifier(value)}</span>
      <span className="sr-only">{value}</span>
    </span>
  );
}

export function IdentifierWithCopy({
  value,
  label,
  sessionId,
}: {
  value: string;
  label: string;
  sessionId: string;
}) {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1">
      <IdentifierText value={value} label={label} />
      <CopyButton compact value={value} label={label} sessionId={sessionId} />
    </span>
  );
}
