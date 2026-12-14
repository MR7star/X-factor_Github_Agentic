import { queryOptions } from "@tanstack/react-query";
import { apiRequest } from "@/api/client";
import type {
  OrderDetailApiV1ResourcesOrdersOrderIdGetData,
  OrderDetailApiV1ResourcesOrdersOrderIdGetResponse,
  OrderListApiV1ResourcesOrdersGetData,
  OrderListApiV1ResourcesOrdersGetResponse,
} from "@/api/generated";
import { queryKeys } from "@/api/query-keys";

const listPath: OrderListApiV1ResourcesOrdersGetData["url"] = "/api/v1/resources/orders";
const detailPath: OrderDetailApiV1ResourcesOrdersOrderIdGetData["url"] =
  "/api/v1/resources/orders/{order_id}";
const freshness = { staleTime: 30_000, retry: false, refetchOnWindowFocus: false } as const;

export function orderListQuery(sessionId: string, limit: number) {
  return queryOptions({
    ...freshness,
    queryKey: queryKeys.authenticated(sessionId, "orders", "list", limit),
    queryFn: ({ signal }) =>
      apiRequest<OrderListApiV1ResourcesOrdersGetResponse>(listPath, { query: { limit }, signal }),
  });
}

export function orderDetailQuery(sessionId: string, id: string) {
  return queryOptions({
    ...freshness,
    enabled: isOrderId(id),
    queryKey: queryKeys.authenticated(sessionId, "orders", "detail", id),
    queryFn: ({ signal }) =>
      apiRequest<OrderDetailApiV1ResourcesOrdersOrderIdGetResponse>(
        detailPath.replace("{order_id}", encodeURIComponent(id)),
        { signal },
      ),
  });
}

export function isOrderId(id: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}
