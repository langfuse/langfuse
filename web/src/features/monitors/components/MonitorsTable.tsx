/* eslint-disable no-nested-ternary, react/no-unstable-nested-components, @typescript-eslint/no-use-before-define */
import {
  MoreVertical,
  PauseCircle,
  PlayCircle,
  SquarePen,
  TrashIcon,
} from "@langfuse/icons";
import Link from "next/link";
import { useRouter } from "next/router";
import { createContext, useContext, useMemo, useState } from "react";
import { useMediaQuery } from "react-responsive";

import { ConnectedDeleteMonitorDialogController } from "./DeleteMonitorDialogController/ConnectedDeleteMonitorDialogController";
import { IconOnlyButton } from "@/src/components/IconOnlyButton";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { DataTable } from "@/src/components/table/data-table";
import { DataTableControls } from "@/src/components/table/data-table-controls";
import { SearchableTableFilterLayout } from "@/src/components/table/resizable-filter-layout";
import { type LangfuseColumnDef } from "@/src/components/table/types";
import { Button } from "@/src/components/ui/button";
import { getMonitorFilterConfig } from "@/src/features/filters/config/monitors-config";
import { useSidebarFilterState } from "@/src/features/filters/hooks/useSidebarFilterState";
import { useOrderByState } from "@/src/features/orderBy/hooks/useOrderByState";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { default as TagList } from "@/src/features/tag/components/TagList";
import { usePaginationState } from "@/src/hooks/usePaginationState";
import useProjectIdFromURL from "@/src/hooks/useProjectIdFromURL";
import {
  api,
  reportTrpcErrorWithoutToast,
  type RouterInputs,
  type RouterOutputs,
} from "@/src/utils/api";
import { formatInlineActionError } from "@/src/utils/formatInlineActionError";
import { cn } from "@/src/utils/tailwind";
import { type FilterState, TableViewPresetTableName } from "@langfuse/shared";
import {
  type ListMonitorFilter,
  ListMonitorFilterSchema,
  type Monitor,
  MonitorSeveritySchema,
  type UpdateMonitor,
} from "@langfuse/shared/monitors";

import { MonitorSeverityBadge } from "./MonitorSeverityBadge";
import { default as useColumnOrder } from "@/src/features/column-visibility/hooks/useColumnOrder";
import { default as useColumnVisibility } from "@/src/features/column-visibility/hooks/useColumnVisibility";
import { DataTableToolbar } from "@/src/components/table/data-table-toolbar";
import { useTableViewManager } from "@/src/components/table/table-view-presets/hooks/useTableViewManager";
import { useTableViewFilterChange } from "@/src/components/table/table-view-presets/hooks/useTableViewFilterChange";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { toObservedOptions } from "@/src/features/search-bar/lib/observed-options";

import { monitorsFieldRegistry } from "@/src/features/monitors/constants/monitorsSearchRegistry";
import { hasEmptyCheckboxSelection } from "@/src/features/filters/lib/sidebar-filter-actions";

/** monitorsRefetchInterval keeps the list's severity and paused state current without a manual reload. */
const monitorsRefetchInterval = 5_000;

/** rowActionIconColors ramps an inline row-action icon from faint to full foreground, scaling on its own hover. */
const rowActionIconColors =
  "text-foreground/40 transition-[color,transform] group-hover/monitor-row:text-foreground/70 hover:scale-110 hover:text-foreground";

/** MonitorRow is one row of the monitors list, shaped by the `monitors.all` tRPC output. */
type MonitorRow = RouterOutputs["monitors"]["all"]["monitors"][number];

/** MonitorsOrderBy is the order-by argument accepted by the `monitors.all` tRPC query. */
type MonitorsOrderBy = RouterInputs["monitors"]["all"]["orderBy"];

type MonitorsTableCellContextValue = {
  statusErrors: Record<string, string>;
  isStatusPending: boolean;
  onToggleStatus: (monitor: MonitorRow) => void;
};

const MonitorsTableCellContext = createContext<MonitorsTableCellContextValue>({
  statusErrors: {},
  isStatusPending: false,
  onToggleStatus: () => {},
});

function MonitorNameCell({ monitor }: { monitor: MonitorRow }) {
  const { statusErrors } = useContext(MonitorsTableCellContext);
  return (
    <div className="flex min-w-0 flex-col gap-0.5 whitespace-normal">
      <span
        className={cn(
          "text-sm font-bold",
          monitor.severity === "PAUSED" && "opacity-50",
        )}
      >
        {monitor.name}
      </span>
      <FormError message={statusErrors[monitor.id]} announce />
    </div>
  );
}

