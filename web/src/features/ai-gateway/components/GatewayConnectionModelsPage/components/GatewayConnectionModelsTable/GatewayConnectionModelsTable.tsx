import { memo, type ReactNode, useMemo, useState } from "react";
import { Plus, Trash2, TriangleAlert } from "@langfuse/icons";
import type { OrderByState } from "@langfuse/shared";
import { useStore } from "zustand";

import {
  TableCard,
  type TableCardProps,
} from "@/src/components/TableCard/TableCard";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import type { PaginationBarState } from "@/src/components/design-system/PaginationBar/PaginationBar";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { createTableSelectionStore } from "@/src/components/table/table-selection-store";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import { TableSelectionManager } from "@/src/features/table/components/TableSelectionManager";
import type { GatewayCustomModel } from "@/src/features/ai-gateway/fns/parseGatewayCustomModels";
import { createGatewayRoutesTableColumn } from "@/src/features/ai-gateway/fns/createGatewayRoutesTableColumn";
import { filterGatewayModelsByApiFormat } from "@/src/features/ai-gateway/fns/filterGatewayModelsByApiFormat";
import { getGatewayModelPrice } from "@/src/features/ai-gateway/fns/getGatewayModelPrice";
import {
  type ApiFormat,
  getGatewayModelApiFormats,
} from "@/src/features/ai-gateway/fns/getGatewayModelApiFormats";
import type {
  GatewayModelPriceFilter,
  GatewayModelPrices,
} from "@/src/features/ai-gateway/types/gatewayModelPrice";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";
import { CopyModelIdButton } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/CopyModelIdButton/CopyModelIdButton";
import { ModelPriceTooltip } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/GatewayConnectionModelsTable/components/ModelPriceTooltip/ModelPriceTooltip";
import { PriceFilter } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/GatewayConnectionModelsTable/components/PriceFilter/PriceFilter";
import { ProviderReportedPriceTag } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/GatewayConnectionModelsTable/components/ProviderReportedPriceTag/ProviderReportedPriceTag";
import { UnpricedModelsBanner } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/GatewayConnectionModelsTable/components/UnpricedModelsBanner/UnpricedModelsBanner";
import { isGatewayModelEnabled } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/fns/isGatewayModelEnabled";
import type { GatewayModelAccessStore } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/types/gatewayModelAccessStore";
import {
  GatewayConnectionModelsSelectionBar,
  type GatewayConnectionModelsSelectionBarProps,
} from "./components/GatewayConnectionModelsSelectionBar";
import { ModelEnabledSwitch } from "./components/ModelEnabledSwitch";
import type { GatewayConnectionModelRow } from "./types/gatewayConnectionModelRow";
import type { GatewayApiFormat } from "@/src/features/ai-gateway/server/provider/registry";

const PAGE_SIZE_OPTIONS = [10, 20, 30, 40, 50];
const DEFAULT_PAGE_SIZE = 50;

function GatewayConnectionModelNameCell({
  connectionName,
  modelId,
  custom,
  isSaving,
  onRemove,
}: {
  connectionName: string;
  modelId: string;
  custom: boolean;
  isSaving: boolean;
  onRemove: (model: string) => void;
}) {
  function handleRemove() {
    onRemove(modelId);
  }

  return (
    <div className="ph-no-capture flex min-w-0 items-center gap-2">
      <span className="truncate" title={modelId}>
        {modelId}
      </span>
      {custom ? <Badge text="Custom" color="blue" size="sm" /> : null}
      <CopyModelIdButton connectionName={connectionName} modelId={modelId} />
      {custom ? (
        <Tooltip label="Remove custom model">
          {({ getTriggerProps }) => (
            <IconButton
              {...getTriggerProps()}
              icon={Trash2}
              label={`Remove ${modelId}`}
              size="xs"
              disabled={isSaving}
              onClick={handleRemove}
            />
          )}
        </Tooltip>
      ) : null}
    </div>
  );
}

type GatewayTableModelPrices =
  | GatewayModelPrices
  | "loading"
  | "provider-reported";

