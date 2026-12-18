import { Pencil, Trash2 } from "@langfuse/icons";

import { TableCard } from "@/src/components/TableCard/TableCard";
import type { PaginationBarProps } from "@/src/components/design-system/PaginationBar/PaginationBar";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { createBadgeTableColumn } from "@/src/components/design-system/table/columns/createBadgeTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { SelectionBar } from "@/src/components/design-system/SelectionBar/SelectionBar";
import { SelectionBarSlotProvider } from "@/src/components/design-system/SelectionBarSlotProvider/SelectionBarSlotProvider";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import {
  resolveSelectionBarState,
  type CrossPageSelection,
} from "@/src/components/table/data-table-multi-select-actions/resolveSelectionBarState";
import { GATEWAY_MCP_AUTH_LABELS } from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import { createGatewayTableRowClickHandler } from "@/src/features/ai-gateway/fns/createGatewayTableRowClickHandler";
import type {
  GatewayMcpAuthType,
  GatewayMcpServerRow,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

export type GatewayMcpServersTableProps = {
  canManage: boolean;
  canConnect: boolean;
  data: AsyncTableData<GatewayMcpServerRow[]>;
  search: { value: string; onChange: (value: string) => void };
  pagination: PaginationBarProps;
  selectColumn: LangfuseColumnDef<GatewayMcpServerRow>;
  selection: CrossPageSelection;
  onClearSelection: () => void;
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

const serverColumn = createTextTableColumn<GatewayMcpServerRow, string>({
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
  selection,
  onClearSelection,
  onRowClick,
  onConnectServer,
  onEditServer,
  onDeleteServer,
}: GatewayMcpServersTableProps) {
  const isFiltered = search.value.trim().length > 0;
  const handleRowClick = createGatewayTableRowClickHandler(onRowClick);
  const resolved = resolveSelectionBarState(selection);

  return (
    <SelectionBarSlotProvider>
      <>
        <TableCard
          tableName="gateway-mcp-servers"
          height="fill"
          columns={[selectColumn, ...STATIC_COLUMNS]}
          data={data}
          onRowClick={handleRowClick}
          primaryAction={(row) => {
            const needsUserAuth =
              (row.authType === "API_KEY_USER" ||
                row.authType === "OAUTH_USER") &&
              !row.hasUserCredential;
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
          search={{ ...search, placeholder: "Search servers" }}
          noResultsMessage={
            isFiltered
              ? "No MCP servers match your search."
              : "No MCP servers configured yet."
          }
        />
        {resolved ? (
          <SelectionBar {...resolved} actions={[]} onClear={onClearSelection} />
        ) : null}
      </>
    </SelectionBarSlotProvider>
  );
}
