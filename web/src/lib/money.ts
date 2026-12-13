/** Display the canonical currency-neutral decimal string without losing digits. */
export function formatExactMoney(value: string | null | undefined): string {
  if (value == null) return "Unavailable";
  if (!/^(0|[1-9][0-9]*)\.[0-9]{2}$/.test(value)) {
    throw new Error("Expected a canonical nonnegative amount with two decimal places.");
  }
  return value;
}
