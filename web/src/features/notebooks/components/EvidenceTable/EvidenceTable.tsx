import { useMemo } from "react";
import { Table } from "@/src/components/design-system/table/Table";

export function EvidenceTable({
  columns,
  rows,
}: {
  columns: string[];
  rows: { id: string; cells: (string | number)[] }[];
}) {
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
    <div className="ph-no-capture bg-background min-w-0 overflow-hidden rounded-lg border">
      <Table
        tableName="Notebook evidence"
        columns={tableColumns}
        data={{ status: "success", data: rows }}
        noResultsMessage="No observations found."
        topBorder={false}
      />
    </div>
  );
}