function GatewayConnectionModelPriceCell({
  modelId,
  provider,
  modelPrices,
  onSetPrice,
}: {
  modelId: string;
  provider: GatewayProvider;
  modelPrices: GatewayTableModelPrices;
  onSetPrice?: (model: string) => void;
}) {
  if (modelPrices === "loading") {
    return <SkeletonText length={12} />;
  }

  if (modelPrices === "provider-reported") {
    return <ProviderReportedPriceTag provider={provider} />;
  }

  const matched = getGatewayModelPrice(modelPrices, modelId);
  if (matched !== undefined) {
    return <ModelPriceTooltip prices={matched.prices} />;
  }

  function handleSetPrice() {
    onSetPrice?.(modelId);
  }

  if (onSetPrice) {
    return (
      <Button
        variant="outline"
        size="sm"
        icon={Plus}
        text="Add price"
        onClick={handleSetPrice}
      />
    );
  }

  return <Badge color="warning" leadingIcon={TriangleAlert} text="No price" />;
}

function GatewayConnectionModelEnabledCell({
  modelId,
  modelAccessStore,
  onToggle,
}: {
  modelId: string;
  modelAccessStore: GatewayModelAccessStore;
  onToggle: (model: string, enabled: boolean) => void;
}) {
  const enabled = useStore(modelAccessStore, (state) =>
    isGatewayModelEnabled(state, modelId),
  );

  return (
    <ModelEnabledSwitch model={modelId} enabled={enabled} onToggle={onToggle} />
  );
}

function PriceColumnHeader({
  isProviderReported,
}: {
  isProviderReported: boolean;
}) {
  if (isProviderReported) return <span>Price</span>;

  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span>Price</span>
      <span className="text-muted-foreground text-xs font-normal">
        per 1M in / out
      </span>
    </span>
  );
}

function createGatewayConnectionModelsColumns({
  connectionName,
  provider,
  isSaving,
  modelAccessStore,
  modelPrices,
  selectActionColumn,
  toggleModel,
  removeCustomModel,
  onSetPrice,
}: {
  connectionName: string;
  provider: GatewayProvider;
  isSaving: boolean;
  modelAccessStore: GatewayModelAccessStore;
  modelPrices?: GatewayTableModelPrices;
  selectActionColumn: LangfuseColumnDef<GatewayConnectionModelRow>;
  toggleModel: (model: string, enabled: boolean) => void;
  removeCustomModel: (model: string) => void;
  onSetPrice?: (model: string) => void;
}): LangfuseColumnDef<GatewayConnectionModelRow>[] {
  return [
    {
      ...selectActionColumn,
      size: 32,
      minSize: 32,
      maxSize: 32,
      enableResizing: false,
    },
    createTableColumn<GatewayConnectionModelRow, string>({
      accessorFn: (row) => row.id,
      id: "name",
      header: "Model",
      size: 360,
      minSize: 180,
      enableSorting: true,
      loadingCell: <SkeletonText length={16} />,
      renderCell: (_id, { row }) => (
        <GatewayConnectionModelNameCell
          connectionName={connectionName}
          modelId={row.original.id}
          custom={row.original.custom}
          isSaving={isSaving}
          onRemove={removeCustomModel}
        />
      ),
    }),
    createGatewayRoutesTableColumn<GatewayConnectionModelRow>({
      size: 220,
    }),
    ...(modelPrices !== undefined
      ? [
          createTableColumn<GatewayConnectionModelRow, string>({
            accessorFn: (row) => row.id,
            id: "price",
            header: () => (
              <PriceColumnHeader
                isProviderReported={modelPrices === "provider-reported"}
              />
            ),
            size: 210,
            minSize: 185,
            enableSorting: false,
            loadingCell: <SkeletonText length={12} />,
            renderCell: (_id, { row }) => (
              <GatewayConnectionModelPriceCell
                modelId={row.original.id}
                provider={provider}
                modelPrices={modelPrices}
                onSetPrice={onSetPrice}
              />
            ),
          }),
        ]
      : []),
    createTableColumn<GatewayConnectionModelRow, string>({
      accessorFn: (row) => row.id,
      id: "status",
      header: "Enabled",
      enableSorting: true,
      size: 90,
      minSize: 90,
      maxSize: 90,
      enableResizing: false,
      loadingCell: <SkeletonText length={6} />,
      renderCell: (_id, { row }) => (
        <GatewayConnectionModelEnabledCell
          modelId={row.original.id}
          modelAccessStore={modelAccessStore}
          onToggle={toggleModel}
        />
      ),
    }),
  ];
}

