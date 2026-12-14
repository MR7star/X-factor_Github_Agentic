import { financialPaths, type FinancialKind } from "@/components/layout/navigation";

export function financialListLocation(
  kind: FinancialKind,
  filter: { order: string } | { payment: string },
) {
  return { pathname: financialPaths[kind], search: new URLSearchParams(filter).toString() };
}
