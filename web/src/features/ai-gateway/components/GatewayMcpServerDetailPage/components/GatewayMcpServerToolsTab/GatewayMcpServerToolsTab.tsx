import { useState } from "react";
import { Check, Copy, RefreshCw } from "@langfuse/icons";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import {
  PaginationBar,
  type PaginationBarState,
} from "@/src/components/design-system/PaginationBar/PaginationBar";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import {
  Table,
  type AsyncTableData,
} from "@/src/components/design-system/table/Table";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import { EmptyValue } from "@/src/components/design-system/table/components/EmptyValue/EmptyValue";
import { TableCardContainer } from "@/src/components/layouts/TableCardContainer";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import {
  filterGatewayMcpTools,
  type GatewayMcpToolTypeFilter,
} from "@/src/features/ai-gateway/fns/filterGatewayMcpTools";
import { formatGatewayMcpSyncedAt } from "@/src/features/ai-gateway/fns/formatGatewayMcpSyncedAt";
import type {
  GatewayMcpTool,
  GatewayMcpToolParameter,
  GatewayMcpToolType,
} from "@/src/features/ai-gateway/types/gatewayMcpTool";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard";

const PAGE_SIZE_OPTIONS = [10, 25, 50];
const DEFAULT_PAGE_SIZE = 25;

const CORE_TYPE_FILTERS: ReadonlyArray<{
  value: GatewayMcpToolTypeFilter;
  label: string;
}> = [
  { value: "all", label: "All" },
  { value: "read_only", label: "Read-only" },
  { value: "write", label: "Write" },
  { value: "destructive", label: "Destructive" },
];

const COLUMNS: LangfuseColumnDef<GatewayMcpTool>[] = [
  createTableColumn<GatewayMcpTool, string>({
    accessorFn: (row) => row.name,
    id: "tool",
    header: "Tool",
    size: 260,
    minSize: 180,
    enableResizing: false,
    loadingCell: <SkeletonText length={20} />,
    renderCell: (_name, { row }) => (
      <div className="ph-no-capture flex min-w-0 items-center gap-1.5">
        <span
          className="text-foreground truncate font-mono text-xs font-bold"
          title={row.original.name}
        >
          {row.original.name}
        </span>
        <CopyToolNameButton toolName={row.original.name} />
      </div>
    ),
  }),
  createTableColumn<GatewayMcpTool, string | null>({
    accessorFn: (row) => row.description,
    id: "description",
    header: "Description",
    size: 360,
    minSize: 200,
    enableResizing: false,
    loadingCell: <SkeletonText length={36} />,
    renderCell: (description) => {
      if (!description || description.trim().length === 0) {
        return <EmptyValue />;
      }
      return (
        <span className="ph-no-capture text-muted-foreground text-xs whitespace-normal">
          {description}
        </span>
      );
    },
  }),
  createTableColumn<GatewayMcpTool, GatewayMcpToolType>({
    accessorFn: (row) => row.type,
    id: "type",
    header: "Type",
    size: 120,
    minSize: 100,
    enableResizing: false,
    loadingCell: <SkeletonText length={10} />,
    renderCell: (type) => <ToolTypeBadge type={type} />,
  }),
  createTableColumn<GatewayMcpTool, GatewayMcpToolParameter[]>({
    accessorFn: (row) => row.parameters,
    id: "parameters",
    header: "Parameters",
    size: 280,
    minSize: 180,
    enableResizing: false,
    loadingCell: <SkeletonText length={24} />,
    renderCell: (parameters) => {
      if (!parameters || parameters.length === 0) {
        return <EmptyValue />;
      }
      return (
        <div className="ph-no-capture flex flex-wrap gap-1">
          {parameters.map((parameter) => (
            <Badge
              key={parameter.name}
              color="outline"
              size="sm"
              text={parameter.required ? `${parameter.name}*` : parameter.name}
            />
          ))}
        </div>
      );
    },
  }),
];

