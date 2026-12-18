import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, RefreshCw } from "@langfuse/icons";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import {
  PaginationBar,
  type PaginationBarState,
} from "@/src/components/design-system/PaginationBar/PaginationBar";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import {
  Table,
  type AsyncTableData,
} from "@/src/components/design-system/table/Table";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import { EmptyValue } from "@/src/components/design-system/table/components/EmptyValue/EmptyValue";
import { TableCardContainer } from "@/src/components/layouts/TableCardContainer";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import {
  filterGatewayMcpTools,
  type GatewayMcpToolTypeFilter,
} from "@/src/features/ai-gateway/fns/filterGatewayMcpTools";
import type {
  GatewayMcpTool,
  GatewayMcpToolType,
} from "@/src/features/ai-gateway/types/gatewayMcpTool";
import { GatewayMcpToolDetailDialog } from "./components/GatewayMcpToolDetailDialog/GatewayMcpToolDetailDialog";
import { GatewayMcpToolTypeBadge } from "./components/GatewayMcpToolTypeBadge/GatewayMcpToolTypeBadge";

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

export type GatewayMcpServerToolsTabProps = {
  isLoading: boolean;
  tools: readonly GatewayMcpTool[];
  error: string | null;
  isToolsCapabilityDisabled: boolean;
  canManage: boolean;
  accessPoliciesHref?: string;
  requiredAuthMode?: "oauth" | "api_key" | null;
  isRefreshing: boolean;
  onRefresh: () => void;
};

export function GatewayMcpServerToolsTab({
  isLoading,
  tools,
  error,
  isToolsCapabilityDisabled,
  canManage,
  accessPoliciesHref,
  requiredAuthMode = null,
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

  const disabledRefreshLabel = getDisabledRefreshLabel(requiredAuthMode);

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
          {accessPoliciesHref !== undefined ? (
            <Button
              variant="outline"
              icon={ArrowUpRight}
              text="Limit access"
              href={accessPoliciesHref}
            />
          ) : null}
          {canManage && requiredAuthMode === null ? (
            <Button
              variant="outline"
              icon={RefreshCw}
              text="Refresh"
              loading={isRefreshing}
              onClick={onRefresh}
            />
          ) : (
            <DisabledActionTooltip label={disabledRefreshLabel}>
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
          requiredAuthMode={requiredAuthMode}
          isRefreshing={isRefreshing}
          onRefresh={onRefresh}
        />
      ) : (
        <DialogController<GatewayMcpTool>
          renderDialog={({ state }) => (
            <GatewayMcpToolDetailDialog tool={state} />
          )}
        >
          {({ openDialog }) => (
            <ToolsTableSection
              data={tableData}
              showPagination={!showLoading && filteredTools.length > 0}
              totalCount={filteredTools.length}
              pageIndex={visiblePageIndex}
              pageSize={pagination.pageSize}
              onPaginationChange={handlePaginationChange}
              onSelectTool={openDialog}
            />
          )}
        </DialogController>
      )}
    </div>
  );
}

type ToolsTableSectionProps = {
  data: AsyncTableData<GatewayMcpTool[]>;
  showPagination: boolean;
  totalCount: number;
  pageIndex: number;
  pageSize: number;
  onPaginationChange: (nextState: PaginationBarState) => void;
  onSelectTool: (tool: GatewayMcpTool) => void;
};

function ToolsTableSection({
  data,
  showPagination,
  totalCount,
  pageIndex,
  pageSize,
  onPaginationChange,
  onSelectTool,
}: ToolsTableSectionProps) {
  const columns = useMemo(() => buildToolColumns(onSelectTool), [onSelectTool]);

  return (
    <div className="ph-no-capture flex min-h-64 flex-1 flex-col">
      <TableCardContainer height="fill">
        <Table
          tableName="gateway-mcp-tools"
          columns={columns}
          data={data}
          onRowClick={onSelectTool}
          noResultsMessage="No tools match the current filters."
        />
        {showPagination ? (
          <PaginationBar
            mode="offset"
            totalCount={totalCount}
            state={{
              pageIndex,
              pageSize,
            }}
            onChange={onPaginationChange}
            pageSizeOptions={PAGE_SIZE_OPTIONS}
          />
        ) : null}
      </TableCardContainer>
    </div>
  );
}

