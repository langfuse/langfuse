import { Pencil, Trash2 } from "@langfuse/icons";

import { TableCard } from "@/src/components/TableCard/TableCard";
import type { PaginationBarProps } from "@/src/components/design-system/PaginationBar/PaginationBar";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { createBadgeListTableColumn } from "@/src/components/design-system/table/columns/createBadgeListTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import type { MultiSelect } from "@/src/components/table/data-table-toolbar";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import { createGatewayTableRowClickHandler } from "@/src/features/ai-gateway/fns/createGatewayTableRowClickHandler";
import { hasUnauthenticatedVirtualSources } from "@/src/features/ai-gateway/fns/hasUnauthenticatedVirtualSources";
import type { GatewayMcpServerRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";

export type GatewayMcpVirtualServersTableProps = {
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
  header: "Virtual server",
  size: 260,
  minSize: 180,
  enableResizing: false,
  sensitive: true,
});

const sourcesColumn = createBadgeListTableColumn<GatewayMcpServerRow>({
  accessorFn: (row) => row.virtualSources.map((source) => source.serverName),
  id: "sources",
  header: "Servers",
  size: 280,
  minSize: 160,
  enableResizing: false,
  range: "neutral",
  getBadge: (serverName) => ({
    value: serverName,
    variant: "secondary",
  }),
});

const toolsColumn = createTextTableColumn<GatewayMcpServerRow, string>({
  accessorFn: (row) => {
    const count = row.virtualSources.reduce(
      (sum, source) => sum + source.tools.length,
      0,
    );
    return count === 1 ? "1 tool" : `${count} tools`;
  },
  id: "tools",
  header: "Tools",
  size: 120,
  minSize: 90,
  enableResizing: false,
});

const STATIC_COLUMNS: LangfuseColumnDef<GatewayMcpServerRow>[] = [
  serverColumn,
  sourcesColumn,
  toolsColumn,
];

export function GatewayMcpVirtualServersTable({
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
}: GatewayMcpVirtualServersTableProps) {
  const isFiltered = search.value.trim().length > 0;
  const handleRowClick = createGatewayTableRowClickHandler(onRowClick);

  return (
    <TableCard
      tableName="gateway-mcp-virtual-servers"
      height="fill"
      columns={[selectColumn, ...STATIC_COLUMNS]}
      data={data}
      onRowClick={handleRowClick}
      primaryAction={(row) => {
        const needsUserAuth = hasUnauthenticatedVirtualSources(
          row.virtualSources,
        );
        return {
          text: needsUserAuth ? "Authenticate" : "Connect",
          disabled: !canConnect,
          disabledReason: canConnect
            ? undefined
            : "You need gateway invoke permission to authenticate and connect.",
          onClick: () => onConnectServer(row),
        };
      }}
      actions={
        canManage
          ? (row) => [
              {
                id: "editVirtualServer",
                type: "item",
                title: "Edit virtual server",
                icon: Pencil,
                onClick: () => onEditServer(row),
              },
              {
                id: "deleteVirtualServer",
                type: "item",
                title: "Delete virtual server",
                icon: Trash2,
                variant: "destructive",
                onClick: () => onDeleteServer(row),
              },
            ]
          : undefined
      }
      pagination={pagination}
      multiSelect={multiSelect}
      search={{ ...search, placeholder: "Search virtual servers" }}
      noResultsMessage={
        isFiltered
          ? "No virtual servers match your search."
          : "No virtual servers configured yet."
      }
    />
  );
}
