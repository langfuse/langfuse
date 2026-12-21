import { useMemo } from "react";
import { createStatusTableColumn } from "@/src/components/design-system/table/columns/createStatusTableColumn";
import { DataTable } from "@/src/components/table/data-table";
import {
  type CustomHeights,
  customRowHeightMenu,
  isCompactRowHeight,
  useRowHeightLocalStorage,
} from "@/src/components/table/data-table-row-height-switch";
import { DataTableToolbar } from "@/src/components/table/data-table-toolbar";
import {
  DataTableControlsProvider,
  DataTableControls,
} from "@/src/components/table/data-table-controls";
import { SearchableTableFilterLayout } from "@/src/components/table/resizable-filter-layout";
import { type LangfuseColumnDef } from "@/src/components/table/types";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { createIdTableColumn } from "@/src/components/design-system/table/columns/createIdTableColumn";
import { createLinkTableColumn } from "@/src/components/design-system/table/columns/createLinkTableColumn";
import { createIOTableColumn } from "@/src/components/design-system/table/columns/createIOTableColumn";
import { EmptyValue } from "@/src/components/design-system/table/components/EmptyValue/EmptyValue";
import { default as useColumnOrder } from "@/src/features/column-visibility/hooks/useColumnOrder";
import { default as useColumnVisibility } from "@/src/features/column-visibility/hooks/useColumnVisibility";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { toObservedOptions } from "@/src/features/search-bar/lib/observed-options";

import { EVAL_LOGS_FIELD_REGISTRY } from "@/src/features/evals/constants/tableSearchRegistry";
import { evalLogFilterConfig } from "@/src/features/filters/config/eval-logs-config";
import { useSidebarFilterState } from "@/src/features/filters/hooks/useSidebarFilterState";
import { type RouterOutputs, api } from "@/src/utils/api";
import { safeExtract } from "@/src/utils/map-utils";
import { JobExecutionStatus, type Prisma } from "@langfuse/shared";
import { createColumnHelper } from "@tanstack/react-table";
import { useQueryParams, withDefault, NumberParam } from "use-query-params";
import { type Status } from "@/src/components/ui/StatusBadge/StatusBadge";

const jobExecutionStatusToStatus = {
  [JobExecutionStatus.COMPLETED]: "completed",
  [JobExecutionStatus.ERROR]: "error",
  [JobExecutionStatus.PENDING]: "pending",
  [JobExecutionStatus.CANCELLED]: "cancelled",
  [JobExecutionStatus.DELAYED]: "delayed",
} satisfies Record<JobExecutionStatus, Status>;

export type JobExecutionRow = {
  status: JobExecutionStatus;
  scoreName?: string;
  scoreValue?: number | string;
  scoreComment?: string;
  scoreMetadata?: Prisma.JsonValue;
  startTime?: Date;
  endTime?: Date;
  traceId?: string;
  executionTraceId?: string;
  templateId: string;
  evaluatorId: string;
  error?: string;
};

const evalLogRowHeights: CustomHeights = {
  s: "h-8",
  m: "h-24",
  l: "h-64",
};

function EvalLogScoreValueCell({ value }: { value: number | string }) {
  if (typeof value === "number") {
    return <span title={value.toFixed(4)}>{value.toFixed(2)}</span>;
  }
  return value;
}

