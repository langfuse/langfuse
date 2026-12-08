import { type ReactNode, useMemo, useState } from "react";
import type { OrderByState } from "@langfuse/shared";

import {
  TableCard,
  type TableCardProps,
} from "@/src/components/TableCard/TableCard";
import { Banner } from "@/src/components/design-system/Banner/Banner";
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
import { GATEWAY_VIRTUAL_MODEL_NAMESPACE } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { createGatewayRoutesTableColumn } from "@/src/features/ai-gateway/fns/createGatewayRoutesTableColumn";
import { filterGatewayModelsByApiFormat } from "@/src/features/ai-gateway/fns/filterGatewayModelsByApiFormat";
import {
  type ApiFormat,
  formatGatewayApiFormatLabel,
} from "@/src/features/ai-gateway/fns/getGatewayModelApiFormats";
import { formatVirtualModelRoutingSummary } from "@/src/features/ai-gateway/fns/virtualModels/formatVirtualModelRoutingSummary";
import { formatVirtualModelTargetValue } from "@/src/features/ai-gateway/fns/virtualModels/formatVirtualModelTargetValue";
import { getVirtualModelTargetApiFormats } from "@/src/features/ai-gateway/fns/virtualModels/getVirtualModelTargetApiFormats";
import { intersectGatewayApiFormats } from "@/src/features/ai-gateway/fns/virtualModels/intersectGatewayApiFormats";
import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import { useGatewayPricedModels } from "@/src/features/ai-gateway/hooks/useGatewayPricedModels";
import type { GatewayApiFormat } from "@/src/features/ai-gateway/server/provider/registry";
import type { GatewayVirtualModelRow } from "@/src/features/ai-gateway/types/gatewayVirtualModel";
import type { RouterOutputs } from "@/src/utils/api";

const PAGE_SIZE_OPTIONS = [10, 20, 30, 40, 50];
const DEFAULT_PAGE_SIZE = 50;

type VirtualModelCatalogResult =
  RouterOutputs["aiGateway"]["refreshModels"][number];

type ReadOnlyVirtualModelRow = {
  id: string;
  slug: string;
  fullSlug: string;
  routingSummary: string;
  apiFormats: ApiFormat[];
  enabled: boolean;
};

const columns: LangfuseColumnDef<ReadOnlyVirtualModelRow>[] = [
  createTableColumn<ReadOnlyVirtualModelRow, string>({
    accessorFn: (row) => row.fullSlug,
    id: "name",
    header: "Model",
    size: 280,
    minSize: 180,
    enableSorting: true,
    loadingCell: <SkeletonText length={20} />,
    renderCell: (_slug, { row }) => (
      <div className="ph-no-capture flex min-w-0 items-center gap-2">
        <span
          className="truncate font-mono text-xs font-bold"
          title={row.original.fullSlug}
        >
          {row.original.fullSlug}
        </span>
        <CopyModelIdButton
          connectionName={GATEWAY_VIRTUAL_MODEL_NAMESPACE}
          modelId={row.original.slug}
        />
      </div>
    ),
  }),
  createTableColumn<ReadOnlyVirtualModelRow, string>({
    accessorFn: (row) => row.routingSummary,
    id: "routing",
    header: "Routing",
    size: 360,
    minSize: 200,
    enableResizing: false,
    loadingCell: <SkeletonText length={30} />,
    renderCell: (summary) => (
      <span
        className="ph-no-capture text-muted-foreground block truncate text-xs"
        title={summary ?? undefined}
      >
        {summary ?? ""}
      </span>
    ),
  }),
  createGatewayRoutesTableColumn<ReadOnlyVirtualModelRow>({ size: 200 }),
  createTableColumn<ReadOnlyVirtualModelRow, boolean>({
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
        modelId={row.original.fullSlug}
      />
    ),
  }),
];

export type VirtualModelsReadOnlyTableProps = {
  organizationId: string;
  virtualModels: readonly GatewayVirtualModelRow[];
  catalogResults?: readonly VirtualModelCatalogResult[];
  matchesModel?: (slug: string, options?: { isPriced?: boolean }) => boolean;
  needsPricing?: boolean;
  filters?: ReactNode;
};