export type GatewayConnectionModelsTableProps = {
  connectionName: string;
  provider: GatewayProvider;
  models: string[];
  /** The formats of the models the provider's catalog reports them for. */
  modelApiFormats?: Readonly<Record<string, GatewayApiFormat[]>>;
  /** Organization-level prices per model ID, `"loading"`, `"provider-reported"`, or omitted when unavailable. */
  modelPrices?: GatewayTableModelPrices;
  priceFilter?: GatewayModelPriceFilter;
  onPriceFilterChange?: (filter: GatewayModelPriceFilter) => void;
  onSetModelPrice?: (modelId: string) => void;
  customModels: GatewayCustomModel[];
  modelAccessStore: GatewayModelAccessStore;
  isSaving: boolean;
  /** Rendered before the search field, e.g. the connection selector. */
  filters?: ReactNode;
  /** Extra toolbar actions, e.g. adding a custom model or refreshing the catalog. */
  toolbarActions?: TableCardProps<GatewayConnectionModelRow>["toolbarActions"];
  onToggleModel: (model: string, enabled: boolean) => void;
  onRemoveCustomModel: (model: string) => void;
  onSetModelsEnabled: GatewayConnectionModelsSelectionBarProps["onSetEnabled"];
};

/**
 * Memoized with stable props so a model toggle re-renders only its own
 * switch; each enabled cell reads its value from `modelAccessStore`.
 */
