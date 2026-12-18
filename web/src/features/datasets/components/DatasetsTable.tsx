/* eslint-disable no-nested-ternary, react/no-unstable-nested-components */
/* eslint-disable @repo/no-null-render */
import { IconOnlyButton } from "@/src/components/IconOnlyButton";
import { DataTable } from "@/src/components/table/data-table";
import { type LangfuseColumnDef } from "@/src/components/table/types";
import { DeleteDatasetDialogController } from "@/src/features/datasets/components/DeleteDatasetDialogController";
import { DatasetSchemaHoverCard } from "@/src/features/datasets/components/DatasetSchemaHoverCard";
import { UpdateDatasetDialogController } from "@/src/features/datasets/components/UpdateDatasetDialogController";
import { useDetailPageLists } from "@/src/features/navigate-detail-pages/DetailPageListsProvider";
import { api } from "@/src/utils/api";
import { withDefault, useQueryParam, StringParam } from "use-query-params";
import { type RouterOutput } from "@/src/utils/types";
import { useEffect, useMemo, useState } from "react";
import { default as useColumnOrder } from "@/src/features/column-visibility/hooks/useColumnOrder";
import { default as useColumnVisibility } from "@/src/features/column-visibility/hooks/useColumnVisibility";
import { DataTableToolbar } from "@/src/components/table/data-table-toolbar";
import {
  TableViewPresetTableName,
  type Prisma,
  ActionId,
  BatchActionType,
  BatchExportTableName,
} from "@langfuse/shared";
import { createIOTableColumn } from "@/src/components/design-system/table/columns/createIOTableColumn";
import {
  type CustomRowHeightControl,
  customRowHeightMenu,
  isCompactRowHeight,
  useRowHeightLocalStorage,
} from "@/src/components/table/data-table-row-height-switch";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { createFolderKeyTableColumn } from "@/src/components/design-system/table/columns/createFolderKeyTableColumn";
import { createNumberTableColumn } from "@/src/components/design-system/table/columns/createNumberTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { joinTableCoreAndMetrics } from "@/src/components/table/utils/joinTableCoreAndMetrics";
import { useTableViewManager } from "@/src/components/table/table-view-presets/hooks/useTableViewManager";
import { useFolderPagination } from "@/src/features/folders/hooks/useFolderPagination";
import { FolderBreadcrumb } from "@/src/features/folders/components/FolderBreadcrumb";
import { buildFullPath } from "@/src/features/folders/utils";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import {
  createDatasetsTableStore,
  toFolderRowId,
  type DatasetsTableStore,
} from "@/src/features/datasets/store/datasetsTableStore";
import { useDatasetsTableSelectionSync } from "@/src/features/datasets/hooks/useDatasetsTableSelectionSync";
import { SelectionBarSlotProvider } from "@/src/components/design-system/SelectionBarSlotProvider/SelectionBarSlotProvider";
import { useStore } from "zustand";
import { TableSelectionManager } from "@/src/features/table/components/TableSelectionManager";
import { TableActionMenu } from "@/src/features/table/components/TableActionMenu";
import type { TableAction } from "@/src/features/table/types";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Pen, Trash } from "@langfuse/icons";

type DatasetTableRow = {
  id: string;
  key: {
    id: string;
    name: string; // Display name (segment only)
  };
  isFolder: boolean;
  folderPath: string; // Full name-based path for folder navigation and dataset updates
  description?: string | null;
  createdAt?: Date | null;
  lastRunAt: Date | null;
  countItems: number | null;
  countRuns: number | null;
  metadata: Prisma.JsonValue | null;
  inputSchema?: Prisma.JsonValue | null;
  expectedOutputSchema?: Prisma.JsonValue | null;
};

type DatasetTableViewControllers = Pick<
  ReturnType<typeof useTableViewManager>,
  | "applyViewState"
  | "selectedViewId"
  | "appliedViewId"
  | "handleSetViewId"
  | "handleUserStateChange"
  | "viewUpdateTarget"
  | "filterEditorResetKey"
>;

function createRow(
  data: Partial<DatasetTableRow> & {
    key: {
      id: string;
      name: string;
    };
    folderPath: string;
    isFolder: boolean;
  },
): DatasetTableRow {
  return {
    id: data.isFolder ? toFolderRowId(data.folderPath) : data.key.id,
    description: null,
    createdAt: null,
    lastRunAt: null,
    countItems: null,
    countRuns: null,
    metadata: null,
    inputSchema: null,
    expectedOutputSchema: null,
    ...data,
  };
}

