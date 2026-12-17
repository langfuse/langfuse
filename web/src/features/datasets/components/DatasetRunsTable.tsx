/* eslint-disable @repo/no-length-as-boolean */
/* eslint-disable react/no-unstable-nested-components */
import { DataTable } from "@/src/components/table/data-table";
import { type LangfuseColumnDef } from "@/src/components/table/types";
import { createDropdownTableColumn } from "@/src/components/design-system/table/columns/createDropdownTableColumn";
import { createLinkTableColumn } from "@/src/components/design-system/table/columns/createLinkTableColumn";
import { useDetailPageLists } from "@/src/features/navigate-detail-pages/DetailPageListsProvider";
import { api } from "@/src/utils/api";
import { formatIntervalSeconds } from "@/src/fns/formatting/formatIntervalSeconds.pure";
import { useQueryParams, withDefault, NumberParam } from "use-query-params";
import { type RouterOutput } from "@/src/utils/types";
import { useEffect, useMemo, useState } from "react";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import { DataTableToolbar } from "@/src/components/table/data-table-toolbar";
import { default as useColumnOrder } from "@/src/features/column-visibility/hooks/useColumnOrder";
import { default as useColumnVisibility } from "@/src/features/column-visibility/hooks/useColumnVisibility";
import {
  type Prisma,
  datasetRunsTableColsWithOptions,
  type ScoreAggregate,
} from "@langfuse/shared";
import { useQueryFilterState } from "@/src/features/filters/hooks/useFilterState";
import { useDebounce } from "@/src/hooks/useDebounce";
import {
  customRowHeightMenu,
  isCompactRowHeight,
  useRowHeightLocalStorage,
} from "@/src/components/table/data-table-row-height-switch";
import { createIOTableColumn } from "@/src/components/design-system/table/columns/createIOTableColumn";
import { Columns3, Trash } from "@langfuse/icons";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { Button } from "@/src/components/ui/button";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { type RowSelectionState } from "@tanstack/react-table";
import { joinTableCoreAndMetrics } from "@/src/components/table/utils/joinTableCoreAndMetrics";
import {
  RESOURCE_METRICS,
  transformAggregatedRunMetricsToChartData,
} from "@/src/features/dashboard/lib/score-analytics-utils";
import {
  compareViewChartDataToDataPoints,
  getCompareViewChartUnit,
} from "@/src/features/dashboard/lib/chart-data-adapters";
import { DatasetCompareChart } from "./DatasetCompareChart/DatasetCompareChart";
import {
  addPrefixToScoreKeys,
  convertScoreColumnsToAnalyticsData,
  scoreFilters,
} from "@/src/features/scores/lib/scoreColumns";
import { CompareViewAdapter } from "@/src/features/scores/adapters/index";
import { getScoreLabelFromKey } from "@/src/features/scores/lib/aggregateScores";
import { useScoreColumns } from "@/src/features/scores/hooks/useScoreColumns";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { createNumberTableColumn } from "@/src/components/design-system/table/columns/createNumberTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from "@/src/components/ui/resizable";
import useSessionStorage from "@/src/components/useSessionStorage";
import { VisualizationFrame } from "@/src/components/design-system/charts/VisualizationFrame/VisualizationFrame";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";

type DatasetRunRowData = {
  id: string;
  name: string;
  createdAt: Date;
  countRunItems: bigint;
  avgLatency: number | undefined;
  avgTotalCost: number | undefined;
  totalCost: number | undefined;
  // scores holds grouped column with individual scores
  runItemScores?: ScoreAggregate | undefined;
  runScores?: ScoreAggregate | undefined;
  description: string;
  metadata: Prisma.JsonValue;
};

