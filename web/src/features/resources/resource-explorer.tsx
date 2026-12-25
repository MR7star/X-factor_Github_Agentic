import { useRef, useState, type ReactNode } from "react";
import { type UseQueryResult } from "@tanstack/react-query";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { ApiError } from "@/api/client";
import { PageContainer, PageHeader } from "@/components/layout/page-layout";
import { RecordTable, type RecordColumn } from "@/components/shared/record-table";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useAuth } from "@/features/auth/auth-context";

export function AdminResource({ children }: { children: (sessionId: string) => ReactNode }) {
  const { state } = useAuth();
  return state.status === "authenticated" && state.account.role === "ADMIN"
    ? children(state.sessionId)
    : null;
}

export function ResourceExplorer<Row>({
  title,
  description,
  label,
  recordLabel = label,
  noun,
  query,
  rowId,
  rowName,
  columns,
  searchFields,
  filter,
  controls,
  notes,
  inspect,
}: {
  title: string;
  description: string;
  label: string;
  recordLabel?: string;
  noun: string;
  query: UseQueryResult<Row[] | null>;
  rowId: (row: Row) => string;
  rowName: (row: Row) => string;
  columns: RecordColumn<Row>[];
  searchFields: (row: Row) => string[];
  filter?: (row: Row) => boolean;
  controls?: ReactNode;
  notes?: ReactNode;
  inspect: (row: Row) => ReactNode;
}) {
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const denied =
    query.data === null ||
    (query.error instanceof ApiError && [401, 403].includes(query.error.status ?? 0));
  const rows = denied ? undefined : query.data;
  const selected = rows?.find((row) => rowId(row) === selectedId);
  const needle = search.trim().toLocaleLowerCase();
  const matches = rows?.filter(
    (row) =>
      (!filter || filter(row)) &&
      searchFields(row).some((field) => field.toLocaleLowerCase().includes(needle)),
  );
  const displayColumns: RecordColumn<Row>[] = [
    ...columns,
    {
      label: "Inspect",
      align: "end",
      render: (row) => (
        <Button
          variant="outline"
          size="sm"
          aria-label={"Inspect " + rowName(row)}
          onClick={(event) => {
            trigger.current = event.currentTarget;
            setSelectedId(rowId(row));
          }}
        >
          Inspect <ArrowUpRight aria-hidden="true" />
        </Button>
      ),
    },
  ];

  return (
    <PageContainer>
      <PageHeader
        section="Enterprise"
        title={title}
        description={description}
        actions={
          <Button
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw aria-hidden="true" /> Refresh {label}
          </Button>
        }
      />
      <div className="mb-5 flex min-w-0 flex-wrap items-end gap-4 rounded-lg border border-border bg-card p-4">
        <label className="grid min-w-0 flex-[2_1_16rem] gap-1.5 text-sm font-medium">
          Search loaded {label}
          <Input
            ref={searchInput}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        {!denied && controls}
      </div>
      {notes}
      {query.isPending && <LoadingState label={"Loading " + label} />}
      {(query.isError || denied) && (
        <div className="mb-4 space-y-3">
          <ErrorState
            title={title + " unavailable"}
            description={
              denied
                ? "Your current access could not be verified. Records are hidden."
                : rows
                  ? "Refresh failed. The last loaded records are shown."
                  : "We could not load these records."
            }
          />
          <Button
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            Retry {label}
          </Button>
        </div>
      )}
      {rows && matches && (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <p role="status">
              Showing {matches.length} of {rows.length} loaded {recordLabel}
              {query.isFetching ? ". Refreshing…" : "."}
            </p>
            {search && (
              <Button variant="ghost" size="sm" onClick={() => setSearch("")}>
                Clear search
              </Button>
            )}
          </div>
          {matches.length ? (
            <RecordTable caption={title} rows={matches} columns={displayColumns} rowId={rowId} />
          ) : (
            <EmptyState
              title={rows.length ? "No matching records" : "No records to display"}
              description={
                rows.length
                  ? "Change the search or filters to see more loaded records."
                  : "The service returned an empty list."
              }
            />
          )}
        </>
      )}
      <Sheet
        open={selectedId !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
      >
        <SheetContent
          className="w-[min(26rem,94vw)] pt-10"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target = trigger.current;
            if (target?.isConnected && target.getClientRects().length) target.focus();
            else searchInput.current?.focus();
          }}
        >
          <SheetHeader>
            <SheetTitle className="wrap-anywhere">
              {selected ? rowName(selected) : noun + " unavailable"}
            </SheetTitle>
            <SheetDescription>
              {selected
                ? noun + " from the loaded list."
                : "This record is no longer in the loaded list."}
            </SheetDescription>
          </SheetHeader>
          {selected && (
            <dl className="mt-5 divide-y divide-border border-t border-border text-sm">
              {inspect(selected)}
            </dl>
          )}
        </SheetContent>
      </Sheet>
    </PageContainer>
  );
}

export function RecordField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1.5 py-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}
