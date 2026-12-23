export function shortenIdentifier(value: string): string {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    return `${value.slice(0, 8)}…${value.slice(-6)}`;
  }
  if (/^[0-9a-f]{32,}$/i.test(value)) return `${value.slice(0, 10)}…${value.slice(-6)}`;
  return value;
}
