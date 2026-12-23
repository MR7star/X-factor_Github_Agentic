import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import type { ResourcePayment } from "@/api/generated";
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
import { paymentStatuses } from "./financial-statuses";

const columns: RecordColumn<ResourcePayment>[] = [
  {
    label: "Payment reference",
    render: (row) => <strong className="font-semibold">{row.payment_reference}</strong>,
  },
  { label: "Order", render: (row) => row.order_number },
  {
    label: "Payment amount",
    align: "end",
    render: (row) => <ExactAmount value={row.amount_exact} />,
  },
  {
    label: "Payment status",
    render: (row) => <FinancialBadge status={row.status} statuses={paymentStatuses} />,
  },
  { label: "Created (UTC)", render: (row) => <FinancialTime value={row.created_at} /> },
];

export default function PaymentsPage() {
  return (
    <FinancialRoute kind="payments">
      {(id, destination) => <Payments key={id} sessionId={id} destination={destination} />}
    </FinancialRoute>
  );
}

function Payments({ sessionId, destination }: { sessionId: string; destination: NavigationEntry }) {
  const query = useQuery(financialListQuery(sessionId, "payments"));
  return (
    <FinancialExplorer
      kind="payments"
      destination={destination}
      query={query}
      statuses={paymentStatuses}
      reference={(row) => row.payment_reference}
      searchFields={(row) => [row.order_number]}
      paymentId={(row) => row.id}
      columns={columns}
      inspect={(row) => (
        <>
          <RecordField label="Payment ID">
            <IdentifierText value={row.id} label="payment ID" />
            <div className="mt-2">
              <CopyButton label="payment ID" value={row.id} sessionId={sessionId} />
            </div>
          </RecordField>
          <RecordField label="Payment amount">
            <ExactAmount value={row.amount_exact} />
          </RecordField>
          <RecordField label="Payment status">
            <FinancialBadge status={row.status} statuses={paymentStatuses} />
          </RecordField>
          <RecordField label="Created (UTC)">
            <FinancialTime value={row.created_at} />
          </RecordField>
          <RelatedOrder id={row.order_id} label={row.order_number} />
          <RecordField label="Related refunds">
            <Button asChild variant="outline" size="sm">
              <Link to={financialListLocation("refunds", { payment: row.id })}>
                View related refunds
              </Link>
            </Button>
          </RecordField>
        </>
      )}
    />
  );
}
