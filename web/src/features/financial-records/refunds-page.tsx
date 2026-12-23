import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import type { ResourceRefund } from "@/api/generated";
import type { NavigationEntry } from "@/components/layout/navigation";
import { CopyButton } from "@/components/shared/copy-button";
import { IdentifierText } from "@/components/shared/identifier";
import type { RecordColumn } from "@/components/shared/record-table";
import { Button } from "@/components/ui/button";
import { RecordField } from "@/features/resources/resource-explorer";
import {
  ExactAmount,
  FinancialBadge,
  FinancialExplorer,
  FinancialRoute,
  FinancialTime,
  RelatedOrder,
} from "./financial-explorer";
import { financialListLocation } from "./financial-location";
import { financialListQuery } from "./financial-queries";
import { refundStatuses } from "./financial-statuses";

const columns: RecordColumn<ResourceRefund>[] = [
  {
    label: "Refund reference",
    render: (row) => <strong className="font-semibold">{row.refund_reference}</strong>,
  },
  {
    label: "Refund amount",
    align: "end",
    render: (row) => <ExactAmount value={row.amount_exact} />,
  },
  {
    label: "Refund status",
    render: (row) => <FinancialBadge status={row.status} statuses={refundStatuses} />,
  },
  { label: "Created (UTC)", render: (row) => <FinancialTime value={row.created_at} /> },
];

export default function RefundsPage() {
  return (
    <FinancialRoute kind="refunds">
      {(id, destination) => <Refunds key={id} sessionId={id} destination={destination} />}
    </FinancialRoute>
  );
}

function Refunds({ sessionId, destination }: { sessionId: string; destination: NavigationEntry }) {
  const query = useQuery(financialListQuery(sessionId, "refunds"));
  return (
    <FinancialExplorer
      kind="refunds"
      destination={destination}
      query={query}
      statuses={refundStatuses}
      reference={(row) => row.refund_reference}
      searchFields={(row) => [row.payment_id]}
      paymentId={(row) => row.payment_id}
      columns={columns}
      inspect={(row) => (
        <>
          <RecordField label="Refund ID">
            <IdentifierText value={row.id} label="refund ID" />
            <div className="mt-2">
              <CopyButton label="refund ID" value={row.id} sessionId={sessionId} />
            </div>
          </RecordField>
          <RecordField label="Refund amount">
            <ExactAmount value={row.amount_exact} />
          </RecordField>
          <RecordField label="Refund status">
            <FinancialBadge status={row.status} statuses={refundStatuses} />
          </RecordField>
          <RecordField label="Recorded reason">{row.reason || "Unavailable"}</RecordField>
          <RecordField label="Created (UTC)">
            <FinancialTime value={row.created_at} />
          </RecordField>
          <RelatedOrder id={row.order_id} />
          <RecordField label="Related payment">
            <IdentifierText value={row.payment_id} label="payment ID" />
            <div className="mt-2">
              <Button asChild variant="outline" size="sm">
                <Link to={financialListLocation("payments", { payment: row.payment_id })}>
                  Find related payment
                </Link>
              </Button>
            </div>
          </RecordField>
        </>
      )}
    />
  );
}
