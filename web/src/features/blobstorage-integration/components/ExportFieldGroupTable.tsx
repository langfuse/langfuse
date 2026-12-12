import { createContext, use } from "react";
import { type CellContext, type ColumnDef } from "@tanstack/react-table";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { Table } from "@/src/components/design-system/table/Table";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";

export type ExportFieldGroupRow = {
  key: string;
  label: string;
  columns: string;
  required: boolean;
  value: string | null;
};

type ExportFieldGroupTableContextValue = {
  selected: readonly string[];
  onToggle: (value: string, checked: boolean) => void;
};

const ExportFieldGroupTableContext =
  createContext<ExportFieldGroupTableContextValue>({
    selected: [],
    onToggle: () => undefined,
  });

function IncludeCell({ row }: CellContext<ExportFieldGroupRow, unknown>) {
  const table = use(ExportFieldGroupTableContext);
  const { required, value, label } = row.original;
  const checked =
    required || (value !== null && table.selected.includes(value));
  return (
    <div className="flex items-center">
      <Checkbox
        aria-label={required ? `${label} (required)` : label}
        checked={checked}
        disabled={required}
        onCheckedChange={
          required || value === null
            ? undefined
            : (next) => table.onToggle(value, next === true)
        }
      />
    </div>
  );
}

const columns: ColumnDef<ExportFieldGroupRow>[] = [
  {
    id: "select",
    header: "",
    size: 40,
    minSize: 40,
    maxSize: 40,
    enableResizing: false,
    headerClassName: "pl-4",
    cellClassName: "pl-4",
    cell: IncludeCell,
  },
  createTextTableColumn<ExportFieldGroupRow>({
    accessorKey: "label",
    header: "Group",
    size: 160,
    minSize: 120,
    maxSize: 200,
    enableResizing: false,
  }),
  createTextTableColumn<ExportFieldGroupRow>({
    accessorKey: "columns",
    header: "Columns",
    size: 480,
    minSize: 240,
    enableResizing: false,
  }),
];

export function ExportFieldGroupTable({
  rows,
  selected,
  onToggle,
}: {
  rows: ExportFieldGroupRow[];
  selected: readonly string[];
  onToggle: (value: string, checked: boolean) => void;
}) {
  return (
    <ExportFieldGroupTableContext value={{ selected, onToggle }}>
      <Table
        tableName="export field groups"
        columns={columns}
        data={{ status: "success", data: rows }}
        enableColumnResizing={false}
        topBorder={false}
        headerTone="muted"
      />
    </ExportFieldGroupTableContext>
  );
}
