import { Pencil, Trash2 } from "@langfuse/icons";

import { TableCard } from "@/src/components/TableCard/TableCard";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import type { PaginationBarProps } from "@/src/components/design-system/PaginationBar/PaginationBar";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import {
  GATEWAY_MCP_AUTH_LABELS,
  GATEWAY_MCP_CAPABILITY_LABELS,
  GATEWAY_MCP_STATUS_LABELS,
} from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import { getEnabledGatewayMcpCapabilities } from "@/src/features/ai-gateway/fns/getEnabledGatewayMcpCapabilities";
import { getGatewayMcpServerInitials } from "@/src/features/ai-gateway/fns/getGatewayMcpServerInitials";
import { getGatewayMcpStatusBadgeColor } from "@/src/features/ai-gateway/fns/getGatewayMcpStatusBadgeColor";
import type { GatewayMcpServerRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";

export type GatewayMcpServersTableProps = {
  canManage: boolean;
  data: AsyncTableData<GatewayMcpServerRow[]>;
  search: { value: string; onChange: (value: string) => void };
  pagination: PaginationBarProps;
  onRowClick: (row: GatewayMcpServerRow) => void;
  onConnectServer: (row: GatewayMcpServerRow) => void;
  onEditServer: (row: GatewayMcpServerRow) => void;
  onDeleteServer: (row: GatewayMcpServerRow) => void;
};

const serverCellSkeleton = (
  <div className="flex items-center gap-2.5">
    <div className="bg-skeleton size-7 shrink-0 rounded-md" />
    <div className="flex flex-col gap-1">
      <div className="bg-skeleton h-3.5 w-28 rounded-md" />
      <div className="bg-skeleton h-3 w-44 rounded-md" />
    </div>
  </div>
);

const serverColumn = createTableColumn<
  GatewayMcpServerRow,
  GatewayMcpServerRow["name"]
>({
  accessorFn: (row) => row.name,
  id: "server",
  header: "Server",
  size: 320,
  minSize: 220,
  enableResizing: false,
  loadingCell: serverCellSkeleton,
  renderCell: (_name, { row }) => (
    <div className="ph-no-capture flex min-w-0 items-center gap-2.5">
      <span className="bg-muted text-foreground flex size-7 shrink-0 items-center justify-center rounded-md border font-mono text-xs font-bold">
        {getGatewayMcpServerInitials(row.original.name)}
      </span>
      <div className="flex min-w-0 flex-col">
        <span
          className="text-foreground truncate font-mono text-xs font-bold"
          title={row.original.name}
        >
          {row.original.name}
        </span>
        <span
          className="text-muted-foreground truncate font-mono text-xs"
          title={row.original.url}
        >
          {row.original.url}
        </span>
      </div>
    </div>
  ),
});

const authColumn = createTableColumn<
  GatewayMcpServerRow,
  GatewayMcpServerRow["authType"]
>({
  accessorFn: (row) => row.authType,
  id: "authentication",
  header: "Authentication",
  size: 150,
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

const capabilitiesColumn = createTableColumn<
  GatewayMcpServerRow,
  GatewayMcpServerRow["disabledCapabilities"]
>({
  accessorFn: (row) => row.disabledCapabilities,
  id: "capabilities",
  header: "Capabilities",
  size: 260,
  minSize: 160,
  hideBelowMd: true,
  enableResizing: false,
  loadingCell: <SkeletonText length={24} />,
  renderCell: (disabledCapabilities) => {
    const enabled = getEnabledGatewayMcpCapabilities(
      disabledCapabilities ?? [],
    );
    const label =
      enabled.length > 0
        ? enabled
            .map((capability) => GATEWAY_MCP_CAPABILITY_LABELS[capability])
            .join(", ")
        : "None";

    return (
      <span
        className="text-muted-foreground block truncate text-xs"
        title={label}
      >
        {label}
      </span>
    );
  },
});

const statusColumn = createTableColumn<
  GatewayMcpServerRow,
  GatewayMcpServerRow["status"]
>({
  accessorFn: (row) => row.status,
  id: "status",
  header: "Status",
  size: 120,
  minSize: 100,
  enableResizing: false,
  loadingCell: <SkeletonText length={8} />,
  renderCell: (status) => {
    if (!status) return null;
    return (
      <Badge
        color={getGatewayMcpStatusBadgeColor(status)}
        size="md"
        text={GATEWAY_MCP_STATUS_LABELS[status]}
      />
    );
  },
});

const STATIC_COLUMNS: LangfuseColumnDef<GatewayMcpServerRow>[] = [
  serverColumn,
  authColumn,
  capabilitiesColumn,
  statusColumn,
];

export function GatewayMcpServersTable({
  canManage,
  data,
  search,
  pagination,
  onRowClick,
  onConnectServer,
  onEditServer,
  onDeleteServer,
}: GatewayMcpServersTableProps) {
  const isFiltered = search.value.trim().length > 0;

  const connectColumn = createConnectColumn(onConnectServer);

  return (
    <TableCard
      tableName="gateway-mcp-servers"
      height="fill"
      columns={[...STATIC_COLUMNS, connectColumn]}
      data={data}
      onRowClick={onRowClick}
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
  );
}

function createConnectColumn(
  onConnectServer: (row: GatewayMcpServerRow) => void,
) {
  return createTableColumn<GatewayMcpServerRow, string>({
    accessorFn: (row) => row.id,
    id: "connect",
    header: "",
    size: 108,
    minSize: 96,
    enableResizing: false,
    loadingCell: <SkeletonText length={8} />,
    renderCell: (_id, { row }) => {
      const handleConnectClick = (
        event: React.MouseEvent<HTMLButtonElement>,
      ) => {
        event.stopPropagation();
        onConnectServer(row.original);
      };

      return (
        <div className="flex justify-end">
          <Button
            variant="outline"
            size="sm"
            text="Connect"
            onClick={handleConnectClick}
          />
        </div>
      );
    },
  });
}