function MonitorActionsCell({
  monitor,
  projectId,
  hasCUDAccess,
  collapsed,
}: {
  monitor: MonitorRow;
  projectId: string;
  hasCUDAccess: boolean;
  collapsed: boolean;
}) {
  const { isStatusPending, onToggleStatus } = useContext(
    MonitorsTableCellContext,
  );
  return (
    <ConnectedDeleteMonitorDialogController
      itemId={monitor.id}
      monitorName={monitor.name}
      projectId={projectId}
    >
      {({ openDialog, disabledReason }) => (
        <MonitorRowActions
          monitor={monitor}
          projectId={projectId}
          hasCUDAccess={hasCUDAccess}
          collapsed={collapsed}
          isStatusPending={isStatusPending}
          onToggleStatus={() => onToggleStatus(monitor)}
          onDelete={openDialog}
          deleteDisabledReason={disabledReason}
        />
      )}
    </ConnectedDeleteMonitorDialogController>
  );
}

/** MonitorsTable renders the project's monitors as a sortable, filterable, paginated table with row navigation to the edit page. */
export function MonitorsTable() {
  const router = useRouter();
  const projectId = useProjectIdFromURL() ?? "";
  const utils = api.useUtils();
  /** hasCUDAccess gates the edit, pause/resume, and delete row actions behind the alerts:CUD RBAC scope. */
  const hasCUDAccess = useHasProjectAccess({
    projectId,
    scope: "alerts:CUD",
  });
  /** isWiderThanPhone is true at viewports wider than the main nav's drawer breakpoint (768px / Tailwind `md`), the threshold at which the Tags column appears. */
  const isWiderThanPhone = useMediaQuery({ query: "(min-width: 768px)" });

  const [statusErrors, setStatusErrors] = useState<Record<string, string>>({});

  /** statusMutation flips a monitor's status between ACTIVE and PAUSED from the row's pause/resume action. */
  const statusMutation = api.monitors.update.useMutation({
    onMutate: (variables) => {
      setStatusErrors((prev) => {
        if (!(variables.id in prev)) return prev;
        const next = { ...prev };
        delete next[variables.id];
        return next;
      });
    },
    onSuccess: async () => {
      await utils.monitors.invalidate();
    },
    onError: (error, variables) => {
      reportTrpcErrorWithoutToast(error, "monitors");
      const fallback =
        variables.status === "PAUSED"
          ? "Couldn't pause the alert. Try again."
          : "Couldn't resume the alert. Try again.";
      setStatusErrors((prev) => ({
        ...prev,
        [variables.id]: formatInlineActionError(error, fallback),
      }));
    },
  });

  /** paginationState is the bound page index + size, defaulting to 50 per page and synced to the `pageIndex`/`pageSize` URL params. */
  const [paginationState, setPaginationState] = usePaginationState(0, 50, {
    page: "pageIndex",
    limit: "pageSize",
  });

  /** orderByState is the bound table sort, defaulting to severity descending. */
  const [orderByState, setOrderByState] = useOrderByState({
    column: "severity",
    order: "DESC",
  });

  /** filterOptions loads the project's sidebar filter dictionary (severity values, tag list). */
  const filterOptions = api.monitors.getFilterOptions.useQuery(
    { projectId },
    {
      enabled: Boolean(projectId),
      trpc: { context: { skipBatch: true } },
      refetchOnMount: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      staleTime: Infinity,
    },
  );

  /** newFilterOptions reshapes filterOptions into the {value, displayValue} rows the sidebar expects, hiding UNKNOWN so the user sees a single "NO DATA" choice. */
  const newFilterOptions = useMemo(
    () => ({
      severity: MonitorSeveritySchema.options
        // Hide UNKNOWN; it's merged with NO_DATA at the backend so the user
        // sees a single "NO DATA" checkbox.
        .filter((value) => value !== "UNKNOWN")
        .toReversed()
        .map((value) => ({
          value,
          displayValue: value.replace(/_/g, " "),
        })),
      tags: filterOptions.data?.tags.map((t) => ({ value: t.value })) ?? [],
      evaluatorId: filterOptions.data?.evaluators ?? [],
    }),
    [filterOptions.data],
  );

  const monitorFilterConfig = useMemo(
    () =>
      getMonitorFilterConfig((filterOptions.data?.evaluators.length ?? 0) > 0),
    [filterOptions.data?.evaluators.length],
  );

  /** queryFilter is the bound sidebar filter state, synced to the URL and to session storage per project. */
  const { viewControllersRef, onExplicitFilterStateChange } =
    useTableViewFilterChange();
  const queryFilter = useSidebarFilterState(
    monitorFilterConfig,
    newFilterOptions,
    {
      onExplicitFilterStateChange,
      loading: filterOptions.isPending,
      stateLocation: "urlAndSessionStorage",
      sessionFilterContextId: projectId ?? null,
    },
  );

  const monitorFilter = useMemo(
    () => filterStateToListMonitorFilter(queryFilter.filterState),
    [queryFilter.filterState],
  );

  /** monitors loads the paginated, filtered, sorted page of monitors from the server. */
  const monitors = api.monitors.all.useQuery(
    {
      projectId,
      orderBy: orderByState as MonitorsOrderBy,
      filter: monitorFilter,
      page: paginationState.pageIndex + 1,
      limit: paginationState.pageSize,
    },
    {
      enabled: Boolean(projectId),
      trpc: { context: { skipBatch: true } },
      refetchInterval: monitorsRefetchInterval,
    },
  );

  const { mutate: mutateStatus, isPending: isStatusPending } = statusMutation;
  const tableCellContext = useMemo<MonitorsTableCellContextValue>(
    () => ({
      statusErrors,
      isStatusPending,
      onToggleStatus: (monitor) =>
        mutateStatus(buildStatusToggleUpdate(monitor)),
    }),
    [isStatusPending, mutateStatus, statusErrors],
  );

  /** columns is the DataTable column schema, conditionally including Tags on viewports wider than a phone. */
  const columns: LangfuseColumnDef<MonitorRow>[] = useMemo(
    () => [
      {
        accessorKey: "severity",
        header: "Severity",
        id: "severity",
        enableSorting: true,
        enableResizing: false,
        size: 100,
        minSize: 100,
        maxSize: 100,
        loadingCell: (
          <div className="bg-skeleton h-6 w-20 shrink-0 rounded-sm" />
        ),
        cell: ({ row }) => (
          <MonitorSeverityBadge severity={row.original.severity} />
        ),
      },
      {
        accessorKey: "name",
        header: "Name",
        id: "name",
        enableSorting: true,
        enableResizing: false,
        isFlexWidth: true,
        cell: ({ row }) => <MonitorNameCell monitor={row.original} />,
      },
      ...(isWiderThanPhone
        ? [
            {
              accessorKey: "tags",
              header: "Tags",
              id: "tags",
              enableSorting: false,
              enableResizing: false,
              size: 250,
              minSize: 250,
              maxSize: 250,
              cell: ({ row }) => (
                <div
                  className={cn(
                    "flex flex-wrap gap-1",
                    row.original.severity === "PAUSED" && "opacity-50",
                  )}
                >
                  <TagList
                    selectedTags={row.original.tags ?? []}
                    isLoading={false}
                    viewOnly
                  />
                </div>
              ),
            } satisfies LangfuseColumnDef<MonitorRow>,
          ]
        : []),
      {
        accessorKey: "actions",
        header: "Actions",
        id: "actions",
        enableSorting: false,
        enableResizing: false,
        size: 120,
        minSize: 120,
        maxSize: 120,
        cell: ({ row }) => (
          <MonitorActionsCell
            monitor={row.original}
            projectId={projectId}
            hasCUDAccess={hasCUDAccess}
            collapsed={!isWiderThanPhone}
          />
        ),
      },
    ],
    [hasCUDAccess, isWiderThanPhone, projectId],
  );

  const [columnVisibility, setColumnVisibility] =
    useColumnVisibility<MonitorRow>("monitorsColumnVisibility", columns);
  const [columnOrder, setColumnOrder] = useColumnOrder<MonitorRow>(
    "monitorsColumnOrder",
    columns,
  );
  const { isLoading: isViewLoading, ...viewControllers } = useTableViewManager({
    tableName: TableViewPresetTableName.Monitors,
    projectId,
    stateUpdaters: {
      setColumnOrder,
      setColumnVisibility,
      setOrderBy: setOrderByState,
      setFilters: (filters) =>
        queryFilter.setFilterState(filters, { origin: "saved_view" }),
      setExpandedFilters: queryFilter.onExpandedChange,
    },
    validationContext: {
      columns,
      filterColumnDefinition: monitorFilterConfig.columnDefinitions,
      expandableFilterColumns: monitorFilterConfig.facets.map(
        (facet) => facet.column,
      ),
    },
    currentFilterState: queryFilter.explicitFilterState,
    currentExpandedFilters: queryFilter.expanded,
  });
  viewControllersRef.current = viewControllers;
  const handleColumnOrderChange: typeof setColumnOrder = (next) => {
    const value = typeof next === "function" ? next(columnOrder) : next;
    viewControllers.handleUserStateChange(columnOrder, value);
    setColumnOrder(value);
  };
  const handleColumnVisibilityChange: typeof setColumnVisibility = (next) => {
    const value = typeof next === "function" ? next(columnVisibility) : next;
    viewControllers.handleUserStateChange(columnVisibility, value);
    setColumnVisibility(value);
  };

  return (
    <div className="flex h-full w-full flex-col">
      <SearchableTableFilterLayout
        search={
          <TableSearchBar
            size="large"
            key={`${projectId}:${viewControllers.filterEditorResetKey}:${queryFilter.draftResetKey}`}
            projectId={projectId}
            tableName="monitors"
            registry={monitorsFieldRegistry(monitorFilterConfig)}
            filterState={queryFilter.searchBarFilterState}
            setFilterState={queryFilter.setFilterState}
            observed={toObservedOptions(
              newFilterOptions,
              filterOptions.isPending,
            )}
            isV4={false}
          />
        }
        toolbar={
          <DataTableToolbar
            tableName="monitors"
            columns={columns}
            filterState={queryFilter.explicitFilterState}
            columnVisibility={columnVisibility}
            setColumnVisibility={handleColumnVisibilityChange}
            columnOrder={columnOrder}
            setColumnOrder={handleColumnOrderChange}
            orderByState={orderByState}
            isV4={false}
            viewConfig={{
              tableName: TableViewPresetTableName.Monitors,
              projectId,
              controllers: viewControllers,
            }}
          />
        }
      >
        <DataTableControls
          key={viewControllers.filterEditorResetKey}
          queryFilter={queryFilter}
        />
        <div className="flex flex-1 flex-col overflow-hidden">
          <MonitorsTableCellContext.Provider value={tableCellContext}>
            <DataTable
              tableName="monitors"
              columns={columns}
              data={
                monitors.isLoading || isViewLoading
                  ? { isLoading: true, isError: false }
                  : monitors.isError
                    ? {
                        isLoading: false,
                        isError: true,
                        error: monitors.error.message,
                      }
                    : {
                        isLoading: false,
                        isError: false,
                        data: monitors.data?.monitors ?? [],
                      }
              }
              orderBy={orderByState}
              setOrderBy={(next) => {
                viewControllers.handleUserStateChange(orderByState, next);
                setOrderByState(next);
              }}
              columnOrder={columnOrder}
              onColumnOrderChange={handleColumnOrderChange}
              columnVisibility={columnVisibility}
              onColumnVisibilityChange={handleColumnVisibilityChange}
              pagination={{
                totalCount: monitors.data?.totalCount ?? null,
                onChange: setPaginationState,
                state: paginationState,
              }}
              onRowClick={(row) => {
                router.push(monitorHref(projectId, row.id));
              }}
              getRowClassName={() => "group/monitor-row"}
              cellPadding="comfortable"
            />
          </MonitorsTableCellContext.Provider>
        </div>
      </SearchableTableFilterLayout>
    </div>
  );
}