function DatasetsMultiSelectActionMenu({
  currentFolderPath,
  pageIndex,
  pageSize,
  projectId,
  searchQuery,
  store,
  totalCount,
  onBatchDeleteQueued,
}: {
  currentFolderPath: string | undefined;
  pageIndex: number;
  pageSize: number;
  projectId: string;
  searchQuery: string | null;
  store: DatasetsTableStore;
  totalCount: number | null;
  onBatchDeleteQueued: () => void;
}) {
  const selectAll = useStore(store, (state) => state.selectAll);
  const setSelectAll = useStore(store, (state) => state.actions.setSelectAll);
  const selectedCount = useStore(
    store,
    (state) => state.selectedPageRowIds.length,
  );
  const clearSelection = useStore(
    store,
    (state) => state.actions.clearSelection,
  );
  const deleteSelected = useStore(
    store,
    (state) => state.actions.deleteSelected,
  );
  const capture = usePostHogClientCapture();
  const utils = api.useUtils();
  const deleteManyMutation = api.datasets.deleteMany.useMutation({
    onSuccess: (data) => {
      if (data.deletedCount === null) {
        onBatchDeleteQueued();
      }
    },
    onSettled: () => {
      utils.datasets.invalidate();
    },
  });

  if (selectedCount === 0 && !selectAll) return null;

  const tableActions: TableAction[] = [
    {
      id: ActionId.DatasetDelete,
      type: BatchActionType.Delete,
      label: "Delete",
      description:
        "This action cannot be undone. Selected folders delete all datasets contained in them.",
      accessCheck: {
        scope: "datasets:CUD",
      },
      execute: ({ projectId }) =>
        deleteSelected({
          projectId,
          deleteMany: deleteManyMutation.mutateAsync,
          capture,
          scope: { folderPath: currentFolderPath, searchQuery },
        }),
    },
  ];

  return (
    <TableActionMenu
      projectId={projectId}
      actions={tableActions}
      tableName={BatchExportTableName.Datasets}
      selectionScope="crossPage"
      selection={{
        selectAll,
        onSelectAll: () => setSelectAll(true),
        selectedCount,
        pageSelectedCount: selectedCount,
        pageSize,
        pageIndex,
        totalCount,
        hasNextPage: false,
        isApproximate: true,
      }}
      onClearSelection={clearSelection}
    />
  );
}

function DatasetsTableToolbar({
  columnOrder,
  columnVisibility,
  columns,
  currentFolderPath,
  paginationState,
  projectId,
  rowHeight,
  customRowHeight,
  searchQuery,
  setColumnOrder,
  setColumnVisibility,
  setRowHeight,
  setSearchQuery,
  store,
  totalCount,
  viewControllers,
  onBatchDeleteQueued,
}: {
  columnOrder: ReturnType<typeof useColumnOrder<DatasetTableRow>>[0];
  columnVisibility: ReturnType<typeof useColumnVisibility<DatasetTableRow>>[0];
  columns: LangfuseColumnDef<DatasetTableRow>[];
  currentFolderPath: string | undefined;
  paginationState: { pageIndex: number; pageSize: number };
  projectId: string;
  rowHeight: ReturnType<typeof useRowHeightLocalStorage>[0];
  customRowHeight: CustomRowHeightControl;
  searchQuery: string | null;
  setColumnOrder: ReturnType<typeof useColumnOrder<DatasetTableRow>>[1];
  setColumnVisibility: ReturnType<
    typeof useColumnVisibility<DatasetTableRow>
  >[1];
  setRowHeight: ReturnType<typeof useRowHeightLocalStorage>[1];
  setSearchQuery: (query: string | null) => void;
  store: DatasetsTableStore;
  totalCount: number | null;
  viewControllers: DatasetTableViewControllers;
  onBatchDeleteQueued: () => void;
}) {
  return (
    <DataTableToolbar
      columns={columns}
      columnVisibility={columnVisibility}
      setColumnVisibility={setColumnVisibility}
      columnOrder={columnOrder}
      setColumnOrder={setColumnOrder}
      rowHeight={rowHeight}
      setRowHeight={setRowHeight}
      customRowHeight={customRowHeight}
      searchConfig={{
        metadataSearchFields: ["Name"],
        updateQuery: setSearchQuery,
        currentQuery: searchQuery ?? undefined,
        tableAllowsFullTextSearch: false,
        setSearchType: undefined,
        searchType: undefined,
      }}
      currentSearchQuery={searchQuery ?? ""}
      isV4={false}
      viewConfig={{
        tableName: TableViewPresetTableName.Datasets,
        projectId,
        controllers: viewControllers,
      }}
      actionButtons={[
        <DatasetsMultiSelectActionMenu
          key="datasets-multi-select-delete"
          currentFolderPath={currentFolderPath}
          pageIndex={paginationState.pageIndex}
          pageSize={paginationState.pageSize}
          projectId={projectId}
          searchQuery={searchQuery}
          store={store}
          totalCount={totalCount}
          onBatchDeleteQueued={onBatchDeleteQueued}
        />,
      ]}
    />
  );
}

