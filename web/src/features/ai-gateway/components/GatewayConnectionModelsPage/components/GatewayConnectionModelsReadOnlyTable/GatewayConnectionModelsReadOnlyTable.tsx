import { type ReactNode, useState } from "react";
import type { OrderByState } from "@langfuse/shared";

import {
  TableCard,
  type TableCardProps,
} from "@/src/components/TableCard/TableCard";
import type { PaginationBarState } from "@/src/components/design-system/PaginationBar/PaginationBar";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import { CopyModelIdButton } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/CopyModelIdButton/CopyModelIdButton";
import {
  GatewayModelAccessFilter,
  type GatewayModelAccessFilterValue,
} from "@/src/features/ai-gateway/components/GatewayModelAccessFilter/GatewayModelAccessFilter";
import { ModelAccessIndicator } from "@/src/features/ai-gateway/components/ModelAccessIndicator/ModelAccessIndicator";
import { filterGatewayModelsByApiFormat } from "@/src/features/ai-gateway/fns/filterGatewayModelsByApiFormat";
import { createGatewayRoutesTableColumn } from "@/src/features/ai-gateway/fns/createGatewayRoutesTableColumn";
import {
  type ApiFormat,
  getGatewayModelApiFormats,
} from "@/src/features/ai-gateway/fns/getGatewayModelApiFormats";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";
import type { GatewayApiFormat } from "@/src/features/ai-gateway/server/provider/registry";

const PAGE_SIZE_OPTIONS = [10, 20, 30, 40, 50];
const DEFAULT_PAGE_SIZE = 50;

type ReadOnlyModelRow = {
  id: string;
  connectionName: string;
  enabled: boolean;
  apiFormats: ApiFormat[];
};

const columns: LangfuseColumnDef<ReadOnlyModelRow>[] = [
  createTableColumn<ReadOnlyModelRow, string>({
    accessorFn: (row) => row.id,
    id: "name",
    header: "Model",
    size: 360,
    minSize: 180,
    enableSorting: true,
    loadingCell: <SkeletonText length={16} />,
    renderCell: (_id, { row }) => (
      <div className="ph-no-capture flex min-w-0 items-center gap-2">
        <span className="truncate" title={row.original.id}>
          {row.original.id}
        </span>
        <CopyModelIdButton
          connectionName={row.original.connectionName}
          modelId={row.original.id}
        />
      </div>
    ),
  }),
  createGatewayRoutesTableColumn<ReadOnlyModelRow>({ size: 220 }),
  createTableColumn<ReadOnlyModelRow, boolean>({
    accessorFn: (row) => row.enabled,
    id: "status",
    header: "Access",
    enableSorting: true,
    size: 90,
    minSize: 90,
    maxSize: 90,
    enableResizing: false,
    loadingCell: <SkeletonText length={6} />,
    renderCell: (_enabled, { row }) => (
      <ModelAccessIndicator
        available={row.original.enabled}
        modelId={row.original.id}
      />
    ),
  }),
];

export type GatewayConnectionModelsReadOnlyTableProps = {
  connectionName: string;
  provider: GatewayProvider;
  models: string[];
  /** The formats of the models the provider's catalog reports them for. */
  modelApiFormats?: Readonly<Record<string, GatewayApiFormat[]>>;
  enabledModels: ReadonlySet<string>;
  /** Rendered before the search field, e.g. the connection selector. */
  filters?: ReactNode;
};