/** MonitorRowActions renders the per-row edit, pause/resume, and delete controls, collapsing into a kebab menu on narrow viewports. */
function MonitorRowActions({
  monitor,
  projectId,
  hasCUDAccess,
  collapsed,
  isStatusPending,
  onToggleStatus,
  onDelete,
  deleteDisabledReason,
}: {
  monitor: MonitorRow;
  projectId: string;
  hasCUDAccess: boolean;
  collapsed: boolean;
  isStatusPending: boolean;
  /** onToggleStatus flips the monitor between ACTIVE and PAUSED. */
  onToggleStatus: () => void;
  onDelete: () => void;
  deleteDisabledReason?: string;
}) {
  const isPaused = monitor.status === "PAUSED";
  const permissionDenied = hasCUDAccess
    ? undefined
    : { reason: "You don't have permission to manage this alert." };

  return (
    <div
      className={collapsed ? undefined : "flex items-center gap-0"}
      onClick={(e) => e.stopPropagation()}
    >
      {collapsed ? (
        <DropdownMenu
          ariaLabel="Alert actions"
          items={[
            {
              type: "item",
              id: "toggle-status",
              title: isPaused ? "Resume" : "Pause",
              icon: isPaused ? PlayCircle : PauseCircle,
              disabled:
                permissionDenied ??
                (isStatusPending
                  ? { reason: "The alert status is being updated." }
                  : undefined),
              onClick: onToggleStatus,
            },
            {
              type: "item",
              id: "edit",
              title: "Edit",
              icon: SquarePen,
              disabled: permissionDenied,
              href: monitorHref(projectId, monitor.id),
            },
            {
              type: "item",
              id: "delete",
              title: "Delete",
              icon: TrashIcon,
              disabled: deleteDisabledReason
                ? { reason: deleteDisabledReason }
                : undefined,
              onClick: onDelete,
            },
          ]}
        >
          {({ getTriggerProps }) => (
            <Button
              {...getTriggerProps()}
              size="xs"
              variant="ghost"
              aria-label="Alert actions"
            >
              <MoreVertical size="sm" color="default" />
            </Button>
          )}
        </DropdownMenu>
      ) : (
        <>
          <Button
            variant="ghost"
            size="icon"
            disabled={!hasCUDAccess || isStatusPending}
            aria-label={isPaused ? "Resume alert" : "Pause alert"}
            title={isPaused ? "Resume" : "Pause"}
            className={rowActionIconColors}
            onClick={onToggleStatus}
          >
            {isPaused ? (
              <PlayCircle size="lg" color="default" aria-hidden="true" />
            ) : (
              <PauseCircle size="lg" color="default" aria-hidden="true" />
            )}
          </Button>
          <Button
            asChild
            variant="ghost"
            size="icon"
            disabled={!hasCUDAccess}
            aria-label="Edit alert"
            title="Edit"
            className={rowActionIconColors}
          >
            <Link href={monitorHref(projectId, monitor.id)}>
              <SquarePen size="base" color="default" aria-hidden="true" />
            </Link>
          </Button>
          <IconOnlyButton
            icon={<TrashIcon size="base" />}
            label="Delete"
            aria-label="delete"
            disabledReason={deleteDisabledReason}
            variant="ghost"
            size="icon"
            className={rowActionIconColors}
            onClick={onDelete}
          />
        </>
      )}
    </div>
  );
}