export function DatasetsTable(props: { projectId: string }) {
  const { setDetailPageList } = useDetailPageLists();
  const [rowHeight, setRowHeight, rowHeights] = useRowHeightLocalStorage(
    "datasets",
    "s",
  );
  const compactRows = isCompactRowHeight(
    rowHeight,
    rowHeights.mode,
    rowHeights.activeHeightPx,
  );
  const [datasetsTableStore] = useState(() => createDatasetsTableStore());
  const [batchDeleteQueuedBanner, setBatchDeleteQueuedBanner] = useState(false);

  const {
    paginationState,
    currentFolderPath,
    navigateToFolder,
    resetPaginationAndFolder,
    setPaginationAndFolderState,
  } = useFolderPagination();

  const [searchQuery, setSearchQuery] = useQueryParam(
    "search",
    withDefault(StringParam, null),
  );

  // Reset pagination when search query changes
  useEffect(() => {
    resetPaginationAndFolder();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  const datasets = api.datasets.allDatasets.useQuery({
    projectId: props.projectId,
    searchQuery,
    page: paginationState.pageIndex,
    limit: paginationState.pageSize,
    pathPrefix: currentFolderPath,
  });

  const metrics = api.datasets.allDatasetsMetrics.useQuery(
    {
      projectId: props.projectId,
      datasetIds: datasets.data?.datasets.map((t) => t.id) ?? [],
    },
    {
      enabled: datasets.isSuccess,
    },
  );

  useEffect(() => {
    if (datasets.isSuccess) {
      setDetailPageList(
        "datasets",
        datasets.data.datasets.map((t) => ({ id: t.id })),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasets.isSuccess, datasets.data]);

  const { selectActionColumn } = TableSelectionManager<DatasetTableRow>({
    projectId: props.projectId,
    tableName: "datasets",
    setSelectedRows: datasetsTableStore.getState().actions.setRowSelection,
    setSelectAll: datasetsTableStore.getState().actions.setSelectAll,
    selectionStore: datasetsTableStore,
  });

  const columns: LangfuseColumnDef<DatasetTableRow>[] = [
    selectActionColumn,
    createFolderKeyTableColumn<DatasetTableRow, DatasetTableRow["key"]>({
      accessorKey: "key",
      header: "Name",
      size: 150,
      isFixedPosition: true,
      getCell: (key, { row }) => {
        if (!key) return undefined;
        const rowData = row.original;

        if (rowData.isFolder) {
          return {
            type: "folder",
            name: key.name,
            onClick: () => navigateToFolder(rowData.folderPath),
          };
        }

        return {
          type: "link",
          props: {
            path: `/project/${props.projectId}/datasets/${encodeURIComponent(key.id)}/items`,
            value: key.name,
          },
        };
      },
    }),
    createTextTableColumn<DatasetTableRow>({
      accessorKey: "description",
      header: "Description",
      enableHiding: true,
      size: 200,
    }),
    createNumberTableColumn<DatasetTableRow>({
      accessorKey: "countItems",
      header: "Items",
      enableHiding: true,
      size: 60,
      formatter: (value) => String(value),
    }),
    createNumberTableColumn<DatasetTableRow>({
      accessorKey: "countRuns",
      header: "Experiments",
      enableHiding: true,
      size: 60,
      formatter: (value) => String(value),
    }),
    createDateTableColumn<DatasetTableRow>({
      accessorKey: "createdAt",
      header: "Created",
      enableHiding: true,
      size: 150,
    }),
    createDateTableColumn<DatasetTableRow>({
      accessorKey: "lastRunAt",
      header: "Last Run",
      enableHiding: true,
      size: 150,
    }),
    {
      accessorKey: "inputSchema",
      header: "Input Schema",
      id: "inputSchema",
      enableHiding: true,
      size: 80,
      cell: ({ row }) => {
        const inputSchema: DatasetTableRow["inputSchema"] =
          row.getValue("inputSchema");

        if (!inputSchema) return null;

        return (
          <DatasetSchemaHoverCard schema={inputSchema} schemaType="input" />
        );
      },
    },
    {
      accessorKey: "expectedOutputSchema",
      header: "Expected Output Schema",
      id: "expectedOutputSchema",
      enableHiding: true,
      size: 90,
      cell: ({ row }) => {
        const expectedOutputSchema: DatasetTableRow["expectedOutputSchema"] =
          row.getValue("expectedOutputSchema");

        if (!expectedOutputSchema) return null;

        return (
          <DatasetSchemaHoverCard
            schema={expectedOutputSchema}
            schemaType="expectedOutput"
          />
        );
      },
    },
    createIOTableColumn<DatasetTableRow>({
      accessorKey: "metadata",
      header: "Metadata",
      enableHiding: true,
      size: 300,
      getCell: (value) => value || undefined,
      singleLine: compactRows,
    }),
    {
      id: "actions",
      accessorKey: "actions",
      header: "Actions",
      size: 70,
      cell: ({ row }) => {
        const key: DatasetTableRow["key"] = row.getValue("key");

        if (row.original.isFolder) {
          return null;
        }

        return (
          <div className="flex items-center gap-1">
            <UpdateDatasetDialogController
              projectId={props.projectId}
              datasetId={key.id}
              datasetName={row.original.folderPath}
              datasetDescription={row.getValue("description") ?? undefined}
              datasetMetadata={row.getValue("metadata") ?? undefined}
              datasetInputSchema={row.original.inputSchema ?? undefined}
              datasetExpectedOutputSchema={
                row.original.expectedOutputSchema ?? undefined
              }
              source="table-single-row"
            >
              {({ disabled, openDialog }) => (
                <IconOnlyButton
                  icon={<Pen size="base" />}
                  label="Edit"
                  aria-label="edit"
                  disabledReason={disabled?.reason}
                  variant="ghost"
                  size="icon-xs"
                  onClick={(event) => {
                    event.stopPropagation();
                    openDialog();
                  }}
                />
              )}
            </UpdateDatasetDialogController>
            <DeleteDatasetDialogController
              projectId={props.projectId}
              datasetId={key.id}
              datasetName={row.original.folderPath}
              source="table-single-row"
            >
              {({ disabled, openDialog }) => (
                <IconOnlyButton
                  icon={<Trash size="base" />}
                  label="Delete"
                  aria-label="delete"
                  disabledReason={disabled?.reason}
                  variant="ghost"
                  size="icon-xs"
                  onClick={(event) => {
                    event.stopPropagation();
                    openDialog();
                  }}
                />
              )}
            </DeleteDatasetDialogController>
          </div>
        );
      },
    },
  ];

  type CoreOutput = RouterOutput["datasets"]["allDatasets"]["datasets"][number];
  type MetricsOutput =
    RouterOutput["datasets"]["allDatasetsMetrics"]["metrics"][number];

  const datasetsDatasetTableRow = joinTableCoreAndMetrics<
    CoreOutput,
    MetricsOutput
  >(datasets.data?.datasets, metrics.data?.metrics);

  const [columnVisibility, setColumnVisibility] =
    useColumnVisibility<DatasetTableRow>("datasetsColumnVisibility", columns);

  const [columnOrder, setColumnOrder] = useColumnOrder<DatasetTableRow>(
    "datasetsColumnOrder",
    columns,
  );

  const { isLoading: isViewLoading, ...viewControllers } = useTableViewManager({
    tableName: TableViewPresetTableName.Datasets,
    projectId: props.projectId,
    stateUpdaters: {
      setColumnOrder: setColumnOrder,
      setColumnVisibility: setColumnVisibility,
      setSearchQuery: setSearchQuery,
    },
    validationContext: {
      columns,
    },
  });

  // Backend returns folder representatives with row_type metadata
  const processedRowData = useMemo(() => {
    if (!datasetsDatasetTableRow.rows)
      return { ...datasetsDatasetTableRow, rows: [] };

    const combinedRows: DatasetTableRow[] = [];

    for (const dataset of datasetsDatasetTableRow.rows) {
      const isFolder = dataset.row_type === "folder";
      const itemName = dataset.name; // Backend returns folder segment name for folders
      const folderPath = buildFullPath(currentFolderPath, itemName);

      combinedRows.push(
        createRow({
          key: {
            id: dataset.id,
            name: dataset.name,
          },
          folderPath,
          isFolder,
          ...(isFolder
            ? {}
            : {
                description: dataset.description,
                createdAt: dataset.createdAt,
                lastRunAt: dataset.lastRunAt,
                countItems: dataset.countDatasetItems,
                countRuns: dataset.countDatasetRuns,
                metadata: dataset.metadata,
                inputSchema: dataset.inputSchema,
                expectedOutputSchema: dataset.expectedOutputSchema,
              }),
        }),
      );
    }

    return {
      ...datasetsDatasetTableRow,
      rows: combinedRows,
    };
  }, [datasetsDatasetTableRow, currentFolderPath]);

  const pageRowIds = useMemo(
    () => processedRowData.rows.map((row) => row.id),
    [processedRowData.rows],
  );

  const selectAll = useStore(datasetsTableStore, (state) => state.selectAll);

  useDatasetsTableSelectionSync({
    store: datasetsTableStore,
    pageRowIds,
    totalCount: datasets.data?.totalDatasets ?? null,
    currentFolderPath,
    searchQuery,
  });

  const handleSearchQueryChange = (query: string | null) => {
    viewControllers.handleUserStateChange(searchQuery ?? "", query ?? "");
    setSearchQuery(query);
  };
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
    <SelectionBarSlotProvider>
      <>
        {currentFolderPath && (
          <FolderBreadcrumb
            currentFolderPath={currentFolderPath}
            navigateToFolder={navigateToFolder}
          />
        )}
        <DatasetsTableToolbar
          key={`${props.projectId}:${viewControllers.filterEditorResetKey}`}
          columns={columns}
          columnVisibility={columnVisibility}
          setColumnVisibility={handleColumnVisibilityChange}
          columnOrder={columnOrder}
          setColumnOrder={handleColumnOrderChange}
          rowHeight={rowHeight}
          setRowHeight={setRowHeight}
          customRowHeight={customRowHeightMenu(rowHeights)}
          currentFolderPath={currentFolderPath}
          paginationState={paginationState}
          projectId={props.projectId}
          searchQuery={searchQuery}
          setSearchQuery={handleSearchQueryChange}
          store={datasetsTableStore}
          totalCount={datasets.data?.totalDatasets ?? null}
          viewControllers={viewControllers}
          onBatchDeleteQueued={() => setBatchDeleteQueuedBanner(true)}
        />
        {batchDeleteQueuedBanner ? (
          <div className="px-3 pb-2">
            <Banner
              variant="info"
              role="status"
              title="Dataset deletion queued"
              onDismiss={() => setBatchDeleteQueuedBanner(false)}
            >
              Selected datasets are being deleted in the background.
            </Banner>
          </div>
        ) : null}
        <DataTable
          tableName="datasets"
          columns={columns}
          selectionStore={datasetsTableStore}
          highlightAllRows={selectAll}
          data={
            datasets.isLoading || isViewLoading
              ? { isLoading: true, isError: false }
              : datasets.isError
                ? {
                    isLoading: false,
                    isError: true,
                    error: datasets.error.message,
                  }
                : {
                    isLoading: false,
                    isError: false,
                    data: processedRowData.rows,
                  }
          }
          pagination={{
            totalCount: datasets.data?.totalDatasets ?? null,
            onChange: setPaginationAndFolderState,
            state: paginationState,
          }}
          columnVisibility={columnVisibility}
          onColumnVisibilityChange={handleColumnVisibilityChange}
          columnOrder={columnOrder}
          onColumnOrderChange={handleColumnOrderChange}
          rowHeight={rowHeight}
          customRowHeightPx={rowHeights.activeHeightPx}
          onCustomRowHeightChange={rowHeights.setCustomPx}
          onSelectRowHeight={setRowHeight}
        />
      </>
    </SelectionBarSlotProvider>
  );
}
