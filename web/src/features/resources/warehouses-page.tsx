import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { resourceDestination, resourcePaths } from "@/components/layout/navigation";
import { CopyButton } from "@/components/shared/copy-button";
import { IdentifierText } from "@/components/shared/identifier";
import { Button } from "@/components/ui/button";
import { AdminResource, RecordField, ResourceExplorer } from "./resource-explorer";
import { useResourceReference } from "./resource-location";
import { warehousesQuery } from "./resource-queries";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });

export default function WarehousesPage() {
  return <AdminResource>{(id) => <Warehouses key={id} sessionId={id} />}</AdminResource>;
}

function Warehouses({ sessionId }: { sessionId: string }) {
  const query = useQuery(warehousesQuery(sessionId));
  const { reference, clearReference } = useResourceReference();
  const destination = resourceDestination("warehouses");
  return (
    <ResourceExplorer
      title={destination.label}
      description={destination.description ?? ""}
      label="warehouses"
      noun="Warehouse record"
      query={query}
      rowId={(row) => row.id}
      rowName={(row) => row.name}
      searchFields={(row) => [row.name, row.location, row.id]}
      filter={reference ? (row) => row.id === reference : undefined}
      controls={
        reference && (
          <Button variant="outline" onClick={clearReference}>
            Show all loaded warehouses
          </Button>
        )
      }
      columns={[
        {
          label: "Warehouse",
          render: (row) => <strong className="font-semibold">{row.name}</strong>,
        },
        { label: "Location", render: (row) => row.location },
        {
          label: "Created (UTC)",
          render: (row) => (
            <time dateTime={row.createdAt}>{dateFormat.format(new Date(row.createdAt))}</time>
          ),
        },
      ]}
      inspect={(row) => (
        <>
          <RecordField label="Warehouse ID">
            <IdentifierText value={row.id} label="warehouse ID" />
            <div className="mt-2">
              <CopyButton label="warehouse ID" sessionId={sessionId} value={row.id} />
            </div>
          </RecordField>
          <RecordField label="Location">{row.location}</RecordField>
          <RecordField label="Created (UTC)">
            <time dateTime={row.createdAt}>{dateFormat.format(new Date(row.createdAt))}</time>
          </RecordField>
          <RecordField label="Related inventory">
            <Button asChild variant="outline">
              <Link
                to={{
                  pathname: resourcePaths.inventory,
                  search: new URLSearchParams({ warehouse: row.id }).toString(),
                }}
              >
                View warehouse inventory
              </Link>
            </Button>
          </RecordField>
        </>
      )}
    />
  );
}
