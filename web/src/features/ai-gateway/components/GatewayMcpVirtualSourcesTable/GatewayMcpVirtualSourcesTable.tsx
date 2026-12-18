import { useState } from "react";
import { ArrowUpRight, Plus, Trash2 } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { Table } from "@/src/components/design-system/table/Table";
import { createBadgeListTableColumn } from "@/src/components/design-system/table/columns/createBadgeListTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { EmptyState } from "@/src/components/illustrations/EmptyState/EmptyState";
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

type GatewayMcpVirtualSourceTableRow = {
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

const EMPTY_STATE_SERVER_BADGES = [
  {
    name: "github",
    className:
      "-rotate-6 bg-light-blue text-dark-blue border-border-hairline shadow-xs",
  },
  {
    name: "linear",
    className:
      "z-10 bg-light-violet text-dark-violet border-border-hairline shadow-xs",
  },
  {
    name: "notion",
    className:
      "rotate-6 bg-light-yellow text-dark-yellow border-border-hairline shadow-xs",
  },
] as const;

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

  const isEmpty = sources.length === 0;
  const showToolbarAddControl = canEdit && !isEmpty;

  const renderServerPicker = (
    variant: "primary" | "secondary",
    size: "default" | "sm",
    placement: "bottom" | "bottom-end",
  ) => {
    const picker = (
      <DropdownMenu
        ariaLabel="Add server"
        noCapture
        placement={placement}
        width="wide"
        maxHeight="18rem"
        disabled={!canAddMore}
        items={
          isLoadingServers
            ? [{ id: "loading", type: "loading" as const }]
            : availableServers.map((server) => ({
                type: "item" as const,
                id: server.id,
                title: server.name,
                icon: getGatewayMcpServerIcon(server.name),
                description: getAuthLabel(
                  getVirtualServerSourceAuthState(server),
                ),
                onClick: () => onSelectServerToAdd(server),
              }))
        }
        search={
          totalSelectableCount > GATEWAY_MCP_VIRTUAL_PICKER_SEARCH_THRESHOLD
            ? { placeholder: "Search servers" }
            : undefined
        }
        emptyText="No matching MCP servers."
      >
        {({ getTriggerProps }) => (
          <Button
            text="Add server"
            icon={Plus}
            variant={variant}
            size={size}
            disabled={!canAddMore}
            {...getTriggerProps()}
          />
        )}
      </DropdownMenu>
    );

    if (serversError) {
      return (
        <InlineErrorState
          message="Couldn't load MCP servers"
          onRetry={serversError.onRetry}
          isRetrying={serversError.isRetrying}
        />
      );
    }
    if (addDisabledReason) {
      return (
        <DisabledActionTooltip label={addDisabledReason}>
          {picker}
        </DisabledActionTooltip>
      );
    }
    return picker;
  };

  const emptySearchMessage = "No servers or tools match your search.";

  const showToolbar =
    showSearch ||
    Boolean(description) ||
    Boolean(limitAccessHref) ||
    showToolbarAddControl;

  return (
    <div
      className={
        showSearch
          ? "flex h-full min-h-0 flex-1 flex-col gap-3"
          : "flex flex-col gap-2"
      }
    >
      {showToolbar ? (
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

          {limitAccessHref || showToolbarAddControl ? (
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
              {showToolbarAddControl
                ? renderServerPicker(
                    addButtonVariant,
                    showSearch ? "default" : "sm",
                    "bottom-end",
                  )
                : null}
            </div>
          ) : null}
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
          {isEmpty ? (
            <div className="flex flex-1 flex-col">
              <div className="text-muted-foreground bg-surface-sunken/40 grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_minmax(0,7.5rem)] items-center border-b px-4 py-2 text-xs">
                <span>Server</span>
                <span>Tools</span>
                <span>Selected</span>
              </div>
              <div className="flex flex-1 items-center justify-center py-6">
                <EmptyState size="md">
                  <div
                    aria-hidden="true"
                    className="mb-2 flex items-center justify-center -space-x-1.5"
                  >
                    {EMPTY_STATE_SERVER_BADGES.map(({ name, className }) => {
                      const Icon = getGatewayMcpServerIcon(name);
                      return (
                        <span
                          key={name}
                          className={`inline-flex size-8 items-center justify-center rounded-lg border ${className}`}
                        >
                          <Icon size="base" />
                        </span>
                      );
                    })}
                  </div>
                  <EmptyState.Title level="h3">
                    {canEdit ? "Add your first server" : "No servers yet"}
                  </EmptyState.Title>
                  <EmptyState.Description>
                    {canEdit
                      ? "Pick a server, then choose which of its tools this virtual server exposes."
                      : "This virtual server doesn't include any MCP servers yet."}
                  </EmptyState.Description>
                  {canEdit ? (
                    <EmptyState.Actions>
                      {renderServerPicker("primary", "default", "bottom")}
                    </EmptyState.Actions>
                  ) : null}
                </EmptyState>
              </div>
            </div>
          ) : (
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
              noResultsMessage={emptySearchMessage}
            />
          )}
        </TableCardContainer>
      </div>
    </div>
  );
}