export type GatewayMcpServerToolsTabProps = {
  isLoading: boolean;
  tools: readonly GatewayMcpTool[];
  syncedAt: string | null;
  error: string | null;
  isToolsCapabilityDisabled: boolean;
  canManage: boolean;
  isRefreshing: boolean;
  onRefresh: () => void;
};

export function GatewayMcpServerToolsTab({
  isLoading,
  tools,
  syncedAt,
  error,
  isToolsCapabilityDisabled,
  canManage,
  isRefreshing,
  onRefresh,
}: GatewayMcpServerToolsTabProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<GatewayMcpToolTypeFilter>("all");
  const [pagination, setPagination] = useState<PaginationBarState>({
    pageIndex: 0,
    pageSize: DEFAULT_PAGE_SIZE,
  });

  const { counts } = filterGatewayMcpTools(tools, {
    searchQuery: "",
    typeFilter: "all",
  });
  const effectiveTypeFilter =
    typeFilter === "unspecified" && counts.unspecified === 0
      ? "all"
      : typeFilter;
  const { filteredTools } = filterGatewayMcpTools(tools, {
    searchQuery,
    typeFilter: effectiveTypeFilter,
  });

  const lastPageIndex = Math.max(
    0,
    Math.ceil(filteredTools.length / pagination.pageSize) - 1,
  );
  const visiblePageIndex = Math.min(pagination.pageIndex, lastPageIndex);
  const pageRows = filteredTools.slice(
    visiblePageIndex * pagination.pageSize,
    (visiblePageIndex + 1) * pagination.pageSize,
  );

  const syncedLabel = formatGatewayMcpSyncedAt(syncedAt);
  const showLoading = isLoading || (isRefreshing && tools.length === 0);
  const showRefreshErrorBanner =
    !showLoading && error !== null && tools.length > 0;
  const showEmptyState = !showLoading && tools.length === 0;
  const typeFilterOptions =
    counts.unspecified > 0
      ? [
          ...CORE_TYPE_FILTERS,
          { value: "unspecified" as const, label: "Unspecified" },
        ]
      : CORE_TYPE_FILTERS;

  const tableData: AsyncTableData<GatewayMcpTool[]> = showLoading
    ? { status: "loading" }
    : { status: "success", data: pageRows };

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    setPagination((current) => ({ ...current, pageIndex: 0 }));
  };

  const handleTypeFilterChange = (value: string) => {
    if (isToolTypeFilter(value)) {
      setTypeFilter(value);
      setPagination((current) => ({ ...current, pageIndex: 0 }));
    }
  };

  const handlePaginationChange = (nextState: PaginationBarState) => {
    setPagination(nextState);
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-3 p-4">
      {isToolsCapabilityDisabled ? (
        <Banner variant="info" title="Tools capability is disabled">
          The Tools capability is currently turned off in Settings, so clients
          cannot list or call tools on this server.
        </Banner>
      ) : null}

      {showRefreshErrorBanner ? (
        <Banner variant="warning" title="Could not refresh tools">
          <span className="ph-no-capture">{error}</span>
        </Banner>
      ) : null}

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <div className="w-full max-w-sm min-w-48">
            <SearchInput
              value={searchQuery}
              placeholder="Search tools"
              aria-label="Search tools"
              onChange={handleSearchChange}
              onSubmit={handleSearchChange}
            />
          </div>
          <div className="overflow-x-auto">
            <Tabs
              value={effectiveTypeFilter}
              onValueChange={handleTypeFilterChange}
            >
              <Tabs.List
                variant="inset"
                size="md"
                aria-label="Filter by tool type"
              >
                {typeFilterOptions.map((option) => (
                  <Tabs.Trigger
                    key={option.value}
                    value={option.value}
                    label={option.label}
                    count={showLoading ? undefined : counts[option.value]}
                  />
                ))}
              </Tabs.List>
            </Tabs>
          </div>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-2">
          {syncedLabel ? (
            <span className="text-muted-foreground text-xs whitespace-nowrap">
              {syncedLabel}
            </span>
          ) : null}
          {canManage ? (
            <Button
              variant="outline"
              icon={RefreshCw}
              text="Refresh"
              loading={isRefreshing}
              onClick={onRefresh}
            />
          ) : (
            <DisabledActionTooltip label="Only organization admins can refresh the tool catalog.">
              <Button
                variant="outline"
                icon={RefreshCw}
                text="Refresh"
                disabled
              />
            </DisabledActionTooltip>
          )}
        </div>
      </div>

      {showEmptyState ? (
        <ToolsEmptyState
          error={error}
          canManage={canManage}
          isRefreshing={isRefreshing}
          onRefresh={onRefresh}
        />
      ) : (
        <div className="flex min-h-64 flex-1 flex-col">
          <TableCardContainer height="fill">
            <Table
              tableName="gateway-mcp-tools"
              columns={COLUMNS}
              data={tableData}
              noResultsMessage="No tools match the current filters."
            />
            {!showLoading && filteredTools.length > 0 ? (
              <PaginationBar
                mode="offset"
                totalCount={filteredTools.length}
                state={{
                  pageIndex: visiblePageIndex,
                  pageSize: pagination.pageSize,
                }}
                onChange={handlePaginationChange}
                pageSizeOptions={PAGE_SIZE_OPTIONS}
              />
            ) : null}
          </TableCardContainer>
        </div>
      )}
    </div>
  );
}

