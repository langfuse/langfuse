/* eslint-disable no-nested-ternary, react/no-unstable-nested-components */
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { formatDistanceToNowStrict } from "date-fns";
import capitalize from "lodash/capitalize";
import {
  type OrderByState,
  TableViewPresetTableName,
  ZodModelConfig,
} from "@langfuse/shared";
import { Plus, Trash2 } from "@langfuse/icons";
import { useRouter } from "next/router";
import {
  type ComponentProps,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import { StringParam, useQueryParam, withDefault } from "use-query-params";
import { useStore } from "zustand";
import Page from "@/src/components/layouts/Page";
import { DataTable } from "@/src/components/table/data-table";
import {
  customRowHeightMenu,
  useRowHeightLocalStorage,
} from "@/src/components/table/data-table-row-height-switch";
import { DataTableToolbar } from "@/src/components/table/data-table-toolbar";
import {
  DataTableControls,
  DataTableControlsProvider,
} from "@/src/components/table/data-table-controls";
import { SearchableTableFilterLayout } from "@/src/components/table/resizable-filter-layout";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { OverflowList } from "@/src/components/design-system/OverflowList/OverflowList";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { getTargetDisplayName } from "@/src/features/evals/utils/evaluator-form-utils";
import { Button } from "@/src/components/ui/button";
import { EvaluatorsEmptyState } from "../components/EvaluatorsEmptyState/EvaluatorsEmptyState";
import { PopoverTrigger } from "@/src/components/ui/popover";
import { EvaluatorActionsCell } from "../components/Evaluators/EvaluatorActionsCell/EvaluatorActionsCell";
import {
  EvaluatorBulkDeleteDialogController,
  type EvaluatorDeleteSelection,
} from "../components/Evaluators/EvaluatorBulkDeleteDialogController/EvaluatorBulkDeleteDialogController";
import { EvaluatorGalleryDialog } from "../components/EvaluatorGalleryDialog/EvaluatorGalleryDialog";
import { EvaluatorStatusBadge } from "../components/Evaluators/EvaluatorStatusBadge/EvaluatorStatusBadge";
import { EvaluatorTypeBadge } from "../components/Evaluators/EvaluatorTypeBadge/EvaluatorTypeBadge";
import { OverviewSelectionBar } from "@/src/components/table/OverviewSelectionBar/OverviewSelectionBar";
import { useEvalCapture } from "@/src/features/evals/v2/hooks/useEvalCapture";
import { default as useColumnOrder } from "@/src/features/column-visibility/hooks/useColumnOrder";
import { default as useColumnVisibility } from "@/src/features/column-visibility/hooks/useColumnVisibility";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { useEvaluatorAlerts } from "@/src/features/evals/v2/hooks/useEvaluatorAlerts";
import { TableSelectionManager } from "@/src/features/table/components/TableSelectionManager";
import { usePaginationState } from "@/src/hooks/usePaginationState";
import { useSidebarFilterState } from "@/src/features/filters/hooks/useSidebarFilterState";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { toObservedOptions } from "@/src/features/search-bar/lib/observed-options";

import { EVALUATORS_LIST_FIELD_REGISTRY } from "../constants/tableSearchRegistry";
import { useTableViewManager } from "@/src/components/table/table-view-presets/hooks/useTableViewManager";
import {
  createEvaluatorsTableStore,
  type EvaluatorsTableStore,
} from "../store/evaluatorsTableStore";
import { api, type RouterInputs, type RouterOutputs } from "@/src/utils/api";
import { usdFormatter } from "@/src/utils/numbers";
import { trpcErrorToast } from "@/src/utils/trpcErrorToast";
import {
  evaluatorExecutionsUrl,
  evaluatorScoresUrl,
} from "../fns/evaluators/evaluatorScoresUrl";
import {
  EVALS_V2_TABS,
  getEvalsV2Tabs,
} from "@/src/features/navigation/utils/evals-v2-tabs";
import { DefaultModelChangeConfirmationDialog } from "../components/Evaluators/ProjectDefaultModel/DefaultModelChangeConfirmationDialog";
import { useProjectDefaultModel } from "@/src/features/evals/v2/hooks/useProjectDefaultModel";
import {
  JudgeModelPicker,
  JudgeModelPickerTrigger,
} from "../components/Evaluators/JudgeModelPicker/JudgeModelPicker";
import { JudgeModelConfigurationDialog } from "../components/Evaluators/JudgeModelConfigurationDialog/JudgeModelConfigurationDialog";
import {
  evaluatorTableFilterColumns,
  evaluatorTableFilterConfig,
  evaluatorTableFilterOptions,
} from "../constants/tableFilterColumns";
import type { GalleryTemplate } from "../types/templateGallery";
import { V4MigrationUpdateRequiredBadge } from "@/src/features/v4-migration/V4MigrationDelayBadge";
import { createNumberTableColumn } from "@/src/components/design-system/table/columns/createNumberTableColumn";
import { useOrderByState } from "@/src/features/orderBy/hooks/useOrderByState";
import { createUserTableColumn } from "@/src/components/design-system/table/columns/createUserTableColumn";
import { EvaluatorAlertButton } from "@/src/features/evals/v2/components/Evaluators/EvaluatorAlertButton/EvaluatorAlertButton";

type EvaluatorRow = RouterOutputs["evalsV2"]["list"]["evaluators"][number];

function evaluatorCreateHref(projectId: string, template: GalleryTemplate) {
  return template.source === "managed"
    ? `/project/${projectId}/evals/new?template=${encodeURIComponent(template.key)}`
    : `/project/${projectId}/evals/new?evaluatorId=${encodeURIComponent(template.id)}`;
}

function RelativeDate({ date }: { date: Date }) {
  return (
    <span className="text-muted-foreground" title={date.toLocaleString()}>
      {formatDistanceToNowStrict(date, { addSuffix: true })}
    </span>
  );
}

function RuleScopesCell({ assignments }: Pick<EvaluatorRow, "assignments">) {
  const scopes = [
    ...new Set(
      assignments.map(({ evaluationRule }) =>
        capitalize(getTargetDisplayName(evaluationRule.targetObject)),
      ),
    ),
  ].toSorted();

  if (scopes.length === 0) return "—";

  return (
    <OverflowList
      items={scopes}
      additionalOverflowCount={0}
      getKey={(scope) => scope}
      renderItem={(scope, { getItemProps }) => (
        <span {...getItemProps()}>
          <Badge color="filled" text={scope} />
        </span>
      )}
      renderOverflow={({ hiddenItems, overflowItemCount }) => (
        <Tooltip label={hiddenItems.join(", ")}>
          {({ getTriggerProps }) => (
            <Badge
              color="filled"
              text={`+${overflowItemCount}`}
              {...getTriggerProps()}
            />
          )}
        </Tooltip>
      )}
    />
  );
}

function EvaluatorsOverviewSelectionBar({
  selectionStore,
  totalCount,
  onDeleteSelection,
}: {
  selectionStore: EvaluatorsTableStore;
  totalCount: number | null;
  onDeleteSelection: (selection: {
    selectAll: boolean;
    selectedIds: string[];
  }) => void;
}) {
  const rowSelection = useStore(selectionStore, (state) => state.rowSelection);
  const selectAll = useStore(selectionStore, (state) => state.selectAll);
  const selectedIds = Object.keys(rowSelection).filter(
    (id) => rowSelection[id],
  );

  return (
    <OverviewSelectionBar
      selectedCount={
        selectAll ? (totalCount ?? selectedIds.length) : selectedIds.length
      }
      onClear={selectionStore.getState().actions.clearSelection}
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-8"
        onClick={() => onDeleteSelection({ selectAll, selectedIds })}
      >
        <Trash2 size="base" color="default" __rawClassName="sm:mr-2" />
        <span className="hidden sm:inline">Delete</span>
      </Button>
    </OverviewSelectionBar>
  );
}

function EvaluatorsTableToolbar({
  selectionStore,
  pageRowIds,
  pageSize,
  pageIndex,
  totalCount,
  ...toolbarProps
}: Omit<
  ComponentProps<typeof DataTableToolbar<EvaluatorRow, unknown>>,
  "multiSelect"
> & {
  selectionStore: EvaluatorsTableStore;
  pageRowIds: string[];
  pageSize: number;
  pageIndex: number;
  totalCount: number | null;
}) {
  const rowSelection = useStore(selectionStore, (state) => state.rowSelection);
  const selectAll = useStore(selectionStore, (state) => state.selectAll);
  const selectionActions = selectionStore.getState().actions;
  const selectedPageRowIds = pageRowIds.filter((id) => rowSelection[id]);

  return (
    <DataTableToolbar
      tableName="evaluators-v2"
      {...toolbarProps}
      multiSelect={{
        selectAll,
        setSelectAll: selectionActions.setSelectAll,
        selectedRowIds: selectedPageRowIds,
        setRowSelection: selectionActions.setRowSelection,
        pageSize,
        pageIndex,
        totalCount,
      }}
    />
  );
}

export default function EvaluatorsPage() {
  return (
    <EvaluatorBulkDeleteDialogController>
      {(deleteDialog) => <EvaluatorsPageContent deleteDialog={deleteDialog} />}
    </EvaluatorBulkDeleteDialogController>
  );
}

function EvaluatorsPageContent({
  deleteDialog,
}: {
  deleteDialog: Parameters<
    ComponentProps<typeof EvaluatorBulkDeleteDialogController>["children"]
  >[0];
}) {
  const router = useRouter();
  const capture = useEvalCapture();
  const projectId = router.query.projectId as string;
  const evaluatorAlerts = useEvaluatorAlerts({
    scope: "allEvaluators",
    projectId,
  });
  const projectDefaultModel = useProjectDefaultModel({
    projectId,
    source: "overview",
  });
  const [pagination, setPagination] = usePaginationState(1, 50);
  const [orderBy, setOrderBy] = useOrderByState({
    column: "updatedAt",
    order: "DESC",
  });
  const [rowHeight, setRowHeight, rowHeights] = useRowHeightLocalStorage(
    "evaluatorsV2",
    "s",
  );
  const [searchQuery, setSearchQuery] = useQueryParam(
    "search",
    withDefault(StringParam, null),
  );
  const [selectionStore] = useState(() => createEvaluatorsTableStore());
  const filterOptionsQuery = api.evalsV2.filterOptions.useQuery(
    { projectId },
    {
      enabled: Boolean(projectId),
      refetchOnWindowFocus: false,
      staleTime: Infinity,
    },
  );
  const filterOptions = useMemo(
    () => ({
      ...evaluatorTableFilterOptions,
      name: filterOptionsQuery.data?.name ?? [],
      creator: filterOptionsQuery.data?.creator ?? [],
      model: filterOptionsQuery.data?.model ?? [],
    }),
    [filterOptionsQuery.data],
  );
  const filterConfig = useMemo(
    () => ({
      ...evaluatorTableFilterConfig,
      facets: evaluatorTableFilterConfig.facets.map((facet) =>
        facet.column === "model"
          ? {
              ...facet,
              renderOptionSuffix: (model: string) =>
                model === projectDefaultModel.defaultModel?.model ? (
                  <Badge color="filled" text="Project default" />
                ) : null,
            }
          : facet,
      ),
    }),
    [projectDefaultModel.defaultModel?.model],
  );
  const viewControllersRef = useRef<Pick<
    ReturnType<typeof useTableViewManager>,
    "handleUserStateChange"
  > | null>(null);
  const queryFilter = useSidebarFilterState(filterConfig, filterOptions, {
    loading: filterOptionsQuery.isPending,
    stateLocation: "urlAndSessionStorage",
    sessionFilterContextId: projectId,
    onExplicitFilterStateChange: (change) => {
      if (change.origin === "user") {
        viewControllersRef.current?.handleUserStateChange(
          change.previousFilters,
          change.nextFilters,
          { force: change.action === "clear" },
        );
      }
      setPagination({ page: 1, limit: pagination.limit });
      selectionStore.getState().actions.clearSelection();
    },
  });
  const filterState = queryFilter.filterState;
  const [gallery, setGallery] = useQueryParam(
    "gallery",
    withDefault(StringParam, null),
  );
  const galleryOpen = gallery === "open";
  const setGalleryOpen = (open: boolean) => {
    setGallery(open ? "open" : null, "replaceIn");
  };
  const [defaultModelPickerOpen, setDefaultModelPickerOpen] = useState(false);
  const [defaultModelConfigurationOpen, setDefaultModelConfigurationOpen] =
    useState(false);
  const evaluators = api.evalsV2.list.useQuery(
    {
      projectId,
      ...pagination,
      orderBy: orderBy
        ? (orderBy as RouterInputs["evalsV2"]["list"]["orderBy"])
        : undefined,
      search: searchQuery ?? undefined,
      filter: filterState,
    },
    { enabled: Boolean(projectId) },
  );
  const evaluatorIds = useMemo(
    () => evaluators.data?.evaluators.map(({ id }) => id) ?? [],
    [evaluators.data?.evaluators],
  );
  const showOnboarding =
    evaluators.isSuccess &&
    evaluators.data.totalItems === 0 &&
    !searchQuery &&
    filterState.length === 0;
  const openGalleryFromNewEvaluatorButton = () => {
    capture("eval:onboarding_started", {
      entryPoint: "new_evaluator_button",
      hasExistingEvaluators: evaluators.isSuccess ? !showOnboarding : undefined,
    });
    setGalleryOpen(true);
  };
  const hasExecutionReadAccess = useHasProjectAccess({
    projectId,
    scope: "evalJobExecution:read",
  });
  const defaultModelConnection = projectDefaultModel.connections.find(
    ({ provider }) => provider === projectDefaultModel.defaultModel?.provider,
  );
  const parsedDefaultModelParams = ZodModelConfig.safeParse(
    projectDefaultModel.defaultModel?.modelParams,
  );
  const defaultModelConfig =
    projectDefaultModel.defaultModel && defaultModelConnection
      ? {
          provider: projectDefaultModel.defaultModel.provider,
          model: projectDefaultModel.defaultModel.model,
          adapter: defaultModelConnection.adapter,
          modelParams: parsedDefaultModelParams.success
            ? parsedDefaultModelParams.data
            : {},
        }
      : null;
  const costs = api.evalsV2.costByEvaluatorIds.useQuery(
    { projectId, evaluatorIds },
    {
      enabled: hasExecutionReadAccess && evaluatorIds.length > 0,
      meta: { silentHttpCodes: [503] },
    },
  );
  const executionSummaries = api.evalsV2.executionSummaries.useQuery(
    { projectId, evaluatorIds },
    {
      enabled: hasExecutionReadAccess && evaluatorIds.length > 0,
      meta: { silentHttpCodes: [503] },
    },
  );
  const utils = api.useUtils();
  const deleteMany = api.evalsV2.deleteMany.useMutation({
    onError: (error) => trpcErrorToast(error, "evaluator.delete"),
    onSuccess: async (_result, variables) => {
      selectionStore.getState().actions.clearSelection();
      const deleteAll = !("evaluatorIds" in variables);
      const deletedCount =
        "evaluatorIds" in variables
          ? variables.evaluatorIds.length
          : (evaluators.data?.totalItems ?? 0);
      capture("evaluators:delete", {
        source: "overview",
        evaluatorCount: deletedCount,
        isAllMatching: deleteAll,
      });
      showSuccessToast({
        operation: "evaluator.bulk_delete",
        title: "Evaluators deleted",
        description: `${deletedCount} evaluator${deletedCount === 1 ? "" : "s"} deleted.`,
      });
      await Promise.all([
        utils.evalsV2.list.invalidate({ projectId }),
        utils.evalsV2.filterOptions.invalidate({ projectId }),
      ]);
    },
  });

  const confirmDelete = useCallback(
    async (selection: EvaluatorDeleteSelection) => {
      await deleteMany.mutateAsync(
        selection.scope === "allMatching"
          ? {
              projectId,
              isBatchAction: true,
              search: searchQuery ?? undefined,
              filter: filterState,
            }
          : { projectId, evaluatorIds: selection.evaluatorIds },
      );
    },
    [deleteMany, projectId, searchQuery, filterState],
  );

  const { selectActionColumn } = TableSelectionManager<EvaluatorRow>({
    projectId,
    tableName: "evaluators-v2",
    setSelectedRows: selectionStore.getState().actions.setRowSelection,
    setSelectAll: selectionStore.getState().actions.setSelectAll,
    selectionStore,
  });
  const columns = useMemo<LangfuseColumnDef<EvaluatorRow>[]>(
    () => [
      selectActionColumn,
      {
        accessorKey: "name",
        id: "name",
        header: "Name",
        size: 240,
        isFixedPosition: true,
        enableSorting: true,
        cell: ({ row }) => (
          <span className="block truncate font-bold" title={row.original.name}>
            {row.original.name}
          </span>
        ),
      },
      {
        accessorKey: "status",
        id: "status",
        header: "Status",
        size: 100,
        enableHiding: true,
        cell: ({ row }) => {
          if (
            executionSummaries.isPending &&
            hasExecutionReadAccess &&
            !row.original.blockedAt &&
            row.original._count.assignments > 0
          ) {
            return <div className="bg-skeleton h-4 w-16 rounded-md" />;
          }
          return (
            <EvaluatorStatusBadge
              ruleCount={row.original._count.assignments}
              summary={executionSummaries.data?.[row.original.id]}
              blocked={Boolean(row.original.blockedAt)}
              blockReason={row.original.blockReason}
              blockMessage={row.original.blockMessage}
              executionsHref={
                hasExecutionReadAccess
                  ? evaluatorExecutionsUrl(
                      projectId,
                      row.original.id,
                      row.original.type,
                    )
                  : null
              }
            />
          );
        },
      },
      {
        accessorKey: "type",
        id: "type",
        header: "Type",
        size: 130,
        enableHiding: true,
        enableSorting: true,
        cell: ({ row }) => <EvaluatorTypeBadge type={row.original.type} />,
      },
      {
        accessorKey: "ruleScopes",
        id: "ruleScopes",
        header: "Scope",
        headerTooltip: {
          description: "What the rules attached to this evaluator evaluate.",
        },
        size: 200,
        enableHiding: true,
        enableSorting: false,
        cell: ({ row }) => (
          <RuleScopesCell assignments={row.original.assignments} />
        ),
      },
      createNumberTableColumn<EvaluatorRow>({
        accessorFn: (row) => costs.data?.[row.id],
        id: "totalCost",
        header: "Cost (7d)",
        size: 110,
        enableHiding: true,
        formatter: (value) => usdFormatter(value, 2, 4),
        getValue: (value) => {
          if (costs.isPending && hasExecutionReadAccess) {
            return { type: "loading" };
          }
          if (value === null || value === undefined) return undefined;

          return value;
        },
      }),
      {
        accessorKey: "model",
        id: "model",
        header: "Model",
        size: 180,
        enableHiding: true,
        cell: ({ row }) => {
          const model = row.original.effectiveModel;
          return model ? (
            <span className="block truncate" title={model}>
              {model}
            </span>
          ) : (
            "—"
          );
        },
      },
      createUserTableColumn<EvaluatorRow>({
        accessorKey: "createdByUser",
        header: "Created by",
        size: 90,
        enableHiding: true,
        variant: "text",
        emptyValue: "API",
      }),
      {
        accessorKey: "createdAt",
        id: "createdAt",
        header: "Created at",
        size: 180,
        enableHiding: true,
        defaultHidden: true,
        enableSorting: true,
        cell: ({ row }) => <RelativeDate date={row.original.createdAt} />,
      },
      {
        accessorKey: "updatedAt",
        id: "updatedAt",
        header: "Updated at",
        size: 180,
        enableHiding: true,
        enableSorting: true,
        cell: ({ row }) => <RelativeDate date={row.original.updatedAt} />,
      },
      {
        accessorKey: "actions",
        id: "actions",
        header: "Actions",
        size: 130,
        isFixedPosition: true,
        isPinnedRight: true,
        enableSorting: false,
        enableResizing: false,
        cell: ({ row }) => (
          <div className="w-full" onClick={(event) => event.stopPropagation()}>
            <EvaluatorActionsCell
              canViewExecutions={hasExecutionReadAccess}
              onViewScores={() =>
                router.push(
                  evaluatorScoresUrl(
                    projectId,
                    row.original.id,
                    row.original.name,
                    row.original.type,
                  ),
                )
              }
              onViewExecutions={() =>
                router.push(
                  evaluatorExecutionsUrl(
                    projectId,
                    row.original.id,
                    row.original.type,
                  ),
                )
              }
              onEdit={() =>
                router.push(`/project/${projectId}/evals/${row.original.id}`)
              }
              onClone={() => {
                capture("eval:onboarding_started", {
                  entryPoint: "clone_evaluator",
                  hasExistingEvaluators: true,
                });
                return router.push(
                  `/project/${projectId}/evals/new?evaluatorId=${encodeURIComponent(row.original.id)}`,
                );
              }}
              onDelete={() =>
                deleteDialog.openDialog(
                  {
                    scope: "selected",
                    evaluatorIds: [row.original.id],
                  },
                  confirmDelete,
                )
              }
            />
          </div>
        ),
      },
    ],
    [
      capture,
      costs.data,
      costs.isPending,
      hasExecutionReadAccess,
      projectId,
      executionSummaries.data,
      executionSummaries.isPending,
      router,
      selectActionColumn,
      confirmDelete,
      deleteDialog,
    ],
  );
  const [columnVisibility, setColumnVisibility] =
    useColumnVisibility<EvaluatorRow>("evaluatorsV2ColumnVisibility", columns);
  const [columnOrder, setColumnOrder] = useColumnOrder<EvaluatorRow>(
    "evaluatorsV2ColumnOrder-v2",
    columns,
  );
  const setEvaluatorOrderBy = (nextOrderBy: OrderByState) => {
    setOrderBy(nextOrderBy);
    setPagination({ page: 1, limit: pagination.limit });
    selectionStore.getState().actions.clearSelection();
  };
  const { isLoading: isViewLoading, ...viewControllers } = useTableViewManager({
    tableName: TableViewPresetTableName.Evaluators,
    projectId,
    stateUpdaters: {
      setFilters: (filters) =>
        queryFilter.setFilterState(filters, { origin: "saved_view" }),
      setExpandedFilters: queryFilter.onExpandedChange,
      setSearchQuery: (query) => {
        setSearchQuery(query);
        setPagination({ page: 1, limit: pagination.limit });
        selectionStore.getState().actions.clearSelection();
      },
      setColumnOrder,
      setColumnVisibility,
      setOrderBy: setEvaluatorOrderBy,
    },
    validationContext: {
      columns,
      filterColumnDefinition: evaluatorTableFilterColumns,
      expandableFilterColumns: filterConfig.facets.map((facet) => facet.column),
    },
    currentFilterState: queryFilter.explicitFilterState,
    currentExpandedFilters: queryFilter.expanded,
  });
  viewControllersRef.current = viewControllers;

  const handleSearchChange = (query: string | null) => {
    viewControllers.handleUserStateChange(searchQuery ?? "", query ?? "");
    setSearchQuery(query);
    setPagination({ page: 1, limit: pagination.limit });
    selectionStore.getState().actions.clearSelection();
  };
  const handleOrderByChange = (next: OrderByState) => {
    viewControllers.handleUserStateChange(orderBy, next);
    setEvaluatorOrderBy(next);
  };
  const handleColumnOrderChange: typeof setColumnOrder = (updater) => {
    const next = typeof updater === "function" ? updater(columnOrder) : updater;
    viewControllers.handleUserStateChange(columnOrder, next);
    setColumnOrder(next);
  };
  const handleColumnVisibilityChange: typeof setColumnVisibility = (
    updater,
  ) => {
    const next =
      typeof updater === "function" ? updater(columnVisibility) : updater;
    viewControllers.handleUserStateChange(columnVisibility, next);
    setColumnVisibility(next);
  };

  return (
    <DefaultModelChangeConfirmationDialog
      currentModel={projectDefaultModel.defaultModel}
      loading={projectDefaultModel.update.isPending}
      onConfirm={projectDefaultModel.update.confirmUpdate}
    >
      {({ openDialog }) => (
        <Page
          headerProps={{
            title: "Evaluators",
            titleBadges: <V4MigrationUpdateRequiredBadge />,
            help: {
              description:
                "Create reusable evaluator definitions and test them before activation.",
            },
            mobileActionButtons: showOnboarding ? (
              <Button size="sm" onClick={openGalleryFromNewEvaluatorButton}>
                <Plus size="base" __rawClassName="mr-2" />
                New evaluator
              </Button>
            ) : undefined,
            actionButtonsRight: (
              <div className="flex gap-2">
                {showOnboarding ? null : (
                  <JudgeModelPicker
                    purpose="projectDefault"
                    open={defaultModelPickerOpen}
                    defaultModel={projectDefaultModel.defaultModel}
                    providerGroups={projectDefaultModel.providerGroups}
                    onOpenChange={setDefaultModelPickerOpen}
                    onSelectProjectDefault={(model) => {
                      const connection = projectDefaultModel.connections.find(
                        ({ provider }) => provider === model.provider,
                      );
                      if (!connection) return;
                      projectDefaultModel.update.requestUpdate(
                        {
                          ...model,
                          adapter: connection.adapter,
                          modelParams: {},
                        },
                        openDialog,
                      );
                    }}
                    onConfigureProviders={
                      projectDefaultModel.openProviderSettings
                    }
                    onConfigureModel={() =>
                      setDefaultModelConfigurationOpen(true)
                    }
                    hasModelConfiguration={Boolean(
                      defaultModelConfig &&
                      Object.keys(defaultModelConfig.modelParams).length > 0,
                    )}
                  >
                    <PopoverTrigger asChild>
                      <JudgeModelPickerTrigger
                        mode="default"
                        defaultModel={projectDefaultModel.defaultModel}
                        selectedModel={null}
                        missingDefaultLabel="Set project default model"
                        loading={projectDefaultModel.update.isPending}
                        loadingText="Setting model..."
                        disabled={
                          !projectDefaultModel.canUpdate ||
                          !projectDefaultModel.canRead ||
                          projectDefaultModel.connectionsPending ||
                          projectDefaultModel.update.isPending
                        }
                        borderVariant="contrast"
                      />
                    </PopoverTrigger>
                  </JudgeModelPicker>
                )}
                {showOnboarding ? null : (
                  <EvaluatorAlertButton
                    scope="allEvaluators"
                    projectId={projectId}
                    {...evaluatorAlerts}
                  />
                )}
                <Button onClick={openGalleryFromNewEvaluatorButton}>
                  <Plus size="base" color="default" __rawClassName="mr-2" />
                  New evaluator
                </Button>
              </div>
            ),
            tabsProps: {
              tabs: getEvalsV2Tabs(projectId),
              activeTab: EVALS_V2_TABS.EVALUATORS,
            },
          }}
        >
          {showOnboarding ? (
            <EvaluatorsEmptyState
              onSelectTemplate={(template) => {
                router.push(evaluatorCreateHref(projectId, template));
              }}
              onBrowseLibrary={() => setGalleryOpen(true)}
            />
          ) : (
            <DataTableControlsProvider tableName={filterConfig.tableName}>
              <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden">
                <SearchableTableFilterLayout
                  search={
                    <TableSearchBar
                      size="large"
                      key={`${viewControllers.filterEditorResetKey}:${queryFilter.draftResetKey}`}
                      projectId={projectId}
                      tableName={filterConfig.tableName}
                      registry={EVALUATORS_LIST_FIELD_REGISTRY}
                      filterState={queryFilter.searchBarFilterState}
                      setFilterState={queryFilter.setFilterState}
                      observed={toObservedOptions(
                        filterOptions,
                        filterOptionsQuery.isPending,
                      )}
                      search={{
                        query: searchQuery ?? null,
                        setQuery: handleSearchChange,
                      }}
                      isV4={false}
                    />
                  }
                  toolbar={
                    <EvaluatorsTableToolbar
                      selectionStore={selectionStore}
                      pageRowIds={evaluatorIds}
                      pageSize={pagination.limit}
                      pageIndex={pagination.page - 1}
                      totalCount={evaluators.data?.totalItems ?? null}
                      columns={columns}
                      columnVisibility={columnVisibility}
                      setColumnVisibility={handleColumnVisibilityChange}
                      columnOrder={columnOrder}
                      setColumnOrder={handleColumnOrderChange}
                      rowHeight={rowHeight}
                      setRowHeight={setRowHeight}
                      customRowHeight={customRowHeightMenu(rowHeights)}
                      filterState={filterState}
                      orderByState={orderBy}
                      currentSearchQuery={searchQuery ?? ""}
                      viewConfig={{
                        tableName: TableViewPresetTableName.Evaluators,
                        projectId,
                        controllers: viewControllers,
                      }}
                    />
                  }
                >
                  <DataTableControls
                    key={`${viewControllers.filterEditorResetKey}:${queryFilter.draftResetKey}`}
                    queryFilter={queryFilter}
                  />
                  <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                    <DataTable
                      tableName="evaluators-v2-overview-v2"
                      columns={columns}
                      data={
                        evaluators.isPending || isViewLoading
                          ? { isLoading: true, isError: false }
                          : evaluators.isError
                            ? {
                                isLoading: false,
                                isError: true,
                                error: evaluators.error.message,
                              }
                            : {
                                isLoading: false,
                                isError: false,
                                data: evaluators.data.evaluators,
                              }
                      }
                      pagination={{
                        totalCount: evaluators.data?.totalItems ?? null,
                        state: {
                          pageIndex: pagination.page - 1,
                          pageSize: pagination.limit,
                        },
                        onChange: (updater) => {
                          const next =
                            typeof updater === "function"
                              ? updater({
                                  pageIndex: pagination.page - 1,
                                  pageSize: pagination.limit,
                                })
                              : updater;
                          setPagination({
                            page: next.pageIndex + 1,
                            limit: next.pageSize,
                          });
                        },
                      }}
                      selectionStore={selectionStore}
                      columnVisibility={columnVisibility}
                      onColumnVisibilityChange={handleColumnVisibilityChange}
                      columnOrder={columnOrder}
                      onColumnOrderChange={handleColumnOrderChange}
                      rowHeight={rowHeight}
                      customRowHeightPx={rowHeights.activeHeightPx}
                      onCustomRowHeightChange={rowHeights.setCustomPx}
                      onSelectRowHeight={setRowHeight}
                      orderBy={orderBy}
                      setOrderBy={handleOrderByChange}
                      onRowClick={(row) =>
                        router.push(`/project/${projectId}/evals/${row.id}`)
                      }
                      noResultsMessage="No evaluators found."
                    />
                  </div>
                </SearchableTableFilterLayout>
              </div>
            </DataTableControlsProvider>
          )}

          <EvaluatorsOverviewSelectionBar
            selectionStore={selectionStore}
            totalCount={evaluators.data?.totalItems ?? null}
            onDeleteSelection={({ selectAll, selectedIds }) => {
              const selection: EvaluatorDeleteSelection = selectAll
                ? { scope: "allMatching" }
                : { scope: "selected", evaluatorIds: selectedIds };
              deleteDialog.openDialog(selection, confirmDelete);
            }}
          />
          <EvaluatorGalleryDialog
            projectId={projectId}
            open={galleryOpen}
            onOpenChange={setGalleryOpen}
            onSelectTemplate={(template) => {
              router.push(evaluatorCreateHref(projectId, template));
            }}
            onCreateFromScratch={(type) => {
              router.push(
                `/project/${projectId}/evals/new?type=${encodeURIComponent(type)}`,
              );
            }}
          />
          {defaultModelConfig ? (
            <JudgeModelConfigurationDialog
              open={defaultModelConfigurationOpen}
              projectId={projectId}
              initialModel={defaultModelConfig}
              onOpenChange={setDefaultModelConfigurationOpen}
              onSave={projectDefaultModel.update.updateConfiguration}
            />
          ) : null}
        </Page>
      )}
    </DefaultModelChangeConfirmationDialog>
  );
}
