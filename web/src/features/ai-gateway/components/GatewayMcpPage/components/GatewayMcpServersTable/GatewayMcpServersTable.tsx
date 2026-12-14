import { Pencil, Trash2 } from "@langfuse/icons";

import { TableCard } from "@/src/components/TableCard/TableCard";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import type { PaginationBarProps } from "@/src/components/design-system/PaginationBar/PaginationBar";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import type { MultiSelect } from "@/src/components/table/data-table-toolbar";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import { GATEWAY_MCP_AUTH_LABELS } from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import type { GatewayMcpServerRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";

export type GatewayMcpServersTableProps = {
  canManage: boolean;
  canConnect: boolean;
  data: AsyncTableData<GatewayMcpServerRow[]>;
  search: { value: string; onChange: (value: string) => void };
  pagination: PaginationBarProps;
  selectColumn: LangfuseColumnDef<GatewayMcpServerRow>;
  multiSelect: MultiSelect;
  onRowClick: (row: GatewayMcpServerRow) => void;
  onConnectServer: (row: GatewayMcpServerRow) => void;
  onEditServer: (row: GatewayMcpServerRow) => void;
  onDeleteServer: (row: GatewayMcpServerRow) => void;
};

const serverColumn = createTextTableColumn<GatewayMcpServerRow, string>({
  accessorFn: (row) => row.name,
  id: "server",
  header: "Server",
  size: 320,
  minSize: 180,
  enableResizing: false,
  sensitive: true,
});

const authColumn = createTableColumn<
  GatewayMcpServerRow,
  GatewayMcpServerRow["authType"]
>({
  accessorFn: (row) => row.authType,
  id: "authentication",
  header: "Authentication",
  size: 160,
  minSize: 120,
  enableResizing: false,
  loadingCell: <SkeletonText length={8} />,
  renderCell: (authType) => (
    <Badge
      color="filled"
      size="md"
      text={authType ? GATEWAY_MCP_AUTH_LABELS[authType] : ""}
    />
  ),
});

const STATIC_COLUMNS: LangfuseColumnDef<GatewayMcpServerRow>[] = [
  serverColumn,
  authColumn,
];

export function GatewayMcpServersTable({
  canManage,
  canConnect,
  data,
  search,
  pagination,
  selectColumn,
  multiSelect,
  onRowClick,
  onConnectServer,
  onEditServer,
  onDeleteServer,
}: GatewayMcpServersTableProps) {
  const isFiltered = search.value.trim().length > 0;

  return (
    <TableCard
      tableName="gateway-mcp-servers"
      height="fill"
      columns={[selectColumn, ...STATIC_COLUMNS]}
      data={data}
      onRowClick={onRowClick}
      primaryAction={(row) => ({
        text: "Connect",
        disabled: !canConnect,
        disabledReason: canConnect
          ? undefined
          : "You need gateway invoke permission to create a key and connect.",
        onClick: () => onConnectServer(row),
      })}
      actions={
        canManage
          ? (row) => [
              {
                id: "editServer",
                type: "item",
                title: "Edit server",
                icon: Pencil,
                onClick: () => onEditServer(row),
              },
              {
                id: "deleteServer",
                type: "item",
                title: "Delete server",
                icon: Trash2,
                variant: "destructive",
                onClick: () => onDeleteServer(row),
              },
            ]
          : undefined
      }
      pagination={pagination}
      multiSelect={multiSelect}
      search={{ ...search, placeholder: "Search servers" }}
      noResultsMessage={
        isFiltered
          ? "No MCP servers match your search."
          : "No MCP servers configured yet."
      }
    />
  );
}
