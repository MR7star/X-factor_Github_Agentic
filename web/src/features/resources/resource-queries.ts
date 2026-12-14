import { queryOptions } from "@tanstack/react-query";
import { ApiError, apiRequest } from "@/api/client";
import type {
  InventoryListApiV1ResourcesInventoryGetData,
  InventoryListApiV1ResourcesInventoryGetResponse,
  ProductListApiV1ResourcesProductsGetData,
  ProductListApiV1ResourcesProductsGetResponse,
  WarehouseListApiV1ResourcesWarehousesGetData,
  WarehouseListApiV1ResourcesWarehousesGetResponse,
} from "@/api/generated";
import { queryKeys } from "@/api/query-keys";

export type InventoryRow = {
  productId: string;
  sku: string;
  productName: string;
  warehouseId: string;
  warehouse: string;
  available: number | null;
  reserved: number | null;
};
export type WarehouseRow = { id: string; name: string; location: string; createdAt: string };

const productsPath: ProductListApiV1ResourcesProductsGetData["url"] = "/api/v1/resources/products";
const inventoryPath: InventoryListApiV1ResourcesInventoryGetData["url"] =
  "/api/v1/resources/inventory";
const warehousesPath: WarehouseListApiV1ResourcesWarehousesGetData["url"] =
  "/api/v1/resources/warehouses";
const options = { staleTime: 30_000, retry: false, refetchOnWindowFocus: false } as const;

function invalidResponse(): never {
  throw new ApiError("invalid_response", "The resource list returned unexpected data.");
}

export function readInventory(
  rows: InventoryListApiV1ResourcesInventoryGetResponse,
): InventoryRow[] {
  if (!Array.isArray(rows)) return invalidResponse();
  return rows.map((row) => {
    if (
      !row ||
      typeof row.product_id !== "string" ||
      typeof row.warehouse_id !== "string" ||
      typeof row.product_name !== "string" ||
      typeof row.sku !== "string" ||
      typeof row.warehouse !== "string"
    ) {
      return invalidResponse();
    }
    return {
      productId: row.product_id,
      sku: row.sku,
      productName: row.product_name,
      warehouseId: row.warehouse_id,
      warehouse: row.warehouse,
      available: readQuantity(row.available),
      reserved: readQuantity(row.reserved),
    };
  });
}

function readQuantity(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function readWarehouses(rows: WarehouseListApiV1ResourcesWarehousesGetResponse): WarehouseRow[] {
  if (!Array.isArray(rows)) return invalidResponse();
  return rows.map((row) => {
    if (
      !row ||
      typeof row.id !== "string" ||
      typeof row.name !== "string" ||
      typeof row.location !== "string" ||
      typeof row.created_at !== "string" ||
      !Number.isFinite(Date.parse(row.created_at))
    )
      return invalidResponse();
    return { id: row.id, name: row.name, location: row.location, createdAt: row.created_at };
  });
}

export function productsQuery(sessionId: string) {
  return queryOptions({
    ...options,
    queryKey: queryKeys.authenticated(sessionId, "resources", "products"),
    queryFn: ({ signal }) =>
      apiRequest<ProductListApiV1ResourcesProductsGetResponse>(productsPath, { signal }),
  });
}

export function inventoryQuery(sessionId: string) {
  return queryOptions({
    ...options,
    queryKey: queryKeys.authenticated(sessionId, "resources", "inventory"),
    queryFn: async ({ signal }) =>
      readInventory(
        await apiRequest<InventoryListApiV1ResourcesInventoryGetResponse>(inventoryPath, {
          signal,
        }),
      ),
  });
}

export function warehousesQuery(sessionId: string) {
  return queryOptions({
    ...options,
    queryKey: queryKeys.authenticated(sessionId, "resources", "warehouses"),
    queryFn: async ({ signal }) =>
      readWarehouses(
        await apiRequest<WarehouseListApiV1ResourcesWarehousesGetResponse>(warehousesPath, {
          signal,
        }),
      ),
  });
}
