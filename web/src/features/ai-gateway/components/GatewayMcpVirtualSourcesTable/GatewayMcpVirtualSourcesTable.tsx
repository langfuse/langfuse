import { useState } from "react";
import { ArrowUpRight, Plus, Trash2 } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import {
  DropdownMenu,
  type DropdownMenuItemDefinition,
} from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { Table } from "@/src/components/design-system/table/Table";
import { createBadgeListTableColumn } from "@/src/components/design-system/table/columns/createBadgeListTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { TableCardContainer } from "@/src/components/layouts/TableCardContainer";
import {
  getVirtualServerSourceAuthState,
  type VirtualServerSourceAuthState,
} from "@/src/features/ai-gateway/components/GatewayMcpVirtualServerForm/fns/getVirtualServerSourceAuthState";
import {
  GATEWAY_MCP_VIRTUAL_MAX_SOURCES,
  GATEWAY_MCP_VIRTUAL_PICKER_SEARCH_THRESHOLD,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { getGatewayMcpServerIcon } from "@/src/features/ai-gateway/fns/getGatewayMcpServerIcon";
import type { GatewayMcpSelectableSourceRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";

export type GatewayMcpVirtualSourceTableRow = {
  serverId: string;
  serverName: string;
  tools: readonly string[];
  authState: VirtualServerSourceAuthState;
};

export type GatewayMcpVirtualSourcesTableProps = {
  tableName: string;
  showSearch?: boolean;
  description?: string;
  sources: readonly GatewayMcpVirtualSourceTableRow[];
  availableServers: readonly GatewayMcpSelectableSourceRow[];
  totalSelectableCount: number;
  isLoadingServers?: boolean;
  serversError?: {
    onRetry: () => void;
    isRetrying?: boolean;
  };
  canEdit: boolean;
  addButtonVariant?: "primary" | "secondary";
  isUpdating?: boolean;
  limitAccessHref?: string;
  onSelectServerToAdd: (server: GatewayMcpSelectableSourceRow) => void;
  onEditTools: (serverId: string) => void;
  onRemoveServer: (serverId: string) => void;
};

function formatSelectedCell(row: GatewayMcpVirtualSourceTableRow): string {
  const count = row.tools.length;
  if (
    row.authState === "needs_user_oauth" ||
    row.authState === "needs_user_api_key"
  ) {
    return count > 0 ? `${count} (sign-in needed)` : "Not authenticated";
  }
  if (row.authState === "needs_shared_credential") {
    return count > 0 ? `${count} (needs credentials)` : "Needs credentials";
  }
  return `${count} ${count === 1 ? "tool" : "tools"}`;
}

function getAuthLabel(
  authState: VirtualServerSourceAuthState,
): string | undefined {
  if (authState === "needs_user_oauth" || authState === "needs_user_api_key") {
    return "Needs sign-in";
  }
  if (authState === "needs_shared_credential") return "Needs credentials";
  return undefined;
}

function getAddDisabledReason(
  isLoading: boolean,
  totalCount: number,
  sourceCount: number,
): string | null {
  if (sourceCount >= GATEWAY_MCP_VIRTUAL_MAX_SOURCES) {
    return `Virtual servers can include at most ${GATEWAY_MCP_VIRTUAL_MAX_SOURCES} MCP servers.`;
  }
  if (!isLoading && totalCount === 0) {
    return "Add a remote MCP server first before creating a virtual server.";
  }
  if (!isLoading && totalCount <= sourceCount) {
    return "All configured MCP servers have already been added.";
  }
  return null;
}

const COLUMNS = [
  createTextTableColumn<GatewayMcpVirtualSourceTableRow>({
    id: "server",
    header: "Server",
    accessorFn: (row) => row.serverName,
    variant: "code",
    sensitive: true,
    size: 160,
  }),
  createBadgeListTableColumn<GatewayMcpVirtualSourceTableRow, string>({
    id: "tools",
    header: "Tools",
    accessorFn: (row) => [...row.tools],
    sensitive: true,
  }),
  createTextTableColumn<GatewayMcpVirtualSourceTableRow>({
    id: "selected",
    header: "Selected",
    accessorFn: formatSelectedCell,
    size: 120,
  }),
];

export function GatewayMcpVirtualSourcesTable({
  tableName,
  showSearch = false,
  description,
  sources,
  availableServers,
  totalSelectableCount,
  isLoadingServers = false,
  serversError,
  canEdit,
  addButtonVariant = "primary",
  isUpdating = false,
  limitAccessHref,
  onSelectServerToAdd,
  onEditTools,
  onRemoveServer,
}: GatewayMcpVirtualSourcesTableProps) {
  const [tableSearchQuery, setTableSearchQuery] = useState("");

  const normalizedQuery = tableSearchQuery.trim().toLowerCase();
  const visibleSources =
    showSearch && normalizedQuery
      ? sources.filter(
          (row) =>
            row.serverName.toLowerCase().includes(normalizedQuery) ||
            row.tools.some((t) => t.toLowerCase().includes(normalizedQuery)),
        )
      : sources;

  const addDisabledReason = getAddDisabledReason(
    isLoadingServers,
    totalSelectableCount,
    sources.length,
  );
  const canAddMore = canEdit && !isUpdating && addDisabledReason === null;

  const menuItems: DropdownMenuItemDefinition[] = isLoadingServers
    ? [{ id: "loading", type: "loading" }]
    : availableServers.map((server) => ({
        type: "item" as const,
        id: server.id,
        title: server.name,
        icon: getGatewayMcpServerIcon(server.name),
        description: getAuthLabel(getVirtualServerSourceAuthState(server)),
        onClick: () => onSelectServerToAdd(server),
      }));

  const serverPicker = (
    <DropdownMenu
      ariaLabel="Add server"
      noCapture
      placement="bottom-end"
      width="wide"
      maxHeight="18rem"
      disabled={!canAddMore}
      items={menuItems}
      search={
        totalSelectableCount > GATEWAY_MCP_VIRTUAL_PICKER_SEARCH_THRESHOLD
          ? { placeholder: "Search servers" }
          : undefined
      }
      emptyText="All configured MCP servers have already been added."
    >
      {({ getTriggerProps }) => (
        <Button
          text="Add server"
          icon={Plus}
          variant={addButtonVariant}
          size={showSearch ? "default" : "sm"}
          disabled={!canAddMore}
          {...getTriggerProps()}
        />
      )}
    </DropdownMenu>
  );

  const emptyMessage = (() => {
    if (showSearch && normalizedQuery) {
      return "No servers or tools match your search.";
    }
    return canEdit
      ? "No servers yet. Use Add server to pick one and choose its tools."
      : "No servers configured yet.";
  })();

  return (
    <div
      className={
        showSearch
          ? "flex h-full min-h-0 flex-1 flex-col gap-3"
          : "flex flex-col gap-2"
      }
    >
      {showSearch || description || canEdit || limitAccessHref ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          {showSearch ? (
            <div className="w-full max-w-sm">
              <SearchInput
                value={tableSearchQuery}
                placeholder="Search servers or tools"
                aria-label="Search servers or tools"
                onChange={setTableSearchQuery}
                onSubmit={setTableSearchQuery}
              />
            </div>
          ) : null}

          {!showSearch && description ? (
            <p className="text-muted-foreground text-sm">{description}</p>
          ) : null}

          <div className="ml-auto flex shrink-0 items-center gap-2">
            {limitAccessHref ? (
              <Button
                variant="outline"
                size={showSearch ? "default" : "sm"}
                icon={ArrowUpRight}
                text="Limit access"
                href={limitAccessHref}
              />
            ) : null}
            {canEdit && serversError ? (
              <InlineErrorState
                message="Couldn't load MCP servers"
                onRetry={serversError.onRetry}
                isRetrying={serversError.isRetrying}
              />
            ) : null}
            {canEdit && !serversError && addDisabledReason ? (
              <DisabledActionTooltip label={addDisabledReason}>
                {serverPicker}
              </DisabledActionTooltip>
            ) : null}
            {canEdit && !serversError && !addDisabledReason
              ? serverPicker
              : null}
          </div>
        </div>
      ) : null}

      <div
        className={
          showSearch
            ? "ph-no-capture flex min-h-64 flex-1 flex-col"
            : "ph-no-capture flex flex-col"
        }
      >
        <TableCardContainer height={showSearch ? "fill" : undefined}>
          <Table
            tableName={tableName}
            columns={COLUMNS}
            data={{ status: "success", data: [...visibleSources] }}
            onRowClick={
              canEdit && !isUpdating
                ? (row) => onEditTools(row.serverId)
                : undefined
            }
            primaryAction={
              canEdit
                ? (row) => ({
                    text: "Edit tools",
                    disabled: isUpdating,
                    onClick: () => onEditTools(row.serverId),
                  })
                : undefined
            }
            actions={
              canEdit
                ? (row) => [
                    {
                      id: "remove",
                      type: "item",
                      title: "Remove",
                      icon: Trash2,
                      variant: "destructive",
                      disabled: isUpdating
                        ? { reason: "Saving changes…" }
                        : undefined,
                      onClick: () => onRemoveServer(row.serverId),
                    },
                  ]
                : undefined
            }
            noResultsMessage={emptyMessage}
          />
        </TableCardContainer>
      </div>
    </div>
  );
}
