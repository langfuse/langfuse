/* eslint-disable no-nested-ternary, react/no-unstable-nested-components -- Legacy UI usage retained during migration to design-system components. */
import { useMemo, useRef, useState } from "react";
import { formatDistanceToNowStrict } from "date-fns";
import { Copy, MoreVertical, Pencil, Trash2 } from "@langfuse/icons";
import { useRouter } from "next/router";
import { StringParam, useQueryParam, withDefault } from "use-query-params";
import { DataTable } from "@/src/components/table/data-table";
import {
  DataTableControls,
  DataTableControlsProvider,
} from "@/src/components/table/data-table-controls";
import { SearchableTableFilterLayout } from "@/src/components/table/resizable-filter-layout";
import { TablePeekViewEvaluatorConfigDetail } from "@/src/components/table/peek/TablePeekViewEvaluatorConfigDetail";
import { usePeekNavigation } from "@/src/components/table/peek/hooks/usePeekNavigation";
import {
  customRowHeightMenu,
  useRowHeightLocalStorage,
} from "@/src/components/table/data-table-row-height-switch";
import { createTableSelectionStore } from "@/src/components/table/table-selection-store";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import { OverflowList } from "@/src/components/design-system/OverflowList/OverflowList";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/ui/button";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { CreateRuleDialog } from "@/src/features/evals/v2/components/Rules/CreateRuleDialog/CreateRuleDialog";
import { EditRuleDialog } from "@/src/features/evals/v2/components/Rules/EditRuleDialog/EditRuleDialog";
import { RulesOverviewSelectionBar } from "@/src/features/evals/v2/components/Rules/RulesTable/components/RulesOverviewSelectionBar/RulesOverviewSelectionBar";
import { RuleActiveSwitchCell } from "@/src/features/evals/v2/components/Rules/RulesTable/components/RuleActiveSwitchCell/RuleActiveSwitchCell";
import { RuleNameCell } from "@/src/features/evals/v2/components/Rules/RulesTable/components/RuleNameCell/RuleNameCell";
import { RulesTableToolbar } from "@/src/features/evals/v2/components/Rules/RulesTable/components/RulesTableToolbar/RulesTableToolbar";
import { usePaginationState } from "@/src/hooks/usePaginationState";
import { useEvalCapture } from "@/src/features/evals/v2/hooks/useEvalCapture";
import { TableSelectionManager } from "@/src/features/table/components/TableSelectionManager";
import { RuleFilterPills } from "@/src/features/evals/v2/components/Rules/RuleFilterPills/RuleFilterPills";
import { default as useColumnOrder } from "@/src/features/column-visibility/hooks/useColumnOrder";
import { default as useColumnVisibility } from "@/src/features/column-visibility/hooks/useColumnVisibility";
import type { RuleTableRow } from "@/src/features/evals/v2/types/rules";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { api, type RouterInputs } from "@/src/utils/api";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import { trpcErrorToast } from "@/src/utils/trpcErrorToast";
import {
  isLegacyEvalTarget,
  requiresLegacyMigrationAction,
} from "@/src/features/evals/utils/typeHelpers";
import {
  getRuleNavigationAction,
  getRuleNavigationUrl,
} from "@/src/features/evals/v2/utils/ruleNavigation";
import { ruleExecutionsUrl } from "@/src/features/evals/v2/fns/rules/ruleExecutionsUrl";
import { TableViewPresetTableName, type OrderByState } from "@langfuse/shared";
import { omitFilterFacets } from "@/src/features/filters/lib/filter-config";
import { useSidebarFilterState } from "@/src/features/filters/hooks/useSidebarFilterState";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { toObservedOptions } from "@/src/features/search-bar/lib/observed-options";

import { evaluationRulesListFieldRegistry } from "@/src/features/evals/v2/constants/tableSearchRegistry";
import { useTableViewManager } from "@/src/components/table/table-view-presets/hooks/useTableViewManager";
import {
  evaluationRuleTableFilterColumns,
  evaluationRuleTableFilterConfig,
  evaluationRuleTableFilterOptions,
} from "@/src/features/evals/v2/constants/tableFilterColumns";
import { createNumberTableColumn } from "@/src/components/design-system/table/columns/createNumberTableColumn";
import { useOrderByState } from "@/src/features/orderBy/hooks/useOrderByState";
import { createUserTableColumn } from "@/src/components/design-system/table/columns/createUserTableColumn";

