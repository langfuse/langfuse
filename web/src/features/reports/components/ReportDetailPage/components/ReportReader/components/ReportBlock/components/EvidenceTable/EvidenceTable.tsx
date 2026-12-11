import { useMemo } from "react";
import { Table } from "@/src/components/design-system/table/Table";

type TableData = {
  columns: string[];
  rows: { id: string; cells: (string | number)[] }[];
};

type TableState =
  | { type: "loading" }
  | { type: "unavailable" }
  | ({ type: "ready" } & TableData);

export function EvidenceTable({ state }: { state: TableState }) {
  switch (state.type) {
    case "loading":
      return <p>Loading observations…</p>;
    case "unavailable":
      return <p>Observations unavailable.</p>;
    case "ready":
      return <EvidenceTableContent columns={state.columns} rows={state.rows} />;
  }
}

function EvidenceTableContent({ columns, rows }: TableData) {
  const tableColumns = useMemo(
    () =>
      columns.map((label, index) => ({
        id: `column-${index}`,
        header: label,
        accessorFn: (row: (typeof rows)[number]) => row.cells[index],
        enableResizing: false,
      })),
    [columns],
  );
  return (
    <div className="ph-no-capture bg-background min-w-0 overflow-hidden">
      <Table
        tableName="Report evidence"
        columns={tableColumns}
        data={{ status: "success", data: rows }}
        noResultsMessage="No observations found."
        topBorder={false}
      />
    </div>
  );
}