const DatasetRunTableMultiSelectAction = ({
  selectedRunIds,
  projectId,
  datasetId,
  setRowSelection,
}: {
  selectedRunIds: string[];
  projectId: string;
  datasetId: string;
  setRowSelection: (value: Record<string, boolean>) => void;
}) => {
  const capture = usePostHogClientCapture();
  const utils = api.useUtils();
  const mutDelete = api.datasets.deleteDatasetRuns.useMutation({
    onSuccess: () => {
      utils.datasets.invalidate();
      setRowSelection({});
    },
  });

  return (
    <ConfirmationDialogController
      title="Please confirm"
      text={`This action cannot be undone and removes all the data associated with ${selectedRunIds.length} dataset run${selectedRunIds.length > 1 ? "s" : ""}.`}
      confirmLabel="Delete Experiments"
      variant="destructive"
      loading={mutDelete.isPending}
      onConfirm={async () => {
        capture("dataset_run:delete_form_submit");
        await mutDelete.mutateAsync({
          projectId,
          datasetId,
          datasetRunIds: selectedRunIds,
        });
      }}
    >
      {({ openDialog }) => (
        <DropdownMenu
          disabled={selectedRunIds.length < 1}
          items={[
            {
              type: "item",
              id: "compare",
              title: "Compare",
              icon: Columns3,
              href: `/project/${projectId}/datasets/${datasetId}/compare?${new URLSearchParams(
                selectedRunIds.map((id) => ["runs", id]),
              ).toString()}`,
            },
            {
              type: "item",
              id: "delete",
              title: "Delete",
              icon: Trash,
              variant: "destructive",
              onClick: openDialog,
            },
          ]}
        >
          {({ getTriggerProps }) => (
            <Button
              {...getTriggerProps({
                onClick: () => capture("dataset_run:compare_view_click"),
              })}
              disabled={selectedRunIds.length < 1}
            >
              Actions ({selectedRunIds.length} selected)
              <DropdownIndicator nudge />
            </Button>
          )}
        </DropdownMenu>
      )}
    </ConfirmationDialogController>
  );
};

type DatasetRunsTableProps = {
  projectId: string;
  datasetId: string;
  selectedMetrics: string[];
  setScoreOptions: (options: { key: string; value: string }[]) => void;
};