function RelativeDate({ date }: { date: Date }) {
  return (
    <span className="text-muted-foreground" title={date.toLocaleString()}>
      {formatDistanceToNowStrict(date, { addSuffix: true })}
    </span>
  );
}

function RuleEvaluatorsCell({
  assignments,
}: Pick<RuleTableRow, "assignments">) {
  if (assignments.length === 0) {
    return <span className="text-muted-foreground">No evaluators</span>;
  }

  return (
    <OverflowList
      items={assignments}
      additionalOverflowCount={0}
      getKey={(assignment) => assignment.id}
      renderItem={(assignment, { getItemProps }) => (
        <span {...getItemProps()}>
          <Badge color="filled" text={assignment.evaluator.name} />
        </span>
      )}
      renderOverflow={({ hiddenItems, overflowItemCount }) => (
        <Tooltip
          label={hiddenItems.map(({ evaluator }) => evaluator.name).join(", ")}
        >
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

export function RulesTable({
  projectId,
  hasWriteAccess,
}: {
  projectId: string;
  hasWriteAccess: boolean;
}) {
  return (
    <ConfirmationDialogController<() => Promise<void>>
      title="Delete evaluation rules?"
      text="This permanently deletes 1 rule and its evaluator assignments."
      confirmLabel="Delete"
      variant="destructive"
      onConfirm={(confirm) => confirm()}
    >
      {({ openDialog }) => (
        <RulesTableContent
          projectId={projectId}
          hasWriteAccess={hasWriteAccess}
          openDeleteDialog={openDialog}
        />
      )}
    </ConfirmationDialogController>
  );
}

function RulesTableContent({
  projectId,
  hasWriteAccess,
  openDeleteDialog,
}: {
  projectId: string;
  hasWriteAccess: boolean;
  openDeleteDialog: (confirm: () => Promise<void>) => void;
}) {
  const router = useRouter();
  const capture = useEvalCapture();
  const utils = api.useUtils();
  const [selectionStore] = useState(createTableSelectionStore);
  const [pagination, setPagination] = usePaginationState(1, 50);
  const [orderBy, setOrderBy] = useOrderByState({
    column: "createdAt",
    order: "DESC",
  });
  const [rowHeight, setRowHeight, rowHeights] = useRowHeightLocalStorage(
    "evaluationRulesV2",
    "s",
  );
  const [searchQuery, setSearchQuery] = useQueryParam(
    "search",
    withDefault(StringParam, null),
  );
  const filterOptionsQuery = api.evalsV2.rules.filterOptions.useQuery(
    { projectId },
    {
      enabled: Boolean(projectId),
      refetchOnWindowFocus: false,
      staleTime: Infinity,
    },
  );
  const filterOptions = useMemo(
    () => ({
      ...evaluationRuleTableFilterOptions,
      name: filterOptionsQuery.data?.name ?? [],
      creator: filterOptionsQuery.data?.creator ?? [],
    }),
    [filterOptionsQuery.data],
  );
  const filterConfig = useMemo(
    () =>
      omitFilterFacets(
        evaluationRuleTableFilterConfig,
        filterOptionsQuery.data?.hasUpgradeRequired === false
          ? ["upgradeRequired"]
          : [],
      ),
    [filterOptionsQuery.data?.hasUpgradeRequired],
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
  const [cloneRule, setCloneRule] = useState<RuleTableRow | null>(null);
  // Query param so other surfaces can deep-link straight to a rule.
  const [editRuleId, setEditRuleId] = useQueryParam(
    "rule",
    withDefault(StringParam, null),
  );
  const legacyPeekNavigation = usePeekNavigation({
    tableName: "evaluation-rules-v2",
    isV4: true,
  });
  const legacyPeekConfig = useMemo(
    () => ({
      itemType: "RUNNING_EVALUATOR" as const,
      detailNavigationKey: "evals",
      ...legacyPeekNavigation,
    }),
    [legacyPeekNavigation],
  );
  const rules = api.evalsV2.rules.list.useQuery({
    projectId,
    ...pagination,
    orderBy: orderBy
      ? (orderBy as RouterInputs["evalsV2"]["rules"]["list"]["orderBy"])
      : undefined,
    search: searchQuery ?? undefined,
    filter: filterState,
  });
  const ruleIds = useMemo(
    () => rules.data?.rules.map(({ id }) => id) ?? [],
    [rules.data?.rules],
  );
  const costs = api.evalsV2.rules.costByRuleIds.useQuery(
    { projectId, ruleIds },
    { enabled: ruleIds.length > 0, meta: { silentHttpCodes: [503] } },
  );
  const deleteMany = api.evalsV2.rules.deleteMany.useMutation({
    onError: (error) => trpcErrorToast(error, "evaluator_rule.delete"),
    onSuccess: async (result) => {
      capture("evaluation_rules:delete", {
        ruleCount: result.ruleIds.length,
      });
      selectionStore.getState().actions.clearSelection();
      await Promise.all([
        utils.evalsV2.rules.list.invalidate({ projectId }),
        utils.evalsV2.rules.filterOptions.invalidate({ projectId }),
      ]);
    },
  });
  const selectionActions = selectionStore.getState().actions;
  const { selectActionColumn } = TableSelectionManager<RuleTableRow>({
    projectId,
    tableName: "evaluation-rules-v2",
    setSelectedRows: selectionActions.setRowSelection,
    setSelectAll: selectionActions.setSelectAll,
    selectionStore,
  });
  const columns = useMemo<LangfuseColumnDef<RuleTableRow>[]>(
    () => [
      selectActionColumn,
      {
        accessorKey: "name",
        id: "name",
        header: "Name",
        size: 220,
        isFixedPosition: true,
        enableSorting: true,
        cell: ({ row }) => {
          const legacy = isLegacyEvalTarget(row.original.targetObject);
          const upgradeRequired = requiresLegacyMigrationAction({
            targetObject: row.original.targetObject,
            status: row.original.enabled ? "ACTIVE" : "INACTIVE",
            timeScope: row.original.timeScope,
          });
          return (
            <RuleNameCell
              name={row.original.name}
              legacy={legacy}
              targetObject={row.original.targetObject}
              onUpgrade={
                upgradeRequired
                  ? () => {
                      capture("v4_migration:update_required_badge_clicked", {
                        scope: "single",
                      });
                      router.push(
                        getRuleNavigationUrl({
                          projectId,
                          ruleId: row.original.id,
                          targetObject: row.original.targetObject,
                          enabled: row.original.enabled,
                        }),
                      );
                    }
                  : undefined
              }
            />
          );
        },
      },
      {
        accessorKey: "enabled",
        id: "enabled",
        header: "Enabled",
        size: 90,
        enableHiding: true,
        enableSorting: true,
        cell: ({ row }) => (
          <RuleActiveSwitchCell
            rule={row.original}
            projectId={projectId}
            hasWriteAccess={hasWriteAccess}
          />
        ),
      },
      createNumberTableColumn<RuleTableRow>({
        accessorFn: (row) => costs.data?.[row.id],
        id: "totalCost",
        header: "Cost (7d)",
        size: 110,
        enableHiding: true,
        formatter: (value) =>
          formatUsd(value, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 4,
          }),
        getValue: (value) => {
          if (costs.isPending) return { type: "loading" };
          if (value === null || value === undefined) return undefined;

          return value;
        },
      }),
      {
        accessorKey: "assignments",
        id: "assignments",
        header: "Evaluators",
        size: 240,
        enableHiding: true,
        cell: ({ row }) => (
          <RuleEvaluatorsCell assignments={row.original.assignments} />
        ),
      },
      {
        accessorKey: "filter",
        id: "filter",
        header: "Filters",
        size: 300,
        enableHiding: true,
        cell: ({ row }) =>
          isLegacyEvalTarget(row.original.targetObject) ? (
            <span className="text-muted-foreground">Not available</span>
          ) : (
            <RuleFilterPills filter={row.original.filter} />
          ),
      },
      createNumberTableColumn<RuleTableRow>({
        accessorKey: "sampling",
        header: "Sampling",
        size: 100,
        enableHiding: true,
        enableSorting: true,
        formatter: (value) => `${Math.round(value * 100)}%`,
      }),
      createUserTableColumn<RuleTableRow>({
        accessorKey: "createdByUser",
        header: "Created by",
        size: 180,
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
        accessorKey: "id",
        id: "actions",
        header: "Actions",
        size: 180,
        isFixedPosition: true,
        enableSorting: false,
        enableResizing: false,
        cell: ({ row }) => {
          const navigationAction = getRuleNavigationAction(row.original);
          return (
            <div
              className="flex w-full min-w-0 items-center justify-start gap-1"
              onClick={(event) => event.stopPropagation()}
            >
              <Button
                type="button"
                variant="link"
                size="sm"
                className="text-foreground hover:text-foreground h-auto px-0 py-0"
                onClick={(event) => {
                  event.stopPropagation();
                  router.push(ruleExecutionsUrl(projectId, row.original.id));
                }}
              >
                View traces
              </Button>
              <DropdownMenu
                placement="bottom-end"
                items={[
                  ...(navigationAction === "edit"
                    ? [
                        {
                          type: "item" as const,
                          id: "edit",
                          title: "Edit",
                          icon: Pencil,
                          onClick: () => setEditRuleId(row.original.id),
                        },
                      ]
                    : []),
                  {
                    type: "item",
                    id: "clone",
                    title: "Clone",
                    icon: Copy,
                    disabled:
                      hasWriteAccess && navigationAction === "edit"
                        ? undefined
                        : { reason: "This rule cannot be cloned" },
                    onClick: () => setCloneRule(row.original),
                  },
                  {
                    type: "item",
                    id: "delete",
                    title: "Delete",
                    icon: Trash2,
                    disabled: hasWriteAccess
                      ? undefined
                      : { reason: "Missing permission to delete rules" },
                    onClick: () =>
                      openDeleteDialog(async () => {
                        await deleteMany.mutateAsync({
                          projectId,
                          ruleIds: [row.original.id],
                        });
                      }),
                  },
                ]}
              >
                {({ getTriggerProps }) => (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Actions for ${row.original.name}`}
                    {...getTriggerProps()}
                  >
                    <MoreVertical size="sm" color="default" />
                  </Button>
                )}
              </DropdownMenu>
            </div>
          );
        },
      },
    ],
    [
      hasWriteAccess,
      costs.data,
      costs.isPending,
      projectId,
      router,
      capture,
      selectActionColumn,
      setEditRuleId,
      deleteMany,
      openDeleteDialog,
    ],
  );
  const [columnVisibility, setColumnVisibility] =
    useColumnVisibility<RuleTableRow>(
      "evaluationRulesV2ColumnVisibility",
      columns,
    );
  const [columnOrder, setColumnOrder] = useColumnOrder<RuleTableRow>(
    "evaluationRulesV2ColumnOrder-v2",
    columns,
  );
  const { isLoading: isViewLoading, ...viewControllers } = useTableViewManager({
    tableName: TableViewPresetTableName.EvaluationRules,
    projectId,
    stateUpdaters: {
      setFilters: (filters) =>
        queryFilter.setFilterState(filters, { origin: "saved_view" }),
      setExpandedFilters: queryFilter.onExpandedChange,
      setSearchQuery: (query) => {
        setSearchQuery(query);
        setPagination({ page: 1, limit: pagination.limit });
        selectionActions.clearSelection();
      },
      setColumnOrder,
      setColumnVisibility,
      setOrderBy: (nextOrderBy) => {
        setOrderBy(nextOrderBy);
        setPagination({ page: 1, limit: pagination.limit });
        selectionActions.clearSelection();
      },
    },
    validationContext: {
      columns,
      filterColumnDefinition: evaluationRuleTableFilterColumns,
      expandableFilterColumns: evaluationRuleTableFilterConfig.facets.map(
        (facet) => facet.column,
      ),
    },
    currentFilterState: queryFilter.explicitFilterState,
    currentExpandedFilters: queryFilter.expanded,
  });
  viewControllersRef.current = viewControllers;

  const handleSearchChange = (query: string | null) => {
    viewControllers.handleUserStateChange(searchQuery ?? "", query ?? "");
    setSearchQuery(query);
    setPagination({ page: 1, limit: pagination.limit });
    selectionActions.clearSelection();
  };
  const handleOrderByChange = (next: OrderByState) => {
    viewControllers.handleUserStateChange(orderBy, next);
    setOrderBy(next);
    setPagination({ page: 1, limit: pagination.limit });
    selectionActions.clearSelection();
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
    <DataTableControlsProvider
      tableName={evaluationRuleTableFilterConfig.tableName}
    >
      <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden">
        <SearchableTableFilterLayout
          search={
            <TableSearchBar
              size="large"
              key={`${viewControllers.filterEditorResetKey}:${queryFilter.draftResetKey}`}
              projectId={projectId}
              tableName={filterConfig.tableName}
              registry={evaluationRulesListFieldRegistry(filterConfig)}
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
            <RulesTableToolbar
              columns={columns}
              currentQuery={searchQuery ?? ""}
              columnVisibility={columnVisibility}
              setColumnVisibility={handleColumnVisibilityChange}
              columnOrder={columnOrder}
              setColumnOrder={handleColumnOrderChange}
              rowHeight={rowHeight}
              setRowHeight={setRowHeight}
              customRowHeight={customRowHeightMenu(rowHeights)}
              filterState={filterState}
              orderByState={orderBy}
              viewConfig={{
                tableName: TableViewPresetTableName.EvaluationRules,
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
            <RulesOverviewSelectionBar
              projectId={projectId}
              hasWriteAccess={hasWriteAccess}
              searchQuery={searchQuery ?? undefined}
              totalCount={rules.data?.totalItems ?? null}
              pageRowIds={rules.data?.rules.map(({ id }) => id) ?? []}
              pageSize={pagination.limit}
              pageIndex={pagination.page - 1}
              selectionStore={selectionStore}
              filterState={filterState}
            >
              {(selectionBar) => (
                <DataTable
                  selectionBar={selectionBar}
                  tableName="evaluation-rules-v2"
                  columns={columns}
                  data={
                    rules.isPending || isViewLoading
                      ? { isLoading: true, isError: false }
                      : rules.isError
                        ? {
                            isLoading: false,
                            isError: true,
                            error: rules.error.message,
                          }
                        : {
                            isLoading: false,
                            isError: false,
                            data: rules.data.rules,
                          }
                  }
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
                  pagination={{
                    totalCount: rules.data?.totalItems ?? null,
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
                  noResultsMessage="No evaluation rules found."
                  onRowClick={(rule) => {
                    const navigationAction = getRuleNavigationAction(rule);
                    if (navigationAction === "remap") {
                      router.push(
                        getRuleNavigationUrl({
                          projectId,
                          ruleId: rule.id,
                          targetObject: rule.targetObject,
                          enabled: rule.enabled,
                        }),
                      );
                      return;
                    }

                    if (navigationAction === "peek") {
                      setEditRuleId(null);
                      legacyPeekNavigation.openPeek(rule.id, rule);
                      return;
                    }

                    setEditRuleId(rule.id);
                  }}
                />
              )}
            </RulesOverviewSelectionBar>
          </div>
        </SearchableTableFilterLayout>
        <TablePeekViewEvaluatorConfigDetail
          {...legacyPeekConfig}
          projectId={projectId}
          readOnly
        />
        {editRuleId ? (
          <EditRuleDialog
            projectId={projectId}
            ruleId={editRuleId}
            hasWriteAccess={hasWriteAccess}
            onOpenChange={(open) => !open && setEditRuleId(null)}
          />
        ) : null}
        {cloneRule ? (
          <CreateRuleDialog
            projectId={projectId}
            open
            initialRule={cloneRule}
            onOpenChange={(open) => !open && setCloneRule(null)}
          />
        ) : null}
      </div>
    </DataTableControlsProvider>
  );
}