function createEvalLogTableColumns({
  projectId,
  compactRows,
  jobConfigurationId,
}: {
  projectId: string;
  compactRows: boolean;
  jobConfigurationId?: string;
}): LangfuseColumnDef<JobExecutionRow>[] {
  const columnHelper = createColumnHelper<JobExecutionRow>();
  const columns = [
    createStatusTableColumn<JobExecutionRow, JobExecutionStatus>({
      accessorKey: "status",
      header: "Status",
      getStatus: (status) =>
        status ? jobExecutionStatusToStatus[status] : undefined,
    }),
    createDateTableColumn<JobExecutionRow>({
      accessorKey: "startTime",
      header: "Start Time",
      enableHiding: true,
    }),
    createDateTableColumn<JobExecutionRow>({
      accessorKey: "endTime",
      header: "End Time",
      enableHiding: true,
    }),
    createIdTableColumn<JobExecutionRow>({
      accessorKey: "scoreName",
      header: "Score Name",
      enableHiding: true,
    }),
    columnHelper.accessor("scoreValue", {
      header: "Score Value",
      id: "scoreValue",
      enableHiding: true,
      cell: (row) => {
        const value = row.getValue();
        if (value === undefined) {
          return <EmptyValue />;
        }
        return <EvalLogScoreValueCell value={value} />;
      },
    }),
    createIOTableColumn<JobExecutionRow>({
      accessorKey: "scoreComment",
      header: "Score Comment",
      enableHiding: true,
      cellPadding: "none",
      compact: true,
      singleLine: compactRows,
    }),
    createIOTableColumn<JobExecutionRow>({
      accessorKey: "error",
      header: "Error",
      enableHiding: true,
      cellPadding: "none",
      compact: true,
      singleLine: compactRows,
    }),
    createLinkTableColumn<JobExecutionRow>({
      accessorKey: "traceId",
      header: "Target Trace",
      getCell: (traceId) => {
        if (traceId) {
          return {
            type: "link",
            props: {
              path: `/project/${projectId}/traces/${encodeURIComponent(traceId)}`,
              value: traceId,
            },
          };
        }

        return undefined;
      },
    }),
    createLinkTableColumn<JobExecutionRow>({
      accessorKey: "executionTraceId",
      header: "Execution Trace",
      enableHiding: true,
      getCell: (traceId) => {
        if (traceId) {
          return {
            type: "link",
            props: {
              path: `/project/${projectId}/traces/${encodeURIComponent(traceId)}`,
              value: traceId,
            },
          };
        }

        return undefined;
      },
    }),
    createLinkTableColumn<JobExecutionRow>({
      accessorKey: "templateId",
      header: "Template",
      getCell: (templateId) => {
        if (templateId) {
          return {
            type: "link",
            props: {
              path: `/project/${projectId}/evals/templates/${encodeURIComponent(templateId)}`,
              value: templateId,
            },
          };
        }

        return undefined;
      },
    }),
  ] as LangfuseColumnDef<JobExecutionRow>[];

  if (!jobConfigurationId) {
    columns.push(
      createLinkTableColumn<JobExecutionRow>({
        accessorKey: "evaluatorId",
        header: "Evaluator",
        getCell: (evaluatorId) => {
          if (evaluatorId) {
            return {
              type: "link",
              props: {
                path: `/project/${projectId}/evals/legacy/${encodeURIComponent(evaluatorId)}`,
                value: evaluatorId,
              },
            };
          }

          return undefined;
        },
      }) as LangfuseColumnDef<JobExecutionRow>,
    );
  }

  return columns;
}

function convertToTableRow(
  jobConfig: RouterOutputs["evals"]["getLogs"]["data"][number],
): JobExecutionRow {
  return {
    status: jobConfig.status,
    scoreName: jobConfig.score?.name ?? undefined,
    scoreValue:
      jobConfig.score?.stringValue ?? jobConfig.score?.value ?? undefined,
    scoreComment: jobConfig.score?.comment ?? undefined,
    scoreMetadata: jobConfig.score?.metadata ?? undefined,
    startTime: jobConfig.startTime ?? undefined,
    endTime: jobConfig.endTime ?? undefined,
    traceId: jobConfig.jobInputTraceId ?? undefined,
    executionTraceId: jobConfig.executionTraceId ?? undefined,
    templateId: jobConfig.jobTemplateId ?? "",
    evaluatorId: jobConfig.jobConfigurationId,
    error: jobConfig.error ?? undefined,
  };
}

