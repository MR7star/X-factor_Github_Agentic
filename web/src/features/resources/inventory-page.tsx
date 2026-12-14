import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { resourceDestination, resourcePaths } from "@/components/layout/navigation";
import { CopyButton } from "@/components/shared/copy-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AdminResource, RecordField, ResourceExplorer } from "./resource-explorer";
import { inventoryQuery, type InventoryRow } from "./resource-queries";

const quality = {
  available: { label: "Available", tone: "success" },
  reserved: { label: "Fully reserved", tone: "warning" },
  empty: { label: "Out of stock", tone: "neutral" },
  unknown: { label: "Stock status unavailable", tone: "neutral" },
} as const;

function availability({ available, reserved }: InventoryRow) {
  if (available === null) return "unknown";
  if (available > 0) return "available";
  if (reserved === null) return "unknown";
  return reserved > 0 ? "reserved" : "empty";
}

function indicator(row: InventoryRow) {
  const { label, tone } = quality[availability(row)];
  return (
    <Badge variant={tone} className="whitespace-normal">
      {label}
    </Badge>
  );
}

function quantity(value: number | null) {
  return (
    <span className="tabular-nums">{value === null ? "Unavailable" : value.toLocaleString()}</span>
  );
}

function InventoryFilter({
  label,
  value,
  choices,
  onChange,
}: {
  label: string;
  value: string;
  choices: Map<string, string>;
  onChange: (value: string) => void;
}) {
  return (
    <label className="grid min-w-0 flex-[1_1_10rem] gap-1.5 text-sm font-medium">
      {label}
      <select
        className="h-10 min-w-0 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-2 focus-visible:outline-ring"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">All</option>
        {value && !choices.has(value) && <option value={value}>{value}</option>}
        {[...choices].map(([id, caption]) => (
          <option key={id} value={id}>
            {caption}
          </option>
        ))}
      </select>
    </label>
  );
}

export default function InventoryPage() {
  return <AdminResource>{(id) => <Inventory key={id} sessionId={id} />}</AdminResource>;
}

function Inventory({ sessionId }: { sessionId: string }) {
  const query = useQuery(inventoryQuery(sessionId));
  const [params, setParams] = useSearchParams();
  const product = params.get("product") ?? "";
  const warehouse = params.get("warehouse") ?? "";
  const stock = params.get("stock") ?? "";
  const products = new Map<string, string>();
  const warehouses = new Map<string, string>();
  for (const row of query.data ?? []) {
    products.set(row.productId, (row.productName || row.productId) + " · " + row.sku);
    warehouses.set(row.warehouseId, row.warehouse || row.warehouseId);
  }
  function changeFilter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }

  const destination = resourceDestination("inventory");
  return (
    <ResourceExplorer
      title={destination.label}
      description={destination.description ?? ""}
      label="inventory"
      recordLabel="inventory records"
      noun="Product and warehouse stock record"
      query={query}
      rowId={(row) => row.productId + ":" + row.warehouseId}
      rowName={(row) =>
        (row.productName || row.productId) + " at " + (row.warehouse || row.warehouseId)
      }
      searchFields={(row) => [
        row.productName,
        row.sku,
        row.productId,
        row.warehouse,
        row.warehouseId,
      ]}
      filter={(row) =>
        (!product || row.productId === product) &&
        (!warehouse || row.warehouseId === warehouse) &&
        (!stock || availability(row) === stock)
      }
      controls={
        <>
          <InventoryFilter
            label="Product"
            value={product}
            choices={products}
            onChange={(value) => changeFilter("product", value)}
          />
          <InventoryFilter
            label="Warehouse"
            value={warehouse}
            choices={warehouses}
            onChange={(value) => changeFilter("warehouse", value)}
          />
          <InventoryFilter
            label="Stock status"
            value={stock}
            choices={new Map(Object.entries(quality).map(([key, value]) => [key, value.label]))}
            onChange={(value) => changeFilter("stock", value)}
          />
          {(product || warehouse || stock) && (
            <Button variant="outline" onClick={() => setParams({}, { replace: true })}>
              Reset stock filters
            </Button>
          )}
        </>
      }
      columns={[
        {
          label: "Product",
          render: (row) => (
            <>
              <strong className="block font-semibold">{row.productName || row.productId}</strong>
              <span className="text-xs text-muted-foreground">{row.sku}</span>
            </>
          ),
        },
        { label: "Warehouse", render: (row) => row.warehouse || row.warehouseId },
        { label: "Available", align: "end", render: (row) => quantity(row.available) },
        { label: "Reserved", align: "end", render: (row) => quantity(row.reserved) },
        { label: "Stock status", render: indicator },
      ]}
      inspect={(row) => (
        <>
          <RecordField label="Available quantity">{quantity(row.available)}</RecordField>
          <RecordField label="Reserved quantity">{quantity(row.reserved)}</RecordField>
          <RecordField label="Stock status">{indicator(row)}</RecordField>
          <RecordField label="Product ID">
            <span className="font-mono">{row.productId}</span>
            <div className="mt-2 flex flex-wrap gap-2">
              <CopyButton label="product ID" sessionId={sessionId} value={row.productId} />
              <Button asChild size="sm" variant="outline">
                <Link
                  to={{
                    pathname: resourcePaths.products,
                    search: new URLSearchParams({ id: row.productId }).toString(),
                  }}
                >
                  Find in active products
                </Link>
              </Button>
            </div>
          </RecordField>
          <RecordField label="Warehouse ID">
            <span className="font-mono">{row.warehouseId}</span>
            <div className="mt-2 flex flex-wrap gap-2">
              <CopyButton label="warehouse ID" sessionId={sessionId} value={row.warehouseId} />
              <Button asChild size="sm" variant="outline">
                <Link
                  to={{
                    pathname: resourcePaths.warehouses,
                    search: new URLSearchParams({ id: row.warehouseId }).toString(),
                  }}
                >
                  Find warehouse
                </Link>
              </Button>
            </div>
          </RecordField>
        </>
      )}
    />
  );
}
