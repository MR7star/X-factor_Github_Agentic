import type { ExecutionListItem } from "@/features/resolution/execution-api";

export const emptyHistoryFilters = { search: "", status: "", date: "", customer: "" };
export type HistoryFilters = typeof emptyHistoryFilters;

const explicitOffset = /T.*(?:Z|[+-]\d\d:\d\d)$/i;

export function recordedInstant(value: string | null): Date | null {
  if (!value || !explicitOffset.test(value)) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function matchesHistory(
  row: ExecutionListItem,
  filters: HistoryFilters,
  operator: boolean,
): boolean {
  const search = filters.search.trim().toLowerCase();
  const fields = [row.execution_id, row.status, row.status.replaceAll("_", " "), row.request];
  if (operator) fields.push(row.customer_id);
  const customer = operator ? filters.customer.trim().toLowerCase() : "";
  return (
    (!search || fields.some((value) => value.toLowerCase().includes(search))) &&
    (!customer || row.customer_id.toLowerCase().includes(customer)) &&
    (!filters.status || row.status === filters.status) &&
    (!filters.date || recordedInstant(row.created_at)?.toISOString().slice(0, 10) === filters.date)
  );
}

export function requestPreview(text: string): string {
  const limit = 160;
  const characters = Array.from(text.trim());
  if (characters.length <= limit) return characters.join("");
  return `${characters.slice(0, limit).join("").trimEnd()}…`;
}