function DatasetRunsTableInternal(
  props: DatasetRunsTableProps & {
    openDeleteDatasetRunDialog: (datasetRunId: string) => void;
  },
) {
  const [paginationState, setPaginationState] = useQueryParams({
    pageIndex: withDefault(NumberParam, 0),
    pageSize: withDefault(NumberParam, 50),
  });
  const [selectedRows, setSelectedRows] = useState<RowSelectionState>({});
  const hasDeleteAccess = useHasProjectAccess({
    projectId: props.projectId,
    scope: "datasets:CUD",
  });

  const [userFilterState, setUserFilterState] = useQueryFilterState(
    [],
    "dataset_runs",
    props.projectId,
  );

  const [rowHeight, setRowHeight, rowHeights] = useRowHeightLocalStorage(
    "datasetRuns",
    "s",
  );
  const compactRows = isCompactRowHeight(
    rowHeight,
    rowHeights.mode,
    rowHeights.activeHeightPx,
  );

  // Add panel size state with default size of 30%
  const [chartsPanelSize, setChartsPanelSize] = useSessionStorage<number>(
    "dataset-runs-charts-panel-size",
    30,
  );

  const { setScoreOptions } = props;

  // Filter options for the table
  const datasetRunsFilterOptionsResponse =
    api.datasets.runFilterOptions.useQuery(
      { projectId: props.projectId, datasetId: props.datasetId },
      {
        enabled: Boolean(props.projectId) && Boolean(props.datasetId),
        refetchOnMount: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        staleTime: Infinity,
      },
    );

  const datasetRunsFilterOptions = datasetRunsFilterOptionsResponse.data;

  const transformedFilterOptions = useMemo(() => {
    return datasetRunsTableColsWithOptions(datasetRunsFilterOptions);
  }, [datasetRunsFilterOptions]);

  const setFilterState = useDebounce(setUserFilterState);

  const runs = api.datasets.runsByDatasetId.useQuery(
    {
      projectId: props.projectId,
      datasetId: props.datasetId,
      page: paginationState.pageIndex,
      limit: paginationState.pageSize,
      filter: userFilterState,
    },
    { enabled: Boolean(props.projectId) && Boolean(props.datasetId) },
  );

  const runsMetrics = api.datasets.runsByDatasetIdMetrics.useQuery(
    {
      projectId: props.projectId,
      datasetId: props.datasetId,
      runIds: runs.data?.runs.map((r) => r.id) ?? [],
      filter: userFilterState,
    },
    {
      enabled: runs.isSuccess,
    },
  );

  type DatasetsCoreOutput =
    RouterOutput["datasets"]["runsByDatasetId"]["runs"][number];
  type DatasetsMetricOutput =
    RouterOutput["datasets"]["runsByDatasetIdMetrics"]["runs"][number];

  const runsWithMetrics = joinTableCoreAndMetrics<
    DatasetsCoreOutput,
    DatasetsMetricOutput
  >(runs.data?.runs, runsMetrics.data?.runs);

  const { setDetailPageList } = useDetailPageLists();
  useEffect(() => {
    if (runs.isSuccess) {
      setDetailPageList(
        "datasetRuns",
        runs.data.runs.map((t) => ({ id: t.id })),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runs.isSuccess, runs.data]);

  const { scoreColumns, isLoading: isColumnLoading } =
    useScoreColumns<DatasetRunRowData>({
      displayFormat: "aggregate",
      scoreColumnKey: "runItemScores",
      projectId: props.projectId,
      filter: runs.data?.runs?.length
        ? scoreFilters.forDatasetRunItems({
            datasetRunIds: runs.data.runs.map((r) => r.id),
            datasetId: props.datasetId,
          })
        : [],
      isFilterDataPending: runs.isPending,
    });

  const { scoreColumns: runScoreColumns, isLoading: isRunScoreColumnLoading } =
    useScoreColumns<DatasetRunRowData>({
      scoreColumnKey: "runScores",
      projectId: props.projectId,
      filter: runs.data?.runs?.length
        ? scoreFilters.forDatasetRuns({
            datasetRunIds: runs.data?.runs.map((r) => r.id),
          })
        : [],
      prefix: "Run-level",
      isFilterDataPending: runs.isPending,
    });

  const scoreKeysAndProps = api.scores.getScoreColumns.useQuery(
    {
      projectId: props.projectId,
      filter: runs.data?.runs?.length
        ? scoreFilters.forDatasetRunItems({
            datasetRunIds: runs.data?.runs.map((r) => r.id),
            datasetId: props.datasetId,
          })
        : [],
    },
    {
      enabled: runs.isSuccess,
    },
  );

  const scoreIdToName = useMemo(() => {
    return new Map(
      scoreKeysAndProps.data?.scoreColumns.map((obj) => [obj.key, obj.name]) ??
        [],
    );
  }, [scoreKeysAndProps.data?.scoreColumns]);

  const runAggregatedMetrics = useMemo(() => {
    return transformAggregatedRunMetricsToChartData(
      runsMetrics.data?.runs ?? [],
      scoreIdToName,
    );
  }, [runsMetrics.data, scoreIdToName]);

  const { scoreAnalyticsOptions } = useMemo(
    () =>
      convertScoreColumnsToAnalyticsData(scoreKeysAndProps.data?.scoreColumns),
    [scoreKeysAndProps.data?.scoreColumns],
  );

  useEffect(() => {
    setScoreOptions(scoreAnalyticsOptions);
  }, [scoreAnalyticsOptions, setScoreOptions]);

  const columns: LangfuseColumnDef<DatasetRunRowData>[] = [
    {
      id: "select",
      accessorKey: "select",
      size: 36,
      headerClassName: "first:pl-3",
      cellClassName: "first:pl-3",
      isFixedPosition: true,
      isPinnedLeft: true,
      header: ({ table }) => {
        const checked = (() => {
          if (table.getIsAllPageRowsSelected()) return true;
          if (table.getIsSomePageRowsSelected())
            return "indeterminate" as const;
          return false;
        })();
        return (
          <div className="flex h-full items-center">
            <Checkbox
              checked={checked}
              onCheckedChange={(value) => {
                table.toggleAllPageRowsSelected(!!value);
                if (!value) {
                  setSelectedRows({});
                }
              }}
              aria-label="Select all"
              variant="muted"
            />
          </div>
        );
      },
      cell: ({ row }) => {
        return (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(!!value)}
            aria-label="Select row"
            variant="muted"
          />
        );
      },
    },
    createLinkTableColumn<DatasetRunRowData>({
      accessorKey: "name",
      header: "Name",
      size: 150,
      isFixedPosition: true,
      isPinnedLeft: true,
      getCell: (name, { row }) => {
        if (!name) return undefined;
        return {
          type: "link",
          props: {
            path: `/project/${props.projectId}/datasets/${props.datasetId}/runs/${row.original.id}`,
            value: name,
          },
        };
      },
    }),
    createLinkTableColumn<DatasetRunRowData>({
      accessorKey: "id",
      header: "Id",
      size: 150,
      enableHiding: true,
      defaultHidden: true,
      getCell: (id) => {
        if (!id) return undefined;
        return {
          type: "link",
          props: {
            path: `/project/${props.projectId}/datasets/${props.datasetId}/runs/${id}`,
            value: id,
          },
        };
      },
    }),
    createTextTableColumn<DatasetRunRowData>({
      accessorKey: "description",
      header: "Description",
      size: 300,
      enableHiding: true,
    }),
    createNumberTableColumn<DatasetRunRowData, bigint>({
      accessorKey: "countRunItems",
      header: "Run Items",
      size: 90,
      enableHiding: true,
      formatter: (value) => String(value),
      getValue: (value) =>
        value === null || value === undefined || runsMetrics.isPending
          ? { type: "loading" }
          : value,
    }),
    createNumberTableColumn<DatasetRunRowData>({
      accessorKey: "avgLatency",
      header: "Latency (avg)",
      size: 120,
      enableHiding: true,
      formatter: (value) => formatIntervalSeconds(value),
      getValue: (value) =>
        value === null || value === undefined || runsMetrics.isPending
          ? { type: "loading" }
          : value,
    }),
    createNumberTableColumn<DatasetRunRowData>({
      accessorKey: "avgTotalCost",
      header: "Trace Cost (avg)",
      size: 130,
      enableHiding: true,
      formatter: (value) => formatUsd(value),
      getValue: (value) =>
        value === null || value === undefined || runsMetrics.isPending
          ? { type: "loading" }
          : value,
    }),
    createNumberTableColumn<DatasetRunRowData>({
      accessorKey: "totalCost",
      header: "Trace Cost (sum)",
      size: 130,
      enableHiding: true,
      formatter: (value) => formatUsd(value),
      getValue: (value) =>
        value === null || value === undefined || runsMetrics.isPending
          ? { type: "loading" }
          : value,
    }),
    {
      accessorKey: "runScores",
      header: "Run-Level Scores",
      id: "runScores",
      enableHiding: true,
      defaultHidden: true,
      cell: () => {
        return isRunScoreColumnLoading ? (
          <div className="bg-skeleton h-3 w-1/2 rounded-md" />
        ) : null;
      },
      columns: runScoreColumns,
    },
    {
      accessorKey: "runItemScores",
      header: "Run Item Scores",
      id: "runItemScores",
      enableHiding: true,
      defaultHidden: true,
      cell: () => {
        return isColumnLoading ? (
          <div className="bg-skeleton h-3 w-1/2 rounded-md" />
        ) : null;
      },
      columns: scoreColumns,
    },
    createDateTableColumn<DatasetRunRowData>({
      accessorKey: "createdAt",
      header: "Created",
      size: 150,
      enableHiding: true,
    }),
    createIOTableColumn<DatasetRunRowData>({
      accessorKey: "metadata",
      header: "Metadata",
      size: 200,
      enableHiding: true,
      getCell: (value) => value || undefined,
      singleLine: compactRows,
    }),
    createDropdownTableColumn<DatasetRunRowData, DatasetRunRowData["id"]>({
      id: "actions",
      accessorFn: (row) => row.id,
      header: "Actions",
      size: 70,
      menuTitle: "Actions",
      getMenuItems: (id) =>
        id
          ? [
              {
                type: "item",
                id: "delete",
                title: "Delete",
                icon: Trash,
                disabled: hasDeleteAccess
                  ? undefined
                  : {
                      reason: "You do not have permission to delete this run.",
                    },
                onClick: () => props.openDeleteDatasetRunDialog(id),
              },
            ]
          : [],
    }),
  ];

  const convertToTableRow = (
    item: DatasetsCoreOutput & Partial<DatasetsMetricOutput>,
  ): DatasetRunRowData => {
    return {
      id: item.id,
      name: item.name,
      createdAt: item.createdAt,
      countRunItems: BigInt(item.countRunItems ?? 0),
      avgLatency: item.avgLatency ?? 0,
      avgTotalCost: item.avgTotalCost?.toNumber() ?? 0,
      totalCost: item.totalCost?.toNumber() ?? 0,
      runItemScores: item.scores,
      runScores: item.runScores
        ? addPrefixToScoreKeys(item.runScores, "Run-level")
        : {},
      description: item.description ?? "",
      metadata: item.metadata,
    };
  };

  const [columnVisibility, setColumnVisibility] =
    useColumnVisibility<DatasetRunRowData>(
      `datasetRunColumnVisibility-${props.projectId}`,
      columns,
    );

  const [columnOrder, setColumnOrder] = useColumnOrder<DatasetRunRowData>(
    `datasetRunColumnOrder-${props.projectId}`,
    columns,
  );

  // Check if we have charts to display
  const hasCharts = Boolean(props.selectedMetrics.length);

  return hasCharts ? (
    <ResizablePanelGroup
      orientation="vertical"
      className="h-full"
      onLayoutChanged={(layout) => {
        const charts = layout["dataset-charts"];
        if (charts != null) setChartsPanelSize(charts);
      }}
    >
      <ResizablePanel
        id="dataset-charts"
        defaultSize={`${chartsPanelSize}%`}
        minSize="20%"
        className="overflow-hidden"
      >
        <div className="h-full w-full overflow-x-auto overflow-y-auto p-3">
          <div className="flex h-full w-full gap-4">
            {props.selectedMetrics.map((key) => {
              const title =
                RESOURCE_METRICS.find((metric) => metric.key === key)?.label ??
                getScoreLabelFromKey(key);

              if (!Boolean(runAggregatedMetrics?.size)) {
                return (
                  <div
                    key={key}
                    className="flex h-full max-w-full min-w-80 flex-col gap-2"
                  >
                    <span className="shrink-0 text-sm font-bold">{title}</span>
                    <div className="min-h-[200px] flex-1">
                      <VisualizationFrame
                        content={
                          runsMetrics.isPending
                            ? { type: "loading", progress: { type: "spinner" } }
                            : { type: "empty" }
                        }
                      />
                    </div>
                  </div>
                );
              }

              const adapter = new CompareViewAdapter(runAggregatedMetrics, key);
              const { chartData, chartLabels } = adapter.toChartData();

              const dataPoints = compareViewChartDataToDataPoints(
                chartData,
                chartLabels,
                key,
              );

              const chartType =
                chartLabels.length === 1
                  ? "LINE_TIME_SERIES"
                  : "BAR_TIME_SERIES";

              if (dataPoints.length === 0) {
                return (
                  <div
                    key={key}
                    className="flex h-full max-w-full min-w-80 flex-col gap-2"
                  >
                    <span className="shrink-0 text-sm font-bold">{title}</span>
                    <div className="min-h-[200px] flex-1">
                      <VisualizationFrame
                        content={
                          runsMetrics.isPending
                            ? { type: "loading", progress: { type: "spinner" } }
                            : {
                                type: "empty",
                                description:
                                  "No chart data available for the selected runs.",
                              }
                        }
                      />
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={key}
                  className="flex h-full max-w-full min-w-80 flex-col gap-2"
                >
                  <span className="shrink-0 text-sm font-bold">{title}</span>
                  <div className="min-h-[200px] min-w-0 flex-1">
                    <DatasetCompareChart
                      chartType={chartType}
                      data={dataPoints}
                      unit={getCompareViewChartUnit(key)}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </ResizablePanel>
      <ResizableHandle withHandle className="bg-border" />
      <ResizablePanel
        minSize="40%"
        className="flex h-full flex-1 flex-col overflow-hidden"
      >
        <DataTableToolbar
          columns={columns}
          tableName="dataset-runs"
          filterColumnDefinition={transformedFilterOptions}
          filterState={userFilterState}
          setFilterState={setFilterState}
          columnVisibility={columnVisibility}
          setColumnVisibility={setColumnVisibility}
          columnOrder={columnOrder}
          setColumnOrder={setColumnOrder}
          rowHeight={rowHeight}
          setRowHeight={setRowHeight}
          customRowHeight={customRowHeightMenu(rowHeights)}
          actionButtons={[
            Object.keys(selectedRows).filter((runId) =>
              runs.data?.runs.map((run) => run.id).includes(runId),
            ).length > 0 ? (
              <DatasetRunTableMultiSelectAction
                key="multi-select-action"
                // Exclude items that are not in the current page
                selectedRunIds={Object.keys(selectedRows).filter((runId) =>
                  runs.data?.runs.map((run) => run.id).includes(runId),
                )}
                projectId={props.projectId}
                datasetId={props.datasetId}
                setRowSelection={setSelectedRows}
              />
            ) : null,
          ]}
        />
        <DataTable
          tableName="datasetRuns"
          columns={columns}
          data={(() => {
            if (runs.isPending) return { isLoading: true, isError: false };
            if (runs.isError)
              return {
                isLoading: false,
                isError: true,
                error: runs.error.message,
              };
            return {
              isLoading: false,
              isError: false,
              data: (runsWithMetrics.rows ?? []).map((t) =>
                convertToTableRow(t),
              ),
            };
          })()}
          pagination={{
            totalCount: runs.data?.totalRuns ?? null,
            onChange: setPaginationState,
            state: paginationState,
          }}
          columnVisibility={columnVisibility}
          onColumnVisibilityChange={setColumnVisibility}
          columnOrder={columnOrder}
          onColumnOrderChange={setColumnOrder}
          rowHeight={rowHeight}
          customRowHeightPx={rowHeights.activeHeightPx}
          onCustomRowHeightChange={rowHeights.setCustomPx}
          onSelectRowHeight={setRowHeight}
          rowSelection={selectedRows}
          setRowSelection={setSelectedRows}
        />
      </ResizablePanel>
    </ResizablePanelGroup>
  ) : (
    <>
      <DataTableToolbar
        columns={columns}
        tableName="dataset-runs"
        filterColumnDefinition={transformedFilterOptions}
        filterState={userFilterState}
        setFilterState={setFilterState}
        columnVisibility={columnVisibility}
        setColumnVisibility={setColumnVisibility}
        columnOrder={columnOrder}
        setColumnOrder={setColumnOrder}
        rowHeight={rowHeight}
        setRowHeight={setRowHeight}
        customRowHeight={customRowHeightMenu(rowHeights)}
        actionButtons={[
          Object.keys(selectedRows).filter((runId) =>
            runs.data?.runs.map((run) => run.id).includes(runId),
          ).length > 0 ? (
            // eslint-disable-next-line react/jsx-key
            <DatasetRunTableMultiSelectAction
              // Exclude items that are not in the current page
              selectedRunIds={Object.keys(selectedRows).filter((runId) =>
                runs.data?.runs.map((run) => run.id).includes(runId),
              )}
              projectId={props.projectId}
              datasetId={props.datasetId}
              setRowSelection={setSelectedRows}
            />
          ) : null,
        ]}
      />
      <DataTable
        tableName="datasetRuns"
        columns={columns}
        data={(() => {
          if (runs.isPending) return { isLoading: true, isError: false };
          if (runs.isError)
            return {
              isLoading: false,
              isError: true,
              error: runs.error.message,
            };
          return {
            isLoading: false,
            isError: false,
            data: (runsWithMetrics.rows ?? []).map((t) => convertToTableRow(t)),
          };
        })()}
        pagination={{
          totalCount: runs.data?.totalRuns ?? null,
          onChange: setPaginationState,
          state: paginationState,
        }}
        columnVisibility={columnVisibility}
        onColumnVisibilityChange={setColumnVisibility}
        columnOrder={columnOrder}
        onColumnOrderChange={setColumnOrder}
        rowHeight={rowHeight}
        customRowHeightPx={rowHeights.activeHeightPx}
        onCustomRowHeightChange={rowHeights.setCustomPx}
        onSelectRowHeight={setRowHeight}
        rowSelection={selectedRows}
        setRowSelection={setSelectedRows}
      />
    </>
  );
}

export function DatasetRunsTable(props: DatasetRunsTableProps) {
  const [datasetRunIdToDelete, setDatasetRunIdToDelete] = useState<
    string | null
  >(null);
  const capture = usePostHogClientCapture();
  const utils = api.useUtils();
  const deleteDatasetRun = api.datasets.deleteDatasetRuns.useMutation({
    onSuccess: () => utils.datasets.invalidate(),
  });

  return (
    <ConfirmationDialogController
      title="Please confirm"
      text="This action cannot be undone. Traces linked to this run must be deleted manually."
      confirmLabel="Delete Dataset Run"
      variant="destructive"
      loading={deleteDatasetRun.isPending}
      onConfirm={async () => {
        if (!datasetRunIdToDelete) return;

        capture("dataset_run:delete_form_submit");
        await deleteDatasetRun.mutateAsync({
          projectId: props.projectId,
          datasetId: props.datasetId,
          datasetRunIds: [datasetRunIdToDelete],
        });
      }}
    >
      {({ openDialog }) => (
        <DatasetRunsTableInternal
          {...props}
          openDeleteDatasetRunDialog={(datasetRunId) => {
            capture("dataset_run:delete_form_open");
            setDatasetRunIdToDelete(datasetRunId);
            openDialog();
          }}
        />
      )}
    </ConfirmationDialogController>
  );
}