/** Read-only view of virtual models inside the Models tab, showing exact `router:<slug>` IDs, routes, and viewer access. */
export function VirtualModelsReadOnlyTable({
  organizationId,
  virtualModels,
  catalogResults,
  matchesModel,
  needsPricing = false,
  filters,
}: VirtualModelsReadOnlyTableProps) {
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

  const reportedFormatsByTarget = useMemo(() => {
    const map = new Map<string, readonly GatewayApiFormat[]>();
    for (const result of catalogResults ?? []) {
      if (!result.success || !result.modelApiFormats) continue;
      for (const [model, formats] of Object.entries(result.modelApiFormats)) {
        map.set(
          formatVirtualModelTargetValue(result.connectionId, model),
          formats,
        );
      }
    }
    return map;
  }, [catalogResults]);

  const nonBilledTargetModels = useMemo(
    () =>
      needsPricing
        ? [
            ...new Set(
              virtualModels.flatMap((vm) =>
                vm.steps.flatMap((step) =>
                  step.targets
                    .filter(
                      (target) =>
                        target.provider !== null &&
                        !providerReportsBilledCost(target.provider),
                    )
                    .map((target) => target.model),
                ),
              ),
            ),
          ]
        : [],
    [needsPricing, virtualModels],
  );
  const pricingEnabled = needsPricing && nonBilledTargetModels.length > 0;
  const pricedModels = useGatewayPricedModels({
    organizationId,
    models: nonBilledTargetModels,
    enabled: pricingEnabled,
    silentErrorToast: true,
  });

  const normalizedSearch = search.trim().toLowerCase();
  const baseRows = useMemo<ReadOnlyVirtualModelRow[]>(
    () =>
      virtualModels.map((vm) => {
        const targets = vm.steps.flatMap((step) => step.targets);
        const targetFormatLists = targets.flatMap((target) => {
          if (!target.provider) return [];
          const reported = reportedFormatsByTarget.get(
            formatVirtualModelTargetValue(target.connectionId, target.model),
          );
          return [
            getVirtualModelTargetApiFormats(
              target.provider,
              target.model,
              reported,
            ),
          ];
        });
        const sharedFormats =
          intersectGatewayApiFormats(targetFormatLists) ?? [];
        const isPriced = targets.some(
          (target) =>
            (target.provider !== null &&
              providerReportsBilledCost(target.provider)) ||
            (pricedModels.pricedModels?.has(target.model) ?? false),
        );
        return {
          id: vm.id,
          slug: vm.slug,
          fullSlug: vm.fullSlug,
          routingSummary: formatVirtualModelRoutingSummary(vm.steps),
          apiFormats: sharedFormats.map(formatGatewayApiFormatLabel),
          enabled: matchesModel
            ? matchesModel(vm.fullSlug, needsPricing ? { isPriced } : undefined)
            : true,
        };
      }),
    [
      virtualModels,
      reportedFormatsByTarget,
      matchesModel,
      needsPricing,
      pricedModels.pricedModels,
    ],
  );

  const apiFormatFilter = filterGatewayModelsByApiFormat(
    baseRows,
    selectedApiFormats,
  );
  const accessFiltered =
    accessFilter === "available"
      ? apiFormatFilter.models.filter((model) => model.enabled)
      : apiFormatFilter.models;
  const sortedRows = accessFiltered
    .filter(
      (model) =>
        model.fullSlug.toLowerCase().includes(normalizedSearch) ||
        model.routingSummary.toLowerCase().includes(normalizedSearch),
    )
    .toSorted((left, right) => {
      const comparison =
        orderBy?.column === "status"
          ? Number(left.enabled) - Number(right.enabled)
          : left.fullSlug.localeCompare(right.fullSlug);
      return orderBy?.order === "DESC" ? -comparison : comparison;
    });

  const lastPageIndex = Math.max(
    0,
    Math.ceil(sortedRows.length / pagination.pageSize) - 1,
  );
  const visiblePageIndex = Math.min(pagination.pageIndex, lastPageIndex);
  const rows = sortedRows.slice(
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
  const handleOrderByChange = (nextOrderBy: OrderByState) => {
    setOrderBy(nextOrderBy);
    setPagination((current) => ({ ...current, pageIndex: 0 }));
  };

  const tableFilters: TableCardProps<ReadOnlyVirtualModelRow>["filters"] = [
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
          onChange={handleAccessFilterChange}
        />
      ),
    },
  ];

  if (pricingEnabled && pricedModels.isError) {
    return (
      <div className="flex flex-col gap-3">
        {filters}
        <Banner
          variant="error"
          title="Model pricing could not be loaded"
          actions={[
            {
              text: "Retry",
              onClick: () => {
                pricedModels.refetch();
              },
            },
          ]}
        >
          Retry to check which virtual models are available under your pricing
          policy.
        </Banner>
      </div>
    );
  }

  const tableData: TableCardProps<ReadOnlyVirtualModelRow>["data"] =
    pricingEnabled && pricedModels.isPending
      ? { status: "loading" }
      : { status: "success", data: rows };

  return (
    <TableCard
      tableName="gateway-virtual-models-read-only"
      height="fill"
      columns={columns}
      data={tableData}
      orderBy={orderBy}
      setOrderBy={handleOrderByChange}
      search={{
        value: search,
        placeholder: "Search virtual models",
        onChange: handleSearchChange,
      }}
      filters={tableFilters.length > 0 ? tableFilters : undefined}
      pagination={{
        mode: "offset",
        totalCount: sortedRows.length,
        state: {
          pageIndex: visiblePageIndex,
          pageSize: pagination.pageSize,
        },
        onChange: setPagination,
        pageSizeOptions: PAGE_SIZE_OPTIONS,
      }}
      noResultsMessage="No virtual models match the current filters."
    />
  );
}
