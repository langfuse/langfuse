import { CountChip } from "@/src/components/design-system/CountChip/CountChip";
import { FilterIcon, X } from "@langfuse/icons";
import { type LangfuseColumnDef } from "@/src/components/table/types";
import { DatasetAggregateTableCell } from "@/src/features/datasets/components/DatasetAggregateTableCell";
import { type DatasetCompareRunRowData } from "@/src/features/datasets/components/DatasetCompareRunsTable";
import { FilterBuilderDropdown } from "@/src/components/design-system/FilterBuilderDropdown/FilterBuilderDropdown";
import { useFilterBuilderAnalytics } from "@/src/features/filters/hooks/useFilterBuilderAnalytics";
import { type ColumnDefinition, type FilterState } from "@langfuse/shared";
import { type EnrichedDatasetRunItem } from "@langfuse/shared/src/server";
import { type HeaderContext, type Row } from "@tanstack/react-table";
import React, { useEffect, useRef, useState } from "react";
import type { ScoreColumn } from "@/src/features/scores/types";
import { Toggle } from "@/src/components/design-system/Toggle/Toggle";
import { useRouter } from "next/router";

function DatasetAggregateCellWithBaselineDetection({
  value,
  runData,
  runId,
  projectId,
  serverScoreColumns,
}: {
  value: EnrichedDatasetRunItem;
  runData: Record<string, EnrichedDatasetRunItem>;
  runId: string;
  projectId: string;
  serverScoreColumns?: ScoreColumn[];
}) {
  const router = useRouter();
  const baselineRunId = router.query.baseline as string | undefined;

  const baselineRunValue = baselineRunId ? runData[baselineRunId] : undefined;
  const isBaselineRun = baselineRunId === runId;

  return (
    <DatasetAggregateTableCell
      key={baselineRunId ?? runId}
      value={value}
      projectId={projectId}
      serverScoreColumns={serverScoreColumns ?? []}
      isBaselineRun={isBaselineRun}
      baselineRunValue={baselineRunValue}
    />
  );
}

function BaselineToggle({ runId }: { runId: string }) {
  const router = useRouter();
  const [isHovered, setIsHovered] = useState(false);
  const justSetBaselineRef = useRef(false);
  const previousBaselineRef = useRef<string | undefined>(undefined);

  const baselineRunId = router.query.baseline as string | undefined;
  const hasBaseline = Boolean(baselineRunId);
  const isBaseline = baselineRunId === runId;

  useEffect(() => {
    if (baselineRunId === runId && previousBaselineRef.current !== runId) {
      justSetBaselineRef.current = true;
    }
    previousBaselineRef.current = baselineRunId;
  }, [baselineRunId, runId]);

  const handleClick = () => {
    if (isBaseline) {
      const { baseline, ...restQuery } = router.query;
      router.push({
        pathname: router.pathname,
        query: restQuery,
      });
    } else {
      router.push({
        pathname: router.pathname,
        query: { ...router.query, baseline: runId },
      });
    }
  };

  const handleMouseEnter = () => {
    setIsHovered(true);
  };

  const handleMouseLeave = () => {
    setIsHovered(false);
    justSetBaselineRef.current = false;
  };

  const baselineText =
    isHovered && !justSetBaselineRef.current ? "Clear baseline" : "Baseline";
  const comparisonText = isHovered ? "Set as baseline" : "Comparison";
  const selectedText = isBaseline ? baselineText : comparisonText;
  const text = hasBaseline ? selectedText : "Set as baseline";

  return (
    <Toggle
      pressed={isBaseline}
      onClick={handleClick}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      {text}
    </Toggle>
  );
}

function RenderRunAggregateHeader({
  column,
}: HeaderContext<DatasetCompareRunRowData, unknown>) {
  // TanStack's header context loses the metadata type set alongside this renderer.
  const meta = column.columnDef.meta as RunAggregateColumnMeta;
  return <RunAggregateHeader {...meta.runAggregateHeader} />;
}

type RunAggregateColumnMeta = {
  runAggregateHeader: RunAggregateHeaderProps;
};

type RunAggregateHeaderProps = {
  runId: string;
  runName: string;
  columns: ColumnDefinition[];
  updateRunFilters: (runId: string, filters: FilterState) => void;
  getFiltersForRun: (runId: string) => FilterState;
};

