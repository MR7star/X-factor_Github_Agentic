import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { resourceDestination, resourcePaths } from "@/components/layout/navigation";
import { CopyButton } from "@/components/shared/copy-button";
import { IdentifierText } from "@/components/shared/identifier";
import { Button } from "@/components/ui/button";
import { formatExactMoney } from "@/lib/money";
import { AdminResource, RecordField, ResourceExplorer } from "./resource-explorer";
import { useResourceReference } from "./resource-location";
import { productsQuery } from "./resource-queries";

export default function ProductsPage() {
  return <AdminResource>{(id) => <Products key={id} sessionId={id} />}</AdminResource>;
}

function Products({ sessionId }: { sessionId: string }) {
  const query = useQuery(productsQuery(sessionId));
  const { reference, clearReference } = useResourceReference();
  const destination = resourceDestination("products");
  return (
    <ResourceExplorer
      title={destination.label}
      description={destination.description ?? ""}
      label="products"
      noun="Product record"
      query={query}
      rowId={(row) => row.id}
      rowName={(row) => row.name}
      searchFields={(row) => [row.name, row.sku, row.id]}
      filter={reference ? (row) => row.id === reference : undefined}
      controls={
        reference && (
          <Button variant="outline" onClick={clearReference}>
            Show all loaded products
          </Button>
        )
      }
      columns={[
        {
          label: "Product",
          render: (row) => <strong className="font-semibold">{row.name}</strong>,
        },
        { label: "SKU", render: (row) => row.sku },
        {
          label: "Unit price",
          align: "end",
          render: (row) => (
            <span className="tabular-nums">{formatExactMoney(row.unit_price_exact)}</span>
          ),
        },
      ]}
      inspect={(row) => (
        <>
          <RecordField label="Product ID">
            <IdentifierText value={row.id} label="product ID" />
            <div className="mt-2">
              <CopyButton label="product ID" sessionId={sessionId} value={row.id} />
            </div>
          </RecordField>
          <RecordField label="SKU">{row.sku}</RecordField>
          <RecordField label="Description">{row.description || "Unavailable"}</RecordField>
          <RecordField label="Unit price">{formatExactMoney(row.unit_price_exact)}</RecordField>
          <RecordField label="Catalog status">{row.is_active ? "Active" : "Inactive"}</RecordField>
          <RecordField label="Related inventory">
            <Button asChild variant="outline">
              <Link
                to={{
                  pathname: resourcePaths.inventory,
                  search: new URLSearchParams({ product: row.id }).toString(),
                }}
              >
                View product inventory
              </Link>
            </Button>
          </RecordField>
        </>
      )}
    />
  );
}