/** filterStateToListMonitorFilter expands NO_DATA to (NO_DATA, UNKNOWN) on the severity column. */
const filterStateToListMonitorFilter = (
  state: FilterState,
): ListMonitorFilter => {
  const emptyColumns = new Set(
    state
      .filter((filter) => hasEmptyCheckboxSelection(state, filter.column))
      .map((filter) => filter.column),
  );
  // The monitor API allows only one filter per column. Excluding every
  // severity is a valid contradiction, independent of loaded facet options.
  const requestState: FilterState =
    emptyColumns.size > 0
      ? [
          ...state.filter(
            (filter) =>
              !emptyColumns.has(filter.column) && filter.column !== "severity",
          ),
          {
            column: "severity",
            type: "stringOptions",
            operator: "none of",
            value: MonitorSeveritySchema.options,
          },
        ]
      : state;
  const parsed = ListMonitorFilterSchema.safeParse(requestState);
  if (!parsed.success) return [];
  return parsed.data.map((row) => {
    if (
      row.column === "severity" &&
      row.value.includes("NO_DATA") &&
      !row.value.includes("UNKNOWN")
    ) {
      return { ...row, value: [...row.value, "UNKNOWN"] };
    }
    return row;
  });
};

/** monitorHref is the project-scoped path to a monitor's page, the row-click and edit-action target. */
const monitorHref = (projectId: string, monitorId: string): string =>
  `/project/${projectId}/alerts/${encodeURIComponent(monitorId)}`;

/** buildStatusToggleUpdate returns a full update payload with only the status flipped between ACTIVE and PAUSED. */
const buildStatusToggleUpdate = (monitor: Monitor): UpdateMonitor => ({
  id: monitor.id,
  projectId: monitor.projectId,
  view: monitor.view,
  filters: monitor.filters,
  metric: monitor.metric,
  window: monitor.window,
  thresholdOperator: monitor.thresholdOperator,
  alertThreshold: monitor.alertThreshold,
  warningThreshold: monitor.warningThreshold,
  noData: monitor.noData,
  renotify: monitor.renotify,
  notifyOnRecovery: monitor.notifyOnRecovery,
  name: monitor.name,
  tags: monitor.tags,
  triggerIds: monitor.triggerIds,
  status: monitor.status === "PAUSED" ? "ACTIVE" : "PAUSED",
});

/** @internal */
export const __test = {
  filterStateToListMonitorFilter,
  buildStatusToggleUpdate,
  monitorHref,
  monitorsRefetchInterval,
  MonitorRowActions,
};
