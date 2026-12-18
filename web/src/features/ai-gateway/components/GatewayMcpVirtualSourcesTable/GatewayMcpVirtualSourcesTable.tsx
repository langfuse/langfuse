import { useMemo, useState } from "react";
import { ArrowUpRight, Lock, Plus, Trash2 } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import {
  DropdownMenu,
  type DropdownMenuItemDefinition,
} from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { Table } from "@/src/components/design-system/table/Table";
import { createBadgeListTableColumn } from "@/src/components/design-system/table/columns/createBadgeListTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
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
  totalToolCount: number | null;
  authState: VirtualServerSourceAuthState;
};

export type GatewayMcpVirtualSourcesTableProps = {
  tableName: string;
  layout?: "embedded" | "page";
  sources: readonly GatewayMcpVirtualSourceTableRow[];
  availableServers: readonly GatewayMcpSelectableSourceRow[];
  totalSelectableCount: number;
  isLoadingServers?: boolean;
  canEdit: boolean;
  canRemoveLastSource?: boolean;
  isUpdating?: boolean;
  limitAccessHref?: string;
  onSelectServerToAdd: (server: GatewayMcpSelectableSourceRow) => void;
  onEditTools: (serverId: string) => void;
  onRemoveServer: (serverId: string) => void;
};

function formatSelectedCell(row: GatewayMcpVirtualSourceTableRow): string {
  if (
    row.authState === "needs_user_oauth" ||
    row.authState === "needs_user_api_key"
  ) {
    return row.tools.length > 0
      ? `${row.tools.length} (sign-in needed)`
      : "Not authenticated";
  }
  if (row.authState === "needs_shared_credential") {
    return row.tools.length > 0
      ? `${row.tools.length} (needs credentials)`
      : "Needs credentials";
  }
  if (row.totalToolCount !== null) {
    return `${row.tools.length} of ${row.totalToolCount}`;
  }
  return `${row.tools.length} ${row.tools.length === 1 ? "tool" : "tools"}`;
}

function getEmptyMessage(hasSearchQuery: boolean, canEdit: boolean): string {
  if (hasSearchQuery) return "No servers or tools match your search.";
  if (canEdit) {
    return "No servers yet. Use Add server to pick one and choose its tools.";
  }
  return "No servers configured yet.";
}

function getAddDisabledReason(params: {
  isLoadingServers: boolean;
  totalSelectableCount: number;
  availableCount: number;
  sourceCount: number;
}): string {
  if (params.sourceCount >= GATEWAY_MCP_VIRTUAL_MAX_SOURCES) {
    return `Virtual servers can include at most ${GATEWAY_MCP_VIRTUAL_MAX_SOURCES} MCP servers.`;
  }
  if (!params.isLoadingServers && params.totalSelectableCount === 0) {
    return "Add a remote MCP server first before creating a virtual server.";
  }
  if (!params.isLoadingServers && params.availableCount === 0) {
    return "All configured MCP servers have already been added.";
  }
  return "Loading servers…";
}

