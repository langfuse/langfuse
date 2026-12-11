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

function fieldCount(columns: string): string {
  const fields = columns
    .split(", ")
    .map((field) => field.trim())
    .filter((field) => field.length > 0 && !field.includes(" "));
  if (fields.length === 0) return "—";
  return String(fields.length);
}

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

function FieldCountCell({ row }: CellContext<ExportFieldGroupRow, unknown>) {
  return (
    <span className="tabular-nums">{fieldCount(row.original.columns)}</span>
  );
}

const columns: ColumnDef<ExportFieldGroupRow>[] = [
  {
    id: "select",
    header: "",
    size: 48,
    minSize: 48,
    maxSize: 48,
    enableResizing: false,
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
  {
    id: "fieldCount",
    header: "Fields",
    size: 72,
    minSize: 64,
    maxSize: 80,
    enableResizing: false,
    headerClassName: "text-right",
    cellClassName: "text-right",
    cell: FieldCountCell,
  },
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
      <div className="px-2">
        <Table
          tableName="export field groups"
          columns={columns}
          data={{ status: "success", data: rows }}
          enableColumnResizing={false}
          topBorder={false}
        />
      </div>
    </ExportFieldGroupTableContext>
  );
}
