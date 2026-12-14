import { queryOptions } from "@tanstack/react-query";
import { ApiError, apiRequest } from "@/api/client";
import type {
  PaymentListApiV1ResourcesPaymentsGetData,
  PaymentListApiV1ResourcesPaymentsGetResponse,
  RefundListApiV1ResourcesRefundsGetData,
  RefundListApiV1ResourcesRefundsGetResponse,
} from "@/api/generated";
import { queryKeys } from "@/api/query-keys";
import type { FinancialKind } from "@/components/layout/navigation";

const paths = {
  payments: "/api/v1/resources/payments",
  refunds: "/api/v1/resources/refunds",
} satisfies {
  payments: PaymentListApiV1ResourcesPaymentsGetData["url"];
  refunds: RefundListApiV1ResourcesRefundsGetData["url"];
};

type FinancialLists = {
  payments: PaymentListApiV1ResourcesPaymentsGetResponse;
  refunds: RefundListApiV1ResourcesRefundsGetResponse;
};

export function financialListQuery<Kind extends FinancialKind>(sessionId: string, kind: Kind) {
  return queryOptions({
    queryKey: queryKeys.authenticated(sessionId, "financial-records", kind),
    queryFn: async ({ signal }) => {
      try {
        return await apiRequest<FinancialLists[Kind]>(paths[kind], { signal });
      } catch (error) {
        // Replace any previously authorized rows so a failed retry cannot show them again.
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          return null;
        }
        throw error;
      }
    },
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}
