import { Pencil, Trash2 } from "@langfuse/icons";

import { TableCard } from "@/src/components/TableCard/TableCard";
import type { PaginationBarProps } from "@/src/components/design-system/PaginationBar/PaginationBar";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { createBadgeListTableColumn } from "@/src/components/design-system/table/columns/createBadgeListTableColumn";
import { createBadgeTableColumn } from "@/src/components/design-system/table/columns/createBadgeTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import type { MultiSelect } from "@/src/components/table/data-table-toolbar";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import { GATEWAY_MCP_AUTH_LABELS } from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import { createGatewayTableRowClickHandler } from "@/src/features/ai-gateway/fns/createGatewayTableRowClickHandler";
import type {
  GatewayMcpAuthType,
  GatewayMcpServerRow,
  GatewayMcpServerType,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

export type GatewayMcpServersTableProps = {
  serverType?: GatewayMcpServerType;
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

const AUTH_BADGE_VARIANTS: Record<
  GatewayMcpAuthType,
  "green" | "blue" | "violet"
> = {
  NONE: "green",
  API_KEY_SHARED: "blue",
  API_KEY_USER: "violet",
  OAUTH_USER: "violet",
  OAUTH_CLIENT_CREDENTIALS: "blue",
};

const remoteServerColumn = createTextTableColumn<GatewayMcpServerRow, string>({
  accessorFn: (row) => row.name,
  id: "server",
  header: "Server",
  size: 320,
  minSize: 180,
  enableResizing: false,
  sensitive: true,
});

const authColumn = createBadgeTableColumn<GatewayMcpServerRow>({
  accessorFn: (row) => row.authType,
  id: "authentication",
  header: "Authentication",
  size: 160,
  minSize: 120,
  enableResizing: false,
  range: "decorative",
  getBadge: (_value, context) => {
    const authType = context.row.original.authType;
    return {
      value: GATEWAY_MCP_AUTH_LABELS[authType],
      variant: AUTH_BADGE_VARIANTS[authType],
    };
  },
});

const virtualServerColumn = createTextTableColumn<GatewayMcpServerRow, string>({
  accessorFn: (row) => row.name,
  id: "server",
  header: "Virtual server",
  size: 260,
  minSize: 180,
  enableResizing: false,
  sensitive: true,
});

const virtualSourcesColumn = createBadgeListTableColumn<GatewayMcpServerRow>({
  accessorFn: (row) => row.virtualSources.map((source) => source.serverName),
  id: "sources",
  header: "Servers",
  size: 280,
  minSize: 160,
  enableResizing: false,
  sensitive: true,
  range: "neutral",
  getBadge: (serverName) => ({
    value: serverName,
    variant: "secondary",
  }),
});

const virtualToolsColumn = createTextTableColumn<GatewayMcpServerRow, string>({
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

const REMOTE_COLUMNS: LangfuseColumnDef<GatewayMcpServerRow>[] = [
  remoteServerColumn,
  authColumn,
];

const VIRTUAL_COLUMNS: LangfuseColumnDef<GatewayMcpServerRow>[] = [
  virtualServerColumn,
  virtualSourcesColumn,
  virtualToolsColumn,
];

export function GatewayMcpServersTable({
  serverType = "REMOTE",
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
  const isVirtual = serverType === "VIRTUAL";
  const isFiltered = search.value.trim().length > 0;
  const handleRowClick = createGatewayTableRowClickHandler(onRowClick);

  return (
    <TableCard
      tableName={
        isVirtual ? "gateway-mcp-virtual-servers" : "gateway-mcp-servers"
      }
      height="fill"
      columns={[
        selectColumn,
        ...(isVirtual ? VIRTUAL_COLUMNS : REMOTE_COLUMNS),
      ]}
      data={data}
      onRowClick={handleRowClick}
      primaryAction={(row) => {
        const isMissingUserAuth = (s: {
          authType: GatewayMcpAuthType;
          hasUserCredential: boolean;
        }) =>
          (s.authType === "API_KEY_USER" || s.authType === "OAUTH_USER") &&
          !s.hasUserCredential;
        const needsUserAuth = isVirtual
          ? row.virtualSources.some(isMissingUserAuth)
          : isMissingUserAuth(row);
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
                id: isVirtual ? "editVirtualServer" : "editServer",
                type: "item",
                title: isVirtual ? "Edit virtual server" : "Edit server",
                icon: Pencil,
                onClick: () => onEditServer(row),
              },
              {
                id: isVirtual ? "deleteVirtualServer" : "deleteServer",
                type: "item",
                title: isVirtual ? "Delete virtual server" : "Delete server",
                icon: Trash2,
                variant: "destructive",
                onClick: () => onDeleteServer(row),
              },
            ]
          : undefined
      }
      pagination={pagination}
      multiSelect={multiSelect}
      search={{
        ...search,
        placeholder: isVirtual ? "Search virtual servers" : "Search servers",
      }}
      noResultsMessage={getNoResultsMessage(isVirtual, isFiltered)}
    />
  );
}

function getNoResultsMessage(isVirtual: boolean, isFiltered: boolean): string {
  if (isVirtual) {
    return isFiltered
      ? "No virtual servers match your search."
      : "No virtual servers configured yet.";
  }
  return isFiltered
    ? "No MCP servers match your search."
    : "No MCP servers configured yet.";
}