type ToolsEmptyStateProps = {
  error: string | null;
  canManage: boolean;
  isRefreshing: boolean;
  onRefresh: () => void;
};

function ToolsEmptyState({
  error,
  canManage,
  isRefreshing,
  onRefresh,
}: ToolsEmptyStateProps) {
  if (error !== null) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-lg border px-6 py-12 text-center">
        <p className="text-foreground text-sm font-bold">
          Could not load tools
        </p>
        <p className="ph-no-capture text-muted-foreground max-w-md text-sm">
          {error}
        </p>
        {canManage ? (
          <Button
            variant="outline"
            icon={RefreshCw}
            text="Refresh"
            loading={isRefreshing}
            onClick={onRefresh}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center gap-1 rounded-lg border px-6 py-12 text-center">
      <p className="text-foreground text-sm font-bold">No tools found</p>
      <p className="text-muted-foreground text-sm">
        This MCP server doesn&apos;t expose any tools.
      </p>
    </div>
  );
}

function CopyToolNameButton({ toolName }: { toolName: string }) {
  const { copy, isCopied } = useCopyToClipboard();

  const handleCopy = async () => {
    try {
      await copy(toolName);
    } catch {
      // Clipboard writes can be rejected when the browser denies permission.
    }
  };

  return (
    <Tooltip label={isCopied ? "Copied" : "Copy tool name"}>
      {({ getTriggerProps }) => (
        <IconButton
          {...getTriggerProps()}
          icon={isCopied ? Check : Copy}
          label={isCopied ? `Copied ${toolName}` : `Copy ${toolName}`}
          variant="toolbar"
          size="xs"
          onClick={handleCopy}
        />
      )}
    </Tooltip>
  );
}

function ToolTypeBadge({ type }: { type?: GatewayMcpToolType | null }) {
  switch (type) {
    case "read_only":
      return <Badge color="filled" size="md" text="Read-only" />;
    case "write":
      return <Badge color="warning" size="md" text="Write" />;
    case "destructive":
      return <Badge color="error" size="md" text="Destructive" />;
    case "unspecified":
    case null:
    case undefined:
      return <EmptyValue />;
  }
}

function isToolTypeFilter(value: string): value is GatewayMcpToolTypeFilter {
  return (
    value === "all" ||
    value === "read_only" ||
    value === "write" ||
    value === "destructive" ||
    value === "unspecified"
  );
}