function RunAggregateHeader({
  runId,
  runName,
  columns,
  updateRunFilters,
  getFiltersForRun,
}: RunAggregateHeaderProps) {
  const filters = getFiltersForRun(runId);
  const onFilterAnalyticsEvent = useFilterBuilderAnalytics(
    "dataset-runs-compare",
    false,
  );
  const scoreColumns = columns.flatMap<
    React.ComponentProps<typeof FilterBuilderDropdown>["columns"][number]
  >((column) => {
    if (column.type === "categoryOptions") return [column];
    if (column.type === "numberObject" || column.type === "booleanObject") {
      return [{ ...column, type: column.type }];
    }
    return [];
  });

  return (
    <div className="flex w-full flex-row items-center gap-1">
      <span className="flex-1 truncate" title={runName}>
        {runName}
      </span>
      <div className="flex w-fit shrink-0 gap-1">
        <FilterBuilderDropdown
          columns={scoreColumns}
          value={filters}
          onChange={(nextFilters) => updateRunFilters(runId, nextFilters)}
          onAnalyticsEvent={onFilterAnalyticsEvent}
        >
          {({ getTriggerProps, clear }) => {
            const count = filters.length;
            const label = `Filter ${runName}`;
            const clearLabel = `Clear filters for ${runName}`;
            return (
              <>
                <button
                  {...getTriggerProps()}
                  type="button"
                  aria-label={count > 0 ? `${label} (${count} applied)` : label}
                  className="group/button hover:bg-accent focus-visible:ring-ring relative grid size-7 cursor-pointer place-items-center rounded-sm focus-visible:ring-2"
                >
                  <FilterIcon size="base" color="default" />
                  {count > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute top-0 -right-1 flex"
                    >
                      <CountChip value={count} />
                    </span>
                  )}
                </button>
                {count > 0 && (
                  <button
                    type="button"
                    aria-label={clearLabel}
                    className="hover:bg-accent focus-visible:ring-ring grid size-6 cursor-pointer place-items-center self-center rounded-sm focus-visible:ring-2"
                    onClick={clear}
                  >
                    <X size="sm" color="default" />
                  </button>
                )}
              </>
            );
          }}
        </FilterBuilderDropdown>
        <BaselineToggle runId={runId} />
      </div>
    </div>
  );
}

type RunAggregateColumnProps = {
  id: string;
  name: string;
  description?: string;
  createdAt?: Date;
};

const isScoreColumnsAvailable = (
  scoreColumns?: ScoreColumn[],
): scoreColumns is ScoreColumn[] => {
  return scoreColumns !== undefined;
};

export const constructDatasetRunAggregateColumns = ({
  runAggregateColumnProps,
  projectId,
  datasetColumns,
  updateRunFilters,
  getFiltersForRun,
  serverScoreColumns,
}: {
  runAggregateColumnProps: RunAggregateColumnProps[];
  projectId: string;
  datasetColumns: ColumnDefinition[];
  updateRunFilters: (runId: string, filters: FilterState) => void;
  getFiltersForRun: (runId: string) => FilterState;
  serverScoreColumns?: ScoreColumn[];
}): LangfuseColumnDef<DatasetCompareRunRowData>[] => {
  const isDataLoading = !isScoreColumnsAvailable(serverScoreColumns);

  return runAggregateColumnProps.map((col) => {
    const { id, name, createdAt } = col;

    return {
      id,
      accessorKey: id,
      header: RenderRunAggregateHeader,
      meta: {
        runAggregateHeader: {
          runId: id,
          runName: name,
          columns: datasetColumns,
          updateRunFilters,
          getFiltersForRun,
        },
      } satisfies RunAggregateColumnMeta,
      size: 250,
      cell: ({ row }: { row: Row<DatasetCompareRunRowData> }) => {
        const runData: Record<string, EnrichedDatasetRunItem> =
          row.getValue("runs") ?? {};

        // if cell is loading or if run created at timestamp is less than 20 seconds ago, show skeleton
        if (
          isDataLoading ||
          (createdAt && createdAt.getTime() + 20000 > Date.now())
        )
          return (
            <div className="bg-skeleton h-full min-h-0 w-full rounded-md" />
          );

        if (!Boolean(Object.keys(runData).length > 0)) return null;
        if (!runData.hasOwnProperty(id)) return null;

        const value: EnrichedDatasetRunItem | undefined = runData[id];

        if (!value) return null;

        return (
          <DatasetAggregateCellWithBaselineDetection
            value={value}
            runData={runData}
            runId={id}
            projectId={projectId}
            serverScoreColumns={serverScoreColumns}
          />
        );
      },
    };
  });
};

export const getDatasetRunAggregateColumnProps = (isLoading: boolean) => ({
  accessorKey: "runs",
  header: "Experiments",
  id: "runs",
  isFixedPosition: true,
  cell: () => {
    return isLoading ? (
      <div className="bg-skeleton h-3 w-1/2 rounded-md" />
    ) : null;
  },
});
