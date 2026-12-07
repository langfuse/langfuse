import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { ScoreTag } from "@/src/components/ScoreTag";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import { useMemo } from "react";
import { Table } from "@/src/components/design-system/table/Table";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { type ViewBlock } from "@/src/features/views/definition/schema";
import { type Cell } from "@/src/features/views/data/table";
import { type DataNodeState } from "@/src/features/views/data/useViewData";
import { useViewRuntime } from "@/src/features/views/runtime";
import { BlockFrame } from "@/src/features/views/blocks/BlockFrame";
import { formatCell, readScoreLevel } from "@/src/features/views/blocks/format";

type Row = Record<string, Cell>;

function tableData(node: DataNodeState | undefined) {
  if (!node || node.status === "loading" || node.status === "waiting")
    return { status: "loading" as const };
  if (node.status === "error")
    return { status: "error" as const, error: node.error || "Request failed" };
  return { status: "success" as const, data: node.table.rows };
}

export function TableBlock({
  block,
  actions,
}: {
  block: Extract<ViewBlock, { kind: "table" }>;
  actions?: DataCardActions;
}) {
  const { nodes, open } = useViewRuntime();
  const node = nodes.get(block.input);
  const columns = useMemo(
    () =>
      block.columns.map((column) => {
        if (column.display === "scoreLevel")
          return createTableColumn<Row, string>({
            id: column.column,
            header: column.label,
            accessorFn: (row) => String(row[column.column] ?? ""),
            loadingCell: <SkeletonText length={12} />,
            renderCell: (value) => {
              const level = readScoreLevel(value);
              return level ? <ScoreTag level={level} /> : "—";
            },
          });
        return createTextTableColumn<Row, string>({
          id: column.column,
          header: column.label,
          accessorFn: (row) => formatCell(row[column.column], column.unit),
        });
      }),
    [block.columns],
  );
  const data = tableData(node);
  return (
    <BlockFrame title={block.title} actions={actions} scroll={false}>
      <div className="h-full min-h-0 overflow-auto rounded-md border">
        <Table
          tableName={`view-${block.id}`}
          columns={columns}
          data={data}
          rowHeight="s"
          noResultsMessage="No rows."
          onRowClick={
            block.link
              ? (row) => block.link && open(block.link, row)
              : undefined
          }
        />
      </div>
    </BlockFrame>
  );
}