export default function EvalLogTable({
  projectId,
  jobConfigurationId,
}: {
  projectId: string;
  jobConfigurationId?: string;
}) {
  const [rowHeight, setRowHeight, rowHeights] = useRowHeightLocalStorage(
    "evalLogs",
    "s",
  );
  const compactRows = isCompactRowHeight(
    rowHeight,
    rowHeights.mode,
    rowHeights.activeHeightPx,
    evalLogRowHeights,
  );
  const [paginationState, setPaginationState] = useQueryParams({
    pageIndex: withDefault(NumberParam, 0),
    pageSize: withDefault(NumberParam, 50),
  });

  const filterOptions = Object.fromEntries(
    evalLogFilterConfig.columnDefinitions.flatMap((column) =>
      column.type === "stringOptions" ? [[column.id, column.options]] : [],
    ),
  );
  const queryFilter = useSidebarFilterState(
    evalLogFilterConfig,
    filterOptions,
    {
      loading: false,
      stateLocation: "urlAndSessionStorage",
      sessionFilterContextId: projectId,
    },
  );

  const logs = api.evals.getLogs.useQuery({
    page: paginationState.pageIndex,
    limit: paginationState.pageSize,
    filter: queryFilter.filterState,
    jobConfigurationId,
    projectId,
  });
  const totalCount = logs.data?.totalCount ?? null;

  const columns = useMemo(
    () =>
      createEvalLogTableColumns({
        projectId,
        compactRows,
        jobConfigurationId,
      }),
    [projectId, compactRows, jobConfigurationId],
  );

  const [columnVisibility, setColumnVisibility] =
    useColumnVisibility<JobExecutionRow>("evalLogColumnVisibility", columns);

  const [columnOrder, setColumnOrder] = useColumnOrder<JobExecutionRow>(
    "evalLogColumnOrder",
    columns,
  );

  const tableData = useMemo(() => {
    if (logs.isLoading) {
      return { isLoading: true, isError: false } as const;
    }
    if (logs.isError) {
      return {
        isLoading: false,
        isError: true,
        error: logs.error.message,
      } as const;
    }
    return {
      isLoading: false,
      isError: false,
      data: safeExtract(logs.data, "data", []).map((t) => convertToTableRow(t)),
    } as const;
  }, [logs.isLoading, logs.isError, logs.error, logs.data]);

  return (
    <DataTableControlsProvider
      tableName={evalLogFilterConfig.tableName}
      defaultSidebarCollapsed={evalLogFilterConfig.defaultSidebarCollapsed}
    >
      <div className="flex h-full w-full flex-col">
        <SearchableTableFilterLayout
          search={
            <TableSearchBar
              size="large"
              key={queryFilter.draftResetKey}
              projectId={projectId}
              tableName={evalLogFilterConfig.tableName}
              registry={EVAL_LOGS_FIELD_REGISTRY}
              filterState={queryFilter.searchBarFilterState}
              setFilterState={queryFilter.setFilterState}
              observed={toObservedOptions(filterOptions, false)}
              isV4={false}
            />
          }
          toolbar={
            <DataTableToolbar
              tableName="evalLogs"
              columns={columns}
              columnVisibility={columnVisibility}
              setColumnVisibility={setColumnVisibility}
              columnOrder={columnOrder}
              setColumnOrder={setColumnOrder}
              rowHeight={rowHeight}
              setRowHeight={setRowHeight}
              customRowHeight={customRowHeightMenu(rowHeights)}
              filterState={queryFilter.filterState}
            />
          }
        >
          <DataTableControls
            key={queryFilter.draftResetKey}
            queryFilter={queryFilter}
          />

          <div className="flex flex-1 flex-col overflow-hidden">
            <DataTable
              tableName="evalLogs"
              columns={columns}
              data={tableData}
              pagination={{
                totalCount,
                onChange: setPaginationState,
                state: paginationState,
              }}
              columnVisibility={columnVisibility}
              onColumnVisibilityChange={setColumnVisibility}
              columnOrder={columnOrder}
              onColumnOrderChange={setColumnOrder}
              customRowHeights={evalLogRowHeights}
              rowHeight={rowHeight}
              customRowHeightPx={rowHeights.activeHeightPx}
              onCustomRowHeightChange={rowHeights.setCustomPx}
              onSelectRowHeight={setRowHeight}
            />
          </div>
        </SearchableTableFilterLayout>
      </div>
    </DataTableControlsProvider>
  );
}