type ToolsEmptyStateProps = {
  error: string | null;
  canManage: boolean;
  requiredAuthMode: "oauth" | "api_key" | null;
  isRefreshing: boolean;
  onRefresh: () => void;
};

function ToolsEmptyState({
  error,
  canManage,
  requiredAuthMode,
  isRefreshing,
  onRefresh,
}: ToolsEmptyStateProps) {
  if (requiredAuthMode !== null) {
    return (
      <div className="flex flex-col items-center justify-center gap-1 rounded-lg border px-6 py-12 text-center">
        <p className="text-foreground text-sm font-bold">
          Authentication required
        </p>
        <p className="text-muted-foreground max-w-md text-sm">
          {requiredAuthMode === "oauth"
            ? "Sign in with OAuth to view and refresh tools from this MCP server."
            : "Add your API key to view and refresh tools from this MCP server."}
        </p>
      </div>
    );
  }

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

type ToolDescriptionCellProps = {
  description: string;
  onReadMore: () => void;
};

function ToolDescriptionCell({
  description,
  onReadMore,
}: ToolDescriptionCellProps) {
  const textRef = useRef<HTMLParagraphElement | null>(null);
  const [isTruncated, setIsTruncated] = useState(false);

  useEffect(() => {
    const element = textRef.current;
    if (!element) return;

    const measure = () => {
      setIsTruncated(element.scrollHeight > element.clientHeight + 1);
    };

    measure();

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [description]);

  return (
    <div className="flex flex-col items-start gap-0.5 py-1.5">
      <p
        ref={textRef}
        className="text-muted-foreground line-clamp-2 text-xs whitespace-normal"
      >
        {description}
      </p>
      {isTruncated ? (
        <InlineButton text="Read more" onClick={onReadMore} />
      ) : null}
    </div>
  );
}

function buildToolColumns(
  onSelectTool: (tool: GatewayMcpTool) => void,
): LangfuseColumnDef<GatewayMcpTool>[] {
  return [
    createTextTableColumn<GatewayMcpTool, string>({
      accessorFn: (row) => row.name,
      id: "tool",
      header: "Tool",
      size: 260,
      minSize: 180,
      enableResizing: false,
      trailingAction: { type: "copy-to-clipboard" },
    }),
    createTableColumn<GatewayMcpTool, string | null>({
      accessorFn: (row) => row.description,
      id: "description",
      header: "Description",
      size: 520,
      minSize: 240,
      enableResizing: false,
      loadingCell: <SkeletonText length={36} />,
      renderCell: (description, { row }) => {
        if (!description || description.trim().length === 0) {
          return <EmptyValue />;
        }
        return (
          <ToolDescriptionCell
            description={description}
            onReadMore={() => onSelectTool(row.original)}
          />
        );
      },
    }),
    createTableColumn<GatewayMcpTool, GatewayMcpToolType>({
      accessorFn: (row) => row.type,
      id: "type",
      header: "Type",
      size: 140,
      minSize: 110,
      enableResizing: false,
      loadingCell: <SkeletonText length={10} />,
      renderCell: (_type, { row }) =>
        row.original.type === "unspecified" ? (
          <EmptyValue />
        ) : (
          <GatewayMcpToolTypeBadge type={row.original.type} />
        ),
    }),
  ];
}

function getDisabledRefreshLabel(
  requiredAuthMode: "oauth" | "api_key" | null,
): string {
  if (requiredAuthMode === "oauth") {
    return "Sign in with OAuth first to refresh the tool catalog.";
  }
  if (requiredAuthMode === "api_key") {
    return "Add your API key first to refresh the tool catalog.";
  }
  return "Only organization admins can refresh the tool catalog.";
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
