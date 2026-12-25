import type { ReactNode } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export type RecordColumn<Row> = {
  label: string;
  render: (row: Row) => ReactNode;
  align?: "end";
};

export function RecordTable<Row>({
  caption,
  rows,
  columns,
  rowId,
}: {
  caption: string;
  rows: readonly Row[];
  columns: readonly RecordColumn<Row>[];
  rowId: (row: Row) => string;
}) {
  return (
    <>
      <div className="hidden min-w-0 lg:block">
        <Table className="table-fixed">
          <caption className="sr-only">{caption}</caption>
          <TableHeader>
            <TableRow>
              {columns.map((column) => (
                <TableHead
                  key={column.label}
                  scope="col"
                  className={column.align === "end" ? "text-right" : undefined}
                >
                  {column.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={rowId(row)}>
                {columns.map((column) => (
                  <TableCell
                    key={column.label}
                    className={
                      column.align === "end"
                        ? "text-right tabular-nums wrap-anywhere"
                        : "wrap-anywhere"
                    }
                  >
                    {column.render(row)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ul aria-label={caption} className="grid min-w-0 gap-4 sm:grid-cols-2 lg:hidden">
        {rows.map((row) => (
          <li key={rowId(row)} className="min-w-0 rounded-lg border border-border bg-card p-4">
            <dl className="grid gap-2.5 text-sm">
              {columns.map((column) => (
                <div
                  key={column.label}
                  className="flex min-w-0 items-start justify-between gap-3 border-b border-border pb-2 last:border-0 last:pb-0"
                >
                  <dt className="max-w-[42%] shrink-0 text-xs leading-5 text-muted-foreground">
                    {column.label}
                  </dt>
                  <dd className="min-w-0 text-right wrap-anywhere">{column.render(row)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}
