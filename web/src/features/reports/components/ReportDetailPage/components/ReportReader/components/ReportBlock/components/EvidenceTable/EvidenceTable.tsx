import { useMemo, useState } from "react";
import { type OrderByState } from "@langfuse/shared";
import { Table } from "@/src/components/design-system/table/Table";
import { computeEvidenceTableColumnSizes } from "./fns/computeEvidenceTableColumnSizes";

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

function createEvidenceColumn(
  label: string,
  index: number,
  sizing: { size: number; minSize: number },
) {
  return {
    id: `column-${index}`,
    header: label,
    size: sizing.size,
    minSize: sizing.minSize,
    cellClassName: "whitespace-normal align-top",
    accessorFn: (row: TableData["rows"][number]) => row.cells[index],
    cell: (context: { row: { original: TableData["rows"][number] } }) => {
      const value = context.row.original.cells[index];
      return (
        <span className="block min-w-0 leading-normal wrap-break-word">
          {value}
        </span>
      );
    },
    enableResizing: true,
    enableSorting: true,
  };
}

function EvidenceTableContent({ columns, rows }: TableData) {
  const [orderBy, setOrderBy] = useState<OrderByState>(null);
  const tableColumns = useMemo(() => {
    const sizes = computeEvidenceTableColumnSizes(columns, rows);
    return columns.map((label, index) =>
      createEvidenceColumn(label, index, sizes[index]!),
    );
  }, [columns, rows]);
  const sortedRows = useMemo(() => {
    if (!orderBy) return rows;
    const index = tableColumns.findIndex(({ id }) => id === orderBy.column);
    if (index === -1) return rows;

    const collator = new Intl.Collator(undefined, { numeric: true });
    const direction = orderBy.order === "ASC" ? 1 : -1;
    return [...rows].sort((left, right) => {
      const a = left.cells[index] ?? "";
      const b = right.cells[index] ?? "";
      if (typeof a === "number" && typeof b === "number") {
        return direction * (a - b);
      }
      if (typeof a === "number") return -direction;
      if (typeof b === "number") return direction;
      return direction * collator.compare(a, b);
    });
  }, [orderBy, rows, tableColumns]);
  return (
    <div className="ph-no-capture bg-background min-w-0 overflow-hidden">
      <Table
        tableName="Report evidence"
        columns={tableColumns}
        data={{ status: "success", data: sortedRows }}
        orderBy={orderBy}
        setOrderBy={setOrderBy}
        noResultsMessage="No observations found."
        topBorder={false}
      />
    </div>
  );
}