/** A provider's models with their enabled state, for members who cannot change model access. */
export function GatewayConnectionModelsReadOnlyTable({
  connectionName,
  provider,
  models,
  modelApiFormats,
  enabledModels,
  filters,
}: GatewayConnectionModelsReadOnlyTableProps) {
  const [search, setSearch] = useState("");
  const [selectedApiFormats, setSelectedApiFormats] = useState<ApiFormat[]>([]);
  const [accessFilter, setAccessFilter] =
    useState<GatewayModelAccessFilterValue>("all");
  const [pagination, setPagination] = useState<PaginationBarState>({
    pageIndex: 0,
    pageSize: DEFAULT_PAGE_SIZE,
  });
  const [orderBy, setOrderBy] = useState<OrderByState>({
    column: "name",
    order: "ASC",
  });

  const normalizedSearch = search.trim().toLowerCase();
  const apiFormatFilter = filterGatewayModelsByApiFormat(
    models.map((id) => ({
      id,
      connectionName,
      enabled: enabledModels.has(id),
      apiFormats: getGatewayModelApiFormats(
        provider,
        id,
        modelApiFormats?.[id],
      ),
    })),
    selectedApiFormats,
  );
  const availableCount = apiFormatFilter.models.filter(
    (model) => model.enabled,
  ).length;
  const accessFilteredModels =
    accessFilter === "available"
      ? apiFormatFilter.models.filter((model) => model.enabled)
      : apiFormatFilter.models;
  const sortedModels = accessFilteredModels
    .filter((model) => model.id.toLowerCase().includes(normalizedSearch))
    .toSorted((left, right) => {
      const comparison =
        orderBy?.column === "status"
          ? Number(left.enabled) - Number(right.enabled)
          : left.id.localeCompare(right.id);
      return orderBy?.order === "DESC" ? -comparison : comparison;
    });
  const lastPageIndex = Math.max(
    0,
    Math.ceil(sortedModels.length / pagination.pageSize) - 1,
  );
  const visiblePageIndex = Math.min(pagination.pageIndex, lastPageIndex);
  const rows = sortedModels.slice(
    visiblePageIndex * pagination.pageSize,
    (visiblePageIndex + 1) * pagination.pageSize,
  );

  const handleSearchChange = (value: string) => {
    setSearch(value);
    setPagination((current) => ({ ...current, pageIndex: 0 }));
  };
  const handleApiFormatsChange = (value: string[]) => {
    const nextFormats = apiFormatFilter.available.filter((format) =>
      value.includes(format),
    );
    setSelectedApiFormats(nextFormats);
    setPagination((current) => ({ ...current, pageIndex: 0 }));
  };
  const handleAccessFilterChange = (value: GatewayModelAccessFilterValue) => {
    setAccessFilter(value);
    setPagination((current) => ({ ...current, pageIndex: 0 }));
  };
  const handlePaginationChange = (nextState: PaginationBarState) => {
    setPagination(nextState);
  };
  const handleOrderByChange = (nextOrderBy: OrderByState) => {
    setOrderBy(nextOrderBy);
    setPagination((current) => ({ ...current, pageIndex: 0 }));
  };

  const tableFilters: TableCardProps<ReadOnlyModelRow>["filters"] = [
    ...(filters
      ? [{ id: "connection", type: "custom" as const, content: filters }]
      : []),
    ...(apiFormatFilter.available.length > 1
      ? [
          {
            id: "apiFormats",
            type: "multi-select" as const,
            label: "API formats",
            placeholder: "All API formats",
            options: apiFormatFilter.available.map((format) => ({
              value: format,
              label: format,
            })),
            value: apiFormatFilter.active,
            onChange: handleApiFormatsChange,
          },
        ]
      : []),
    {
      id: "access",
      type: "custom" as const,
      content: (
        <GatewayModelAccessFilter
          value={accessFilter}
          availableCount={availableCount}
          onChange={handleAccessFilterChange}
        />
      ),
    },
  ];

  return (
    <TableCard
      tableName="gateway-connection-models-read-only"
      columns={columns}
      data={{ status: "success", data: rows }}
      orderBy={orderBy}
      setOrderBy={handleOrderByChange}
      search={{
        value: search,
        placeholder: "Search models",
        onChange: handleSearchChange,
      }}
      filters={tableFilters.length > 0 ? tableFilters : undefined}
      pagination={{
        mode: "offset",
        totalCount: sortedModels.length,
        state: {
          pageIndex: visiblePageIndex,
          pageSize: pagination.pageSize,
        },
        onChange: handlePaginationChange,
        pageSizeOptions: PAGE_SIZE_OPTIONS,
      }}
      noResultsMessage="No models match the current filters."
    />
  );
}