export const GatewayConnectionModelsTable = memo(
  function GatewayConnectionModelsTable({
    connectionName,
    provider,
    models,
    modelApiFormats,
    modelPrices,
    priceFilter = "all",
    onPriceFilterChange,
    onSetModelPrice,
    customModels,
    modelAccessStore,
    isSaving,
    filters,
    toolbarActions,
    onToggleModel,
    onRemoveCustomModel,
    onSetModelsEnabled,
  }: GatewayConnectionModelsTableProps) {
    const [search, setSearch] = useState("");
    const [selectedApiFormats, setSelectedApiFormats] = useState<ApiFormat[]>(
      [],
    );
    const [pagination, setPagination] = useState<PaginationBarState>({
      pageIndex: 0,
      pageSize: DEFAULT_PAGE_SIZE,
    });
    const [orderBy, setOrderBy] = useState<OrderByState>({
      column: "name",
      order: "ASC",
    });
    const [selectionStore] = useState(() => createTableSelectionStore());
    const rowSelection = useStore(
      selectionStore,
      (state) => state.rowSelection,
    );
    const selectAll = useStore(selectionStore, (state) => state.selectAll);
    const selectionActions = selectionStore.getState().actions;
    const { selectActionColumn } =
      TableSelectionManager<GatewayConnectionModelRow>({
        projectId: "",
        tableName: "gateway-connection-models",
        setSelectedRows: selectionActions.setRowSelection,
        setSelectAll: selectionActions.setSelectAll,
        selectionStore,
      });
    const columns = useMemo(
      () =>
        createGatewayConnectionModelsColumns({
          connectionName,
          provider,
          isSaving,
          modelAccessStore,
          modelPrices,
          selectActionColumn,
          toggleModel: onToggleModel,
          removeCustomModel: onRemoveCustomModel,
          onSetPrice: onSetModelPrice,
        }),
      [
        connectionName,
        provider,
        isSaving,
        modelAccessStore,
        modelPrices,
        selectActionColumn,
        onToggleModel,
        onRemoveCustomModel,
        onSetModelPrice,
      ],
    );
    // Only subscribe to toggles while sorting by status, where they move rows.
    const statusSortState = useStore(modelAccessStore, (state) =>
      orderBy?.column === "status" ? state : null,
    );
    const normalizedSearch = search.trim().toLowerCase();
    const customModelIds = new Set(customModels.map(({ id }) => id));
    const apiFormatFilter = filterGatewayModelsByApiFormat(
      models.map((id) => ({
        id,
        custom: customModelIds.has(id),
        apiFormats: getGatewayModelApiFormats(
          provider,
          id,
          modelApiFormats?.[id],
        ),
      })),
      selectedApiFormats,
    );
    const resolvedPrices =
      modelPrices !== undefined &&
      modelPrices !== "loading" &&
      modelPrices !== "provider-reported"
        ? modelPrices
        : undefined;
    const unpricedModelIds = resolvedPrices
      ? apiFormatFilter.models
          .filter(
            (model) =>
              getGatewayModelPrice(resolvedPrices, model.id) === undefined,
          )
          .map((model) => model.id)
      : [];
    const unpricedCount = unpricedModelIds.length;
    const enabledUnpricedCount = useStore(modelAccessStore, (state) => {
      let count = 0;
      for (const modelId of unpricedModelIds) {
        if (isGatewayModelEnabled(state, modelId)) count++;
      }
      return count;
    });
    const priceFilteredModels =
      priceFilter === "unpriced" && resolvedPrices
        ? apiFormatFilter.models.filter(
            (model) =>
              getGatewayModelPrice(resolvedPrices, model.id) === undefined,
          )
        : apiFormatFilter.models;
    const filteredModels = priceFilteredModels.filter((model) =>
      model.id.toLowerCase().includes(normalizedSearch),
    );
    const sortedModels = filteredModels.toSorted((left, right) => {
      const comparison = statusSortState
        ? Number(isGatewayModelEnabled(statusSortState, left.id)) -
          Number(isGatewayModelEnabled(statusSortState, right.id))
        : left.id.localeCompare(right.id);
      return orderBy?.order === "DESC" ? -comparison : comparison;
    });
    const filteredModelIds = filteredModels.map((model) => model.id);
    const lastPageIndex = Math.max(
      0,
      Math.ceil(sortedModels.length / pagination.pageSize) - 1,
    );
    const visiblePageIndex = Math.min(pagination.pageIndex, lastPageIndex);
    const rows = sortedModels.slice(
      visiblePageIndex * pagination.pageSize,
      (visiblePageIndex + 1) * pagination.pageSize,
    );
    const selectedPageRowIds = rows
      .map((model) => model.id)
      .filter((id) => rowSelection[id]);

    const handleSearchChange = (value: string) => {
      setSearch(value);
      setPagination((current) => ({ ...current, pageIndex: 0 }));
      selectionActions.clearSelection();
    };
    const handleApiFormatsChange = (value: string[]) => {
      const nextFormats = apiFormatFilter.available.filter((format) =>
        value.includes(format),
      );
      setSelectedApiFormats(nextFormats);
      setPagination((current) => ({ ...current, pageIndex: 0 }));
      selectionActions.clearSelection();
    };
    const handlePriceFilterChange = (value: GatewayModelPriceFilter) => {
      onPriceFilterChange?.(value);
      setPagination((current) => ({ ...current, pageIndex: 0 }));
      selectionActions.clearSelection();
    };
    const showUnpricedBanner =
      resolvedPrices !== undefined && enabledUnpricedCount > 0;
    const handlePaginationChange = (nextState: PaginationBarState) => {
      setPagination(nextState);
    };
    const handleOrderByChange = (nextOrderBy: OrderByState) => {
      setOrderBy(nextOrderBy);
      setPagination((current) => ({ ...current, pageIndex: 0 }));
    };

    const showPriceFilter =
      resolvedPrices !== undefined && onPriceFilterChange !== undefined;
    const tableFilters: TableCardProps<GatewayConnectionModelRow>["filters"] = [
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
      ...(showPriceFilter
        ? [
            {
              id: "price",
              type: "custom" as const,
              content: (
                <PriceFilter
                  value={priceFilter}
                  unpricedCount={unpricedCount}
                  onChange={handlePriceFilterChange}
                />
              ),
            },
          ]
        : []),
    ];

    return (
      <>
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          {showUnpricedBanner ? (
            <UnpricedModelsBanner unpricedCount={enabledUnpricedCount} />
          ) : null}
          {/* TableCardContainer caps height at 60dvh and TableCard adds mb-4 for scrollable settings pages; let the bounded Models page fill remaining height instead. */}
          <div className="flex min-h-0 flex-1 flex-col [&>div]:flex-1 [&>div>div:last-child]:mb-0 [&>div>div:last-child>*]:max-h-none [&>div>div:last-child>*]:min-h-0">
            <TableCard
              tableName="gateway-connection-models"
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
              toolbarActions={toolbarActions}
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
              multiSelect={{
                selectAll,
                setSelectAll: selectionActions.setSelectAll,
                selectedRowIds: selectedPageRowIds,
                setRowSelection: selectionActions.setRowSelection,
                pageSize: pagination.pageSize,
                pageIndex: visiblePageIndex,
                totalCount: filteredModelIds.length,
              }}
              noResultsMessage="No models match the current filters."
            />
          </div>
        </div>
        <GatewayConnectionModelsSelectionBar
          filteredModelIds={filteredModelIds}
          isSaving={isSaving}
          selectionStore={selectionStore}
          onSetEnabled={onSetModelsEnabled}
        />
      </>
    );
  },
);