export function GatewayMcpVirtualSourcesTable({
  tableName,
  layout = "embedded",
  sources,
  availableServers,
  totalSelectableCount,
  isLoadingServers = false,
  canEdit,
  canRemoveLastSource = true,
  isUpdating = false,
  limitAccessHref,
  onSelectServerToAdd,
  onEditTools,
  onRemoveServer,
}: GatewayMcpVirtualSourcesTableProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const isPageLayout = layout === "page";
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleSources =
    isPageLayout && normalizedQuery
      ? sources.filter(
          (row) =>
            row.serverName.toLowerCase().includes(normalizedQuery) ||
            row.tools.some((tool) =>
              tool.toLowerCase().includes(normalizedQuery),
            ),
        )
      : sources;
  const canAddMore =
    canEdit &&
    !isUpdating &&
    sources.length < GATEWAY_MCP_VIRTUAL_MAX_SOURCES &&
    !isLoadingServers &&
    availableServers.length > 0;

  const addDisabledReason = getAddDisabledReason({
    isLoadingServers,
    totalSelectableCount,
    availableCount: availableServers.length,
    sourceCount: sources.length,
  });

  const dropdownItems = useMemo<DropdownMenuItemDefinition[]>(
    () =>
      availableServers.map((server) => {
        const authState = getVirtualServerSourceAuthState(server);
        return {
          id: server.id,
          type: "item",
          title: server.name,
          noCapture: true,
          icon: getGatewayMcpServerIcon(server.name),
          badge:
            authState !== "ready" ? (
              <Lock
                size="sm"
                color="muted"
                aria-label="Authentication required"
              />
            ) : undefined,
          onClick: () => onSelectServerToAdd(server),
        };
      }),
    [availableServers, onSelectServerToAdd],
  );

  const columns = useMemo(() => {
    const base = [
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

    if (!canEdit) return base;

    return [
      ...base,
      createTableColumn<GatewayMcpVirtualSourceTableRow, undefined>({
        id: "row-actions",
        header: "",
        accessorFn: () => undefined,
        enableResizing: false,
        loadingCell: null,
        size: 136,
        renderCell: (_, context) => {
          const row = context.row.original;
          const removeBlocked = !canRemoveLastSource && sources.length <= 1;
          const removeButton = (
            <IconButton
              type="button"
              variant="ghost"
              size="sm"
              icon={Trash2}
              label={`Remove ${row.serverName}`}
              disabled={isUpdating || removeBlocked}
              onClick={() => onRemoveServer(row.serverId)}
            />
          );
          return (
            <div className="flex items-center justify-end gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                text="Edit tools"
                disabled={isUpdating}
                onClick={() => onEditTools(row.serverId)}
              />
              {removeBlocked ? (
                <DisabledActionTooltip label="A virtual server must include at least one server.">
                  {removeButton}
                </DisabledActionTooltip>
              ) : (
                removeButton
              )}
            </div>
          );
        },
      }),
    ];
  }, [
    canEdit,
    canRemoveLastSource,
    isUpdating,
    onEditTools,
    onRemoveServer,
    sources.length,
  ]);

  const showToolbar = isPageLayout || canEdit || Boolean(limitAccessHref);
  const toolbarButtonSize = isPageLayout ? "default" : "sm";
  const emptyMessage = getEmptyMessage(
    isPageLayout && Boolean(normalizedQuery),
    canEdit,
  );

  return (
    <div
      className={
        isPageLayout
          ? "flex h-full min-h-0 flex-1 flex-col gap-3"
          : "flex flex-col gap-3"
      }
    >
      {showToolbar ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          {isPageLayout ? (
            <div className="w-full max-w-sm">
              <SearchInput
                value={searchQuery}
                placeholder="Search servers or tools"
                aria-label="Search servers or tools"
                onChange={setSearchQuery}
                onSubmit={setSearchQuery}
              />
            </div>
          ) : null}

          <div className="ml-auto flex shrink-0 items-center gap-2">
            {limitAccessHref ? (
              <Button
                variant="outline"
                size={toolbarButtonSize}
                icon={ArrowUpRight}
                text="Limit access"
                href={limitAccessHref}
              />
            ) : null}

            {canEdit && canAddMore ? (
              <DropdownMenu
                ariaLabel="Add server"
                noCapture
                width="wide"
                placement="bottom-end"
                maxHeight="18rem"
                emptyText="No MCP servers match your search."
                search={
                  availableServers.length >
                  GATEWAY_MCP_VIRTUAL_PICKER_SEARCH_THRESHOLD
                    ? { placeholder: "Search servers" }
                    : undefined
                }
                items={dropdownItems}
              >
                {({ getTriggerProps }) => (
                  <Button
                    {...getTriggerProps()}
                    type="button"
                    variant="outline"
                    size={toolbarButtonSize}
                    icon={Plus}
                    text="Add server"
                  />
                )}
              </DropdownMenu>
            ) : null}

            {canEdit && !canAddMore ? (
              <DisabledActionTooltip label={addDisabledReason}>
                <Button
                  type="button"
                  variant="outline"
                  size={toolbarButtonSize}
                  icon={Plus}
                  text="Add server"
                  disabled
                />
              </DisabledActionTooltip>
            ) : null}
          </div>
        </div>
      ) : null}

      <div
        className={
          isPageLayout
            ? "ph-no-capture flex min-h-64 flex-1 flex-col"
            : "ph-no-capture flex flex-col"
        }
      >
        <TableCardContainer height={isPageLayout ? "fill" : undefined}>
          <Table
            tableName={tableName}
            columns={columns}
            data={{ status: "success", data: [...visibleSources] }}
            noResultsMessage={emptyMessage}
          />
        </TableCardContainer>
      </div>
    </div>
  );
}
