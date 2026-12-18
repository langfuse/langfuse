/* eslint-disable no-nested-ternary, react/no-unstable-nested-components */
import { useRouter } from "next/router";
import { useExperimentResultsState } from "@/src/features/experiments/hooks/useExperimentResultsState";
import { buildExperimentFilterContextId } from "@/src/features/experiments/lib/experiment-filter-context";
import { DataTableToolbar } from "@/src/components/table/data-table-toolbar";
import { Button } from "@/src/components/design-system/Button/Button";
import { DataTableControlsProvider } from "@/src/components/table/data-table-controls";
import { ExperimentFilterSidebar } from "../filters/ExperimentFilterSidebar";
import { SearchableTableFilterLayout } from "@/src/components/table/resizable-filter-layout";
import { useEffect, useMemo, useState, useRef, useCallback } from "react";
import { RunEvaluationDialog } from "@/src/features/batch-actions/components/RunEvaluationDialog/index";
import {
  formatQueuedEvaluationMessage,
  QueuedEvaluationStatus,
} from "@/src/features/batch-actions/components/QueuedEvaluationStatus";
import { useExperimentLaunchStatus } from "@/src/features/experiments/hooks/useExperimentLaunchStatus";
import { LightbulbIcon, ListFilter } from "@langfuse/icons";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { TableActionMenu } from "@/src/features/table/components/TableActionMenu";
import type { TableAction } from "@/src/features/table/types";
import { TableSelectionManager } from "@/src/features/table/components/TableSelectionManager";
import { useSelectAll } from "@/src/features/table/hooks/useSelectAll";
import { usePaginationState } from "@/src/hooks/usePaginationState";
import { useSidebarFilterState } from "@/src/features/filters/hooks/useSidebarFilterState";
import {
  getExperimentItemsColumnName,
  experimentItemsFilterConfig,
} from "../../config/experiment-items-filter-config";
import { type LangfuseColumnDef } from "@/src/components/table/types";
import {
  TableViewPresetTableName,
  BatchExportTableName,
  ActionId,
  BatchActionType,
  EXPERIMENT_IO_TRUNCATE_LENGTH,
} from "@langfuse/shared";
import {
  getExperimentBatchEvaluationFilters,
  groupExperimentFilters,
} from "../../lib/experimentFilterTargets";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import {
  COMPARISON_OPERATOR_PROPERTY,
  itemRegressionFilterAppliedProps,
  scoreColumnScopeToggledProps,
} from "@/src/features/experiments/lib/analytics";
import { type ColumnGroupTogglePayload } from "@/src/components/table/DataTableColumnVisibilityFilter";
import { useOrderByState } from "@/src/features/orderBy/hooks/useOrderByState";
import {
  customRowHeightMenu,
  getRowHeightIOCharLimit,
  useAdjustableRowHeight,
} from "@/src/components/table/data-table-row-height-switch";
import { default as useColumnOrder } from "@/src/features/column-visibility/hooks/useColumnOrder";
import { default as useColumnVisibility } from "@/src/features/column-visibility/hooks/useColumnVisibility";
import { buildLocalIsoDatePresentation } from "@/src/utils/dates";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import { formatLatency } from "@/src/fns/formatting/formatLatency.pure";
import { type RowSelectionState } from "@tanstack/react-table";
import { createIOTableColumn } from "@/src/components/design-system/table/columns/createIOTableColumn";
import { usePeekNavigation } from "@/src/components/table/peek/hooks/usePeekNavigation";
import {
  ExperimentGridView,
  GRID_VIEW_ROW_HEIGHTS,
} from "./ExperimentGridView";
import { useDetailPageLists } from "@/src/features/navigate-detail-pages/DetailPageListsProvider";
import { useTableViewManager } from "@/src/components/table/table-view-presets/hooks/useTableViewManager";
import { useTableViewFilterChange } from "@/src/components/table/table-view-presets/hooks/useTableViewFilterChange";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { toObservedOptions } from "@/src/features/search-bar/lib/observed-options";
import { useExperimentItemsSearchRegistry } from "../../hooks/useExperimentItemsSearchRegistry";
import { useExperimentItemsTableData } from "../../hooks/useExperimentItemsTableData";
import { useExpectedOutputVisibility } from "../../hooks/useExpectedOutputVisibility";
import {
  type ExperimentItemsTableRow,
  type ExperimentItemsTableProps,
  type ExperimentItemData,
  type ExperimentOutputData,
  getExperimentColorStyles,
} from "./types";
import { EmptyValue } from "@/src/components/design-system/table/components/EmptyValue/EmptyValue";
import { ConnectedIOTableCell } from "@/src/components/table/ConnectedIOTableCell";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { type DataTablePeekViewProps } from "@/src/components/table/peek";
import { cn } from "@/src/utils/tailwind";
import {
  collectPresentScoreKeys,
  withPresentScoreKeys,
} from "@/src/features/scores/lib/scoreColumns";
import { composeAggregateScoreKey } from "@/src/features/scores/lib/aggregateScores";
import { createScoreColumns } from "@/src/features/scores/hooks/useScoreColumns";
import {
  ExperimentCompareTable,
  LIST_VIEW_ROW_HEIGHTS,
} from "./ExperimentCompareTable";
import { useExperimentItemsScoreCache } from "@/src/features/experiments/hooks/useExperimentItemsScoreCache";
import { useExperimentNames } from "@/src/features/experiments/hooks/useExperimentNames";
import {
  useExperimentItemsFilterOptions,
  type ScoreColumnDef,
} from "@/src/features/experiments/hooks/useExperimentItemsFilterOptions";
import { calculateNumericDiff } from "@/src/features/datasets/lib/calculateBaselineDiff";
import { computeScoreDiffs } from "@/src/features/datasets/lib/computeScoreDiffs";
import { DiffLabel } from "@/src/features/datasets/components/DiffLabel";
import { describeRunComparison } from "@/src/features/experiments/fns/describeRunComparison";
import { TablePeekViewExperimentItemDetail } from "@/src/components/table/peek/TablePeekViewExperimentItemDetail";
import { NotRecordedMetric } from "./NotRecordedMetric";
import {
  summariseScoreColumn,
  type ScoreColumnDataType,
  type ScoreColumnSummary,
} from "@/src/features/experiments/fns/summariseScoreColumn";
import { ScoreColumnHeaderSummary } from "./ScoreColumnHeaderSummary";
import { ExperimentListInputHeader } from "./ExperimentListInputHeader";
import { ExperimentScoreHover, scoreValueOf } from "./ExperimentScoreHover";
import { ScoreColumnFilterMenu } from "./ScoreColumnFilterMenu";
import { ScoreComparisonFilterPills } from "./ScoreComparisonFilterPills";
import {
  ExperimentScoreMatrix,
  type ScoreMatrixRow,
} from "./ExperimentScoreMatrix";
import { useScoreComparisonFilters } from "@/src/features/experiments/hooks/useScoreComparisonFilters";
import {
  describeEmptyScoreComparison,
  rowPassesScoreComparisonFilters,
  scoreFieldForLevel,
  type ScoreComparisonFilter,
  type ScoreLevel,
} from "@/src/features/experiments/fns/scoreComparisonFilter";
import { shouldIgnoreRowClickTarget } from "@/src/components/table/shouldIgnoreRowClickTarget";
import { resolveExperimentPeekTarget } from "@/src/features/experiments/fns/resolveExperimentPeekTarget";

/**
 * A row on its way into the peek, carrying which experiment's cell was
 * clicked. Absent for a click on the row itself, which still opens the
 * baseline.
 */
type ClickedExperimentRow = ExperimentItemsTableRow & {
  clickedExperimentId?: string;
};

/** `usePeekNavigation`'s `openPeek`, as the cell handlers need it. */
type PeekOpener = (itemId: string, row: ClickedExperimentRow) => void;

/**
 * Opens the peek on one experiment's cell. Passed to every per-experiment
 * cell; `undefined` when the peek cannot open, which also removes the
 * pointer affordance.
 */
type ExperimentCellClickHandler = (
  event: React.MouseEvent,
  row: ExperimentItemsTableRow,
  experimentId: string,
) => void;

const renderExperimentSpecificHeader = (label: string) => (
  <span className="text-muted-foreground">{label}</span>
);

/** The list header row is as tall as the Input block. Top-align every heading in it. */
function withTopAlignedHeaders<T>(
  columnDefs: LangfuseColumnDef<T>[],
): LangfuseColumnDef<T>[] {
  return columnDefs.map((column) => ({
    ...column,
    headerClassName: cn("align-top", column.headerClassName),
    ...(column.columns
      ? {
          columns: withTopAlignedHeaders(
            column.columns as LangfuseColumnDef<T>[],
          ),
        }
      : {}),
  }));
}

/**
 * Transforms score column definitions to the format expected by createScoreColumns.
 * Computes the aggregate key from name/source/dataType.
 */
function toScoreColumnInput(scoreColumnDefs: ScoreColumnDef[]): Array<{
  key: string;
  name: string;
  source: string;
  dataType: "NUMERIC" | "BOOLEAN" | "CATEGORICAL";
}> {
  return scoreColumnDefs.map(({ name, dataType, source }) => ({
    key: composeAggregateScoreKey({
      name,
      source: source as "API" | "ANNOTATION" | "EVAL",
      dataType,
    }),
    name,
    source,
    dataType,
  }));
}

/**
 * One summary per score column per comparison: the primary experiment's
 * aggregate over the items in view, and the same for each run it is read
 * against. Built once per score snapshot rather than per header render.
 */
function buildScoreColumnSummaries({
  rows,
  scoreField,
  dataTypeByKey,
  primaryExperimentId,
  comparisonExperimentIds,
}: {
  rows: ExperimentItemsTableRow[];
  scoreField: "observationScores" | "traceScores";
  dataTypeByKey: Map<string, ScoreColumnDataType>;
  primaryExperimentId?: string;
  comparisonExperimentIds: string[];
}): Map<string, ScoreColumnSummary[]> {
  const summaries = new Map<string, ScoreColumnSummary[]>();
  if (!primaryExperimentId) return summaries;

  const scoresFor = (row: ExperimentItemsTableRow, experimentId?: string) =>
    experimentId
      ? row.experiments.find((exp) => exp.experimentId === experimentId)?.[
          scoreField
        ]
      : undefined;

  for (const [key, dataType] of dataTypeByKey) {
    const comparisonIds =
      comparisonExperimentIds.length > 0
        ? comparisonExperimentIds
        : [undefined];
    summaries.set(
      key,
      comparisonIds.map((comparisonExperimentId) =>
        summariseScoreColumn({
          // Every item in view is a pair, including the ones only one of the two
          // experiments scored — those are counted as not comparable.
          pairs: rows.map((row) => ({
            baseline: scoresFor(row, primaryExperimentId)?.[key] ?? null,
            comparison: scoresFor(row, comparisonExperimentId)?.[key] ?? null,
          })),
          dataType,
          hasComparison: Boolean(comparisonExperimentId),
        }),
      ),
    );
  }

  return summaries;
}

/**
 * Cell component that renders stacked values for each experiment.
 * Uses CSS grid for consistent horizontal alignment across columns.
 */
const StackedExperimentCell = ({
  experiments,
  allExperimentIds,
  colorExperimentIds,
  renderValue,
  row,
  onExperimentClick,
}: {
  experiments: ExperimentItemData[];
  allExperimentIds: string[];
  colorExperimentIds?: string[];
  renderValue: (exp: ExperimentItemData) => React.ReactNode;
  row?: ExperimentItemsTableRow;
  /** Clicking one experiment's line opens that run, not the row's baseline. */
  onExperimentClick?: ExperimentCellClickHandler;
}) => {
  const experimentsById = useMemo(
    () => new Map(experiments.map((exp) => [exp.experimentId, exp])),
    [experiments],
  );

  return (
    <div
      className="grid h-full min-h-0"
      style={{
        gridTemplateRows: `repeat(${Math.max(allExperimentIds.length, 1)}, minmax(0, 1fr))`,
      }}
    >
      {allExperimentIds.map((experimentId) => {
        const exp = experimentsById.get(experimentId);
        const colorStyles = getExperimentColorStyles(
          experimentId,
          colorExperimentIds ?? allExperimentIds,
        );
        const content = exp ? renderValue(exp) : null;
        // Clickable because this run exists for the item — never because it
        // rendered a value. A run with an empty value still has a trace.
        const isClickable = Boolean(exp && row && onExperimentClick);
        return (
          <div
            key={experimentId}
            className={cn(
              "flex min-h-0 items-start overflow-hidden py-0.5 pr-2 pl-1.5",
              isClickable && "cursor-pointer",
            )}
            onClick={
              isClickable
                ? (event) => onExperimentClick?.(event, row!, experimentId)
                : undefined
            }
          >
            {content ? (
              <>
                <span
                  className={cn(
                    "mt-0.5 mr-2 block h-4 w-0.5 shrink-0 rounded-full",
                    colorStyles.markerClass,
                  )}
                />
                {content}
              </>
            ) : (
              <EmptyValue />
            )}
          </div>
        );
      })}
    </div>
  );
};

/**
 * A single experiment's output within the stacked list cell. Renders the
 * compact (truncated) output value from the list query.
 *
 * `h-full min-h-0` is what makes a long output scrollable rather than clipped:
 * the IO cell inside sizes itself to its parent, so an auto-height row hands it
 * the content's own height and the row's `overflow-hidden` then cuts it off
 * with no way to read the rest. Bounded to the row, the IO cell's own
 * scrollport takes over.
 */
const StackedOutputRow = ({
  output,
  markerClass,
  chip,
}: {
  output: string;
  markerClass: string;
  /** Rendered after the value, e.g. the expected-output verdict. */
  chip?: React.ReactNode;
}) => {
  return (
    <div className="flex h-full min-h-0 min-w-0 items-start">
      <span
        className={cn(
          "mt-0.5 mr-2 block h-4 w-0.5 shrink-0 rounded-full",
          markerClass,
        )}
      />
      <ConnectedIOTableCell
        data={output}
        followRowHeight={false}
        singleLine={false}
        variant="output"
      />
      {chip}
    </div>
  );
};

/**
 * Whether an output is the expected one. Exact match after trimming — anything
 * looser would be guessing at what "close enough" means for the user's data.
 *
 * `null` when the answer is not knowable from what the table loaded: the values
 * arrive truncated, so two that agree up to the cut may still differ past it.
 * A verdict that can be wrong is worse than no verdict, so the caller shows
 * nothing instead.
 */
const matchesExpectedOutput = (
  output: string | null | undefined,
  expectedOutput: string | null | undefined,
): boolean | null => {
  if (!output || !expectedOutput) return null;
  const left = output.trim();
  const right = expectedOutput.trim();
  if (left !== right) return false;
  const mayBeTruncated =
    output.length >= EXPERIMENT_IO_TRUNCATE_LENGTH ||
    expectedOutput.length >= EXPERIMENT_IO_TRUNCATE_LENGTH;
  return mayBeTruncated ? null : true;
};

const ExpectedMatchChip = ({ matches }: { matches: boolean }) => (
  <span className="mt-0.5 ml-1 inline-flex shrink-0">
    <Badge
      color={matches ? "success" : "error"}
      text={matches ? "match" : "differs"}
    />
  </span>
);

/**
 * Cell component that renders stacked output values for each experiment.
 * Output renders as a JSON tree. Row height does not collapse it to one line.
 */
const StackedOutputCell = ({
  outputs,
  allExperimentIds,
  colorExperimentIds,
  isLoading,
  expectedOutput,
  row,
  onExperimentClick,
}: {
  outputs: ExperimentOutputData[];
  allExperimentIds: string[];
  colorExperimentIds?: string[];
  isLoading: boolean;
  /**
   * The item's expected output, shown as the cell's first line with a verdict on
   * each output — the `Expected → Output` diff mode. Undefined in every other
   * mode, and for the items that simply have no expected output.
   */
  expectedOutput?: string | null;
  row?: ExperimentItemsTableRow;
  /** Clicking one experiment's line opens that run, not the row's baseline. */
  onExperimentClick?: ExperimentCellClickHandler;
}) => {
  const outputsByExperimentId = useMemo(
    () => new Map(outputs.map((out) => [out.experimentId, out])),
    [outputs],
  );

  const showExpectedLine = Boolean(expectedOutput);

  return (
    <div
      className="grid h-full min-h-0 gap-1"
      style={{
        gridTemplateRows: `repeat(${Math.max(allExperimentIds.length, 1) + (showExpectedLine ? 1 : 0)}, minmax(0, 1fr))`,
      }}
    >
      {showExpectedLine && (
        <div className="flex min-h-0 items-start overflow-hidden py-0.5 pr-1 pl-1.5">
          <div className="flex h-full min-h-0 min-w-0 items-start">
            <span className="text-muted-foreground mt-0.5 mr-1 shrink-0 text-[10px] font-bold uppercase">
              Exp
            </span>
            <ConnectedIOTableCell
              isLoading={false}
              data={expectedOutput ?? null}
              followRowHeight={false}
              singleLine={false}
            />
          </div>
        </div>
      )}
      {allExperimentIds.map((experimentId) => {
        const out = outputsByExperimentId.get(experimentId);
        const colorStyles = getExperimentColorStyles(
          experimentId,
          colorExperimentIds ?? allExperimentIds,
        );
        // null when the loaded text cannot settle the question, so no chip.
        const expectedMatch = showExpectedLine
          ? matchesExpectedOutput(out?.output, expectedOutput)
          : null;
        // Gated on the run existing for this item, never on the output being
        // truthy: a run that legitimately returned "" still has a trace to
        // open, and testing the text would drop the handler and let the click
        // fall through to the row — back to the baseline.
        const hasRun = row?.experiments.some(
          (exp) => exp.experimentId === experimentId,
        );
        const isClickable = Boolean(hasRun && row && onExperimentClick);
        return (
          <div
            key={experimentId}
            className={cn(
              "flex min-h-0 items-start overflow-hidden py-0.5 pr-1 pl-1.5",
              isClickable && "cursor-pointer",
            )}
            onClick={
              isClickable
                ? (event) => onExperimentClick?.(event, row!, experimentId)
                : undefined
            }
          >
            {isLoading ? (
              <div className="flex h-full min-h-0 min-w-0 items-start">
                <span className="bg-muted mt-0.5 mr-2 block h-4 w-0.5 shrink-0 rounded-full" />
                <ConnectedIOTableCell
                  isLoading
                  followRowHeight={false}
                  singleLine={false}
                />
              </div>
            ) : out?.output ? (
              <StackedOutputRow
                output={out.output}
                markerClass={colorStyles.markerClass}
                chip={
                  expectedMatch === null ? undefined : (
                    <ExpectedMatchChip matches={expectedMatch} />
                  )
                }
              />
            ) : (
              <span className="px-2 py-1">
                <EmptyValue />
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
};

/**
 * ExperimentItemsTable displays items within a single experiment.
 * Each row represents one experiment item (a single trace execution against a dataset item).
 *
 * Features:
 * - Peek view for traces
 * - Score columns
 * - I/O cells for input/output/expected output
 * - Sidebar filters for scores and metadata
 */
export default function ExperimentItemsTable({
  projectId,
  toolbarSettings,
}: ExperimentItemsTableProps) {
  const router = useRouter();
  const { setDetailPageList } = useDetailPageLists();
  const [selectedRows, setSelectedRows] = useState<RowSelectionState>({});
  const [showRunEvaluationDialog, setShowRunEvaluationDialog] = useState(false);
  const queuedEvaluation = useExperimentLaunchStatus(projectId);
  const [summaryExpanded, setSummaryExpanded] = useState(true);
  const hasEvalAccess = useHasProjectAccess({
    projectId,
    scope: "evaluationRule:CUD",
  });

  const {
    baselineId,
    hasBaseline,
    comparisonIds,
    allExperimentIds,
    colorExperimentIds,
    layout,
    diffMode,
    itemVisibility,
  } = useExperimentResultsState(projectId);

  // "Off" turns the whole diff apparatus into plain values; "expected" keeps the
  // baseline deltas on the scores (a score has no expected value to diff
  // against) and points the output cell at the item's expected output instead.
  const showComparisonDiff = diffMode !== "off";
  const isExpectedDiff = diffMode === "expected";

  const hasSelectedRuns = allExperimentIds.length > 0;
  const canUsePeek = hasBaseline;

  // `openPeek` lives on `usePeekNavigation` further down (it needs state this
  // component only has by then), but the column builders below need a click
  // handler at definition time. The ref bridges the two without making every
  // memoized column depend on a callback that is a fresh literal each render.
  const openPeekRef = useRef<PeekOpener | null>(null);
  const openClickedExperimentPeek = useCallback(
    (
      event: React.MouseEvent,
      row: ExperimentItemsTableRow,
      experimentId: string,
    ) => {
      // A real control inside the cell (a link, a button) owns its own click.
      if (shouldIgnoreRowClickTarget(event.target)) return;
      // Otherwise the row handler would win and re-open the baseline.
      event.stopPropagation();
      openPeekRef.current?.(row.itemId, {
        ...row,
        clickedExperimentId: experimentId,
      });
    },
    [],
  );
  // Undefined when the peek cannot open, so the cells neither act nor offer a
  // pointer cursor — same gate on the affordance as on the action.
  const onExperimentCellClick = canUsePeek
    ? openClickedExperimentPeek
    : undefined;

  const { experimentNames } = useExperimentNames({ projectId });
  const selectedExperimentNames = useMemo(() => {
    return experimentNames.filter((exp) =>
      allExperimentIds.includes(exp.experimentId),
    );
  }, [experimentNames, allExperimentIds]);

  // A stacked cell holds one line per run, told apart by a colour marker only,
  // so every value and every comparison chip in it names its run on hover.
  const runNameOf = useCallback(
    (experimentId?: string) =>
      experimentId
        ? experimentNames.find((exp) => exp.experimentId === experimentId)
            ?.experimentName
        : undefined,
    [experimentNames],
  );

  const { selectAll, setSelectAll } = useSelectAll(
    projectId,
    "experiment-items",
  );

  const [paginationState, setPaginationState] = usePaginationState(0, 20, {
    page: "pageIndex",
    limit: "pageSize",
  });

  const {
    preset: rowHeight,
    activeHeightPx,
    setPreset: setRowHeight,
    setCustomPx,
    ...adjustableRowHeight
  } = useAdjustableRowHeight("experiment-items-compact", "s");

  const [orderByState, setOrderByState] = useOrderByState({
    column: "startTime",
    order: "DESC",
  });

  // Fetch score filter options scoped to selected experiments
  const {
    filterOptions: scoreFilterOptions,
    scoreColumns: serverScoreColumnDefs,
    isLoading: isFilterOptionsLoading,
    error: filterOptionsError,
    retry: retryFilterOptions,
  } = useExperimentItemsFilterOptions({
    projectId,
    experimentIds: allExperimentIds,
  });

  const sidebarScoreOptions =
    isFilterOptionsLoading || filterOptionsError
      ? undefined
      : scoreFilterOptions;
  const searchRegistry = useExperimentItemsSearchRegistry({
    baselineId,
    experimentIds: allExperimentIds,
    selectedExperiments: selectedExperimentNames,
    colorExperimentIds,
    optionsError:
      filterOptionsError ??
      (isFilterOptionsLoading
        ? "Score options are still loading. Try again when they have loaded."
        : null),
  });

  // Use sidebar filter state for the sidebar UI (provides proper facets, options, etc.)
  // This is the single source of truth for filters
  const capture = usePostHogClientCapture();
  const { viewControllersRef, onExplicitFilterStateChange } =
    useTableViewFilterChange();
  const queryFilter = useSidebarFilterState(
    experimentItemsFilterConfig,
    scoreFilterOptions,
    {
      stateLocation: "urlAndSessionStorage",
      sessionFilterContextId: buildExperimentFilterContextId({
        projectId,
        baselineId,
        comparisonIds,
      }),
      onExplicitFilterStateChange,
      loading: isFilterOptionsLoading,
      // v4-only surface — drives `isV4` on filters:* analytics.
      isV4: true,
    },
  );

  const groupedFilters = groupExperimentFilters(
    queryFilter.filterState,
    baselineId,
    allExperimentIds,
  );
  const filtersByExperiment = groupedFilters.groups;

  // A compact row stays on the short preview. Medium, Large, and a dragged
  // height at or above this layout's Medium preset ask for the expanded read.
  const ioCharLimit = getRowHeightIOCharLimit(
    rowHeight,
    adjustableRowHeight.mode,
    activeHeightPx,
    layout === "grid" ? GRID_VIEW_ROW_HEIGHTS : LIST_VIEW_ROW_HEIGHTS,
  );

  // Use the custom hook for experiment items data fetching
  const { items, totalCount, dataUpdatedAt, ioLoading, isTotalCountLoading } =
    useExperimentItemsTableData({
      projectId,
      filtersValid: !groupedFilters.error,
      baseExperimentId: baselineId,
      compExperimentIds: comparisonIds,
      filterByExperiment: filtersByExperiment.map((filter) => ({
        experimentId: filter.runId,
        filters: filter.filters,
      })),
      orderByState,
      paginationState: {
        page: paginationState.pageIndex + 1,
        limit: paginationState.pageSize,
      },
      itemVisibility,
      ioCharLimit,
    });

  const { rows: scoreRows, scoreColumns: scoreColumnDefs } =
    useExperimentItemsScoreCache(items.rows, serverScoreColumnDefs);

  // Running items without an expected output is common, so don't spend a column
  // on it before loaded IO confirms there is expected output to display.
  //
  // Whether the column exists is a property of the runs being compared, not of
  // the page that happens to be loaded, so a page of items that all lack an
  // expected output must not take the column away again. Latched per selection:
  // once any page has shown one, the column stays until the selection changes.
  const expectedOutputOnPage = useMemo(
    () => (items.rows ?? []).some((row) => Boolean(row.expectedOutput)),
    [items.rows],
  );
  const experimentSelectionKey = useMemo(
    () => allExperimentIds.join(","),
    [allExperimentIds],
  );
  // The selection arrives as a fresh array on every render, so anything that
  // reaches a hook dependency has to come off the key, which is stable by
  // value. `rows` below is one of those: it feeds the effect that publishes the
  // peek navigation list, and publishing re-renders every consumer of that
  // provider — this table included. Depending on the array identity there
  // leaves the two re-triggering each other for as long as the page is open.
  const comparableExperimentIds = useMemo(
    () => (experimentSelectionKey ? experimentSelectionKey.split(",") : []),
    [experimentSelectionKey],
  );
  const showExpectedOutput = useExpectedOutputVisibility(
    experimentSelectionKey,
    expectedOutputOnPage,
    ioLoading,
  );

  const { selectActionColumn } = TableSelectionManager<ExperimentItemsTableRow>(
    {
      projectId,
      tableName: "experiment-items",
      setSelectedRows,
      setSelectAll,
    },
  );

  // A score column that is empty for every item in view is noise, so only keep
  // the keys the items query actually returned. Undefined while items load, so
  // columns don't disappear and come back on each fetch.
  const presentScoreKeys = useMemo(() => {
    if (items.status !== "success") return undefined;
    const experimentsInView = (scoreRows ?? []).flatMap(
      (row) => row.experiments,
    );
    return {
      observation: collectPresentScoreKeys(
        experimentsInView.map((exp) => exp.observationScores),
      ),
      trace: collectPresentScoreKeys(
        experimentsInView.map((exp) => exp.traceScores),
      ),
    };
  }, [items.status, scoreRows]);

  // Column visibility and both table layouts share the cache-inclusive score columns.
  const observationScoreColumns = useMemo(
    () =>
      createScoreColumns<ExperimentItemData>({
        scoreColumns: withPresentScoreKeys(
          toScoreColumnInput(scoreColumnDefs.observationScoreColumns),
          presentScoreKeys?.observation,
        ),
        scoreColumnKey: "observationScores",
        displayFormat: "smart",
        headerPrefix: "Observation",
        rawKey: true,
      }),
    [scoreColumnDefs.observationScoreColumns, presentScoreKeys?.observation],
  );

  const traceScoreColumns = useMemo(
    () =>
      createScoreColumns<ExperimentItemData>({
        scoreColumns: withPresentScoreKeys(
          toScoreColumnInput(scoreColumnDefs.traceScoreColumns),
          presentScoreKeys?.trace,
        ),
        scoreColumnKey: "traceScores",
        displayFormat: "smart",
        prefix: "Trace",
        rawKey: true,
      }),
    [scoreColumnDefs.traceScoreColumns, presentScoreKeys?.trace],
  );

  // Use the shared loading state for both sidebar and columns
  const isObservationScoreColumnsLoading = isFilterOptionsLoading;
  const isTraceScoreColumnsLoading = isFilterOptionsLoading;

  // The experiment a score column's header reads as "this experiment", and the
  // one it is compared against. Without an explicit baseline the first selected
  // run still stands in as "this experiment", but nothing is compared against
  // it: the cells only draw a diff once there is an explicit baseline, so a
  // header delta here would count movements no row in the table shows.
  const primaryExperimentId = baselineId ?? allExperimentIds[0];
  const primaryComparisonId = hasBaseline
    ? allExperimentIds.find((id) => id !== primaryExperimentId)
    : undefined;
  const comparisonExperimentIds = useMemo(
    () =>
      hasBaseline
        ? allExperimentIds.filter((id) => id !== primaryExperimentId)
        : [],
    [hasBaseline, allExperimentIds, primaryExperimentId],
  );
  const comparisonNames = useMemo(
    () =>
      comparisonExperimentIds.map(
        (experimentId) => runNameOf(experimentId) ?? experimentId.slice(0, 8),
      ),
    [comparisonExperimentIds, runNameOf],
  );

  const scoreDataTypesByKey = useMemo(() => {
    const build = (columns: ScoreColumnDef[]) =>
      new Map(
        toScoreColumnInput(columns).map(({ key, dataType }) => [key, dataType]),
      );
    return {
      observationScores: build(scoreColumnDefs.observationScoreColumns),
      traceScores: build(scoreColumnDefs.traceScoreColumns),
    };
  }, [
    scoreColumnDefs.observationScoreColumns,
    scoreColumnDefs.traceScoreColumns,
  ]);

  const scoreNamesByKey = useMemo(() => {
    const build = (columns: ScoreColumnDef[]) =>
      new Map(toScoreColumnInput(columns).map(({ key, name }) => [key, name]));
    return {
      observationScores: build(scoreColumnDefs.observationScoreColumns),
      traceScores: build(scoreColumnDefs.traceScoreColumns),
    };
  }, [
    scoreColumnDefs.observationScoreColumns,
    scoreColumnDefs.traceScoreColumns,
  ]);

  const {
    filters: scoreComparisonFilters,
    setFilter: setScoreComparisonFilter,
    removeFilter: removeScoreComparisonFilter,
  } = useScoreComparisonFilters();

  // Is the regression filter used once it exists? The question the whole
  // rebuild is for, so it carries the score's level and type, which comparison
  // it reads against, and whether the user picked it or arrived with it in a
  // shared URL. No score name and no score value — those are user content.
  const captureScoreComparisonFilter = useCallback(
    ({
      filter,
      dataType,
      source,
    }: {
      filter: ScoreComparisonFilter;
      dataType: ScoreColumnDataType | undefined;
      source: "header_menu" | "url";
    }) => {
      const props = itemRegressionFilterAppliedProps({
        tableName: "experiment-items",
        scoreLevel: filter.level,
        dataType,
        operator: COMPARISON_OPERATOR_PROPERTY[filter.operator],
        comparisonExperimentId: filter.comparisonExperimentId,
        comparisonIds,
        source,
      });
      if (props) capture("experiment:item_regression_filter_applied", props);
    },
    [capture, comparisonIds],
  );

  // A results page can arrive with the filter already in the URL. Reported once
  // per page, after the score column definitions land (they carry the data
  // type), and never again — it is a shared view, not an action.
  const hasReportedUrlScoreFilters = useRef(false);
  useEffect(() => {
    if (hasReportedUrlScoreFilters.current) return;
    if (isFilterOptionsLoading) return;
    hasReportedUrlScoreFilters.current = true;
    for (const filter of scoreComparisonFilters) {
      captureScoreComparisonFilter({
        filter,
        dataType: scoreDataTypesByKey[scoreFieldForLevel(filter.level)].get(
          filter.scoreKey,
        ),
        source: "url",
      });
    }
  }, [
    isFilterOptionsLoading,
    scoreComparisonFilters,
    scoreDataTypesByKey,
    captureScoreComparisonFilter,
  ]);

  // The runs a score can be read against, the auto-selected comparison first so
  // the menu's default is the one the column header already reports.
  const comparisonTargets = useMemo(() => {
    const others = selectedExperimentNames.filter(
      (exp) => exp.experimentId !== primaryExperimentId,
    );
    return [
      ...others.filter((exp) => exp.experimentId === primaryComparisonId),
      ...others.filter((exp) => exp.experimentId !== primaryComparisonId),
    ].map(({ experimentId, experimentName }) => ({
      experimentId,
      experimentName,
    }));
  }, [selectedExperimentNames, primaryExperimentId, primaryComparisonId]);

  const scoreDataTypeFor = useCallback(
    (filter: ScoreComparisonFilter) =>
      scoreDataTypesByKey[scoreFieldForLevel(filter.level)].get(
        filter.scoreKey,
      ),
    [scoreDataTypesByKey],
  );

  const scoreColumnSummaries = useMemo(() => {
    const rowsInView = scoreRows ?? [];
    return {
      observationScores: buildScoreColumnSummaries({
        rows: rowsInView,
        scoreField: "observationScores",
        dataTypeByKey: scoreDataTypesByKey.observationScores,
        primaryExperimentId,
        comparisonExperimentIds,
      }),
      traceScores: buildScoreColumnSummaries({
        rows: rowsInView,
        scoreField: "traceScores",
        dataTypeByKey: scoreDataTypesByKey.traceScores,
        primaryExperimentId,
        comparisonExperimentIds,
      }),
    };
  }, [
    scoreRows,
    scoreDataTypesByKey,
    primaryExperimentId,
    comparisonExperimentIds,
  ]);

  const buildExperimentScoreColumns = useCallback(
    (
      scoreColumns: LangfuseColumnDef<ExperimentItemData>[],
      scoreField: "observationScores" | "traceScores",
    ): LangfuseColumnDef<ExperimentItemsTableRow>[] =>
      scoreColumns.map((scoreCol) => {
        const key = scoreCol.accessorKey?.replace(`Trace-`, "");
        const summaries = key
          ? scoreColumnSummaries[scoreField].get(key)
          : undefined;
        const dataType = key
          ? scoreDataTypesByKey[scoreField].get(key)
          : undefined;
        const label =
          typeof scoreCol.header === "string"
            ? scoreCol.header
            : (scoreCol.accessorKey ?? "");
        const level: ScoreLevel =
          scoreField === "traceScores" ? "trace" : "observation";
        const activeComparisonFilter = key
          ? scoreComparisonFilters.find(
              (filter) => filter.level === level && filter.scoreKey === key,
            )
          : undefined;

        return {
          ...scoreCol,
          defaultHidden: false,
          // The header holds this column's analysis, so it also sets the
          // column's floor: the shared table's default lets a column be dragged
          // to 20px, which is narrower than `−0.12 ↗1 ↘14` and would clip a
          // count into a different, wrong number. 120px holds the delta and the
          // movement counts whole.
          minSize: 120,
          // The header carries the column's aggregate over the items in view, and
          // the movement against the comparison. Keeps the plain name for the
          // column picker.
          ...(summaries && summaries.length > 0 && dataType
            ? {
                headerBlock: true,
                headerLabel: label,
                header: () => (
                  <ScoreColumnHeaderSummary
                    label={label}
                    dataType={dataType}
                    summaries={summaries}
                    comparisonNames={comparisonNames}
                    hasBaseline={hasBaseline}
                    expanded={summaryExpanded}
                    filterMenu={
                      comparisonTargets.length === 0 ? undefined : (
                        <ScoreColumnFilterMenu
                          targets={comparisonTargets}
                          hasOrder={dataType !== "CATEGORICAL"}
                          active={activeComparisonFilter}
                          onSelect={(operator, comparisonExperimentId) => {
                            if (!key) return;
                            const nextFilter = {
                              level,
                              scoreKey: key,
                              operator,
                              comparisonExperimentId,
                            };
                            captureScoreComparisonFilter({
                              filter: nextFilter,
                              dataType,
                              source: "header_menu",
                            });
                            setScoreComparisonFilter(nextFilter);
                          }}
                          onClear={() =>
                            activeComparisonFilter &&
                            removeScoreComparisonFilter(activeComparisonFilter)
                          }
                        >
                          {({ getTriggerProps }) => (
                            // The header cell sorts on click, so opening the menu
                            // must not also reorder the table.
                            <button
                              type="button"
                              aria-label="Filter items by this score"
                              className={cn(
                                "hover:bg-muted mt-0.5 shrink-0 rounded-sm p-0.5",
                                activeComparisonFilter
                                  ? "text-primary-accent"
                                  : "text-muted-foreground opacity-0 group-hover:opacity-100",
                              )}
                              {...getTriggerProps({
                                onClick: (event) => event.stopPropagation(),
                              })}
                            >
                              <ListFilter size="sm" />
                            </button>
                          )}
                        </ScoreColumnFilterMenu>
                      )
                    }
                  />
                ),
              }
            : {}),
          // Override the cell renderer to show stacked scores for each experiment
          cell: ({ row }) => {
            const experiments = row.original.experiments;
            const baselineExperiment = hasBaseline
              ? experiments.find((exp) => exp.experimentId === baselineId)
              : undefined;
            const baselineScoresData = baselineExperiment?.[scoreField] ?? null;
            // todo: fix properly
            const scoreKey = scoreCol.accessorKey?.replace(`Trace-`, "");
            return (
              <StackedExperimentCell
                experiments={experiments}
                allExperimentIds={allExperimentIds}
                colorExperimentIds={colorExperimentIds}
                row={row.original}
                onExperimentClick={onExperimentCellClick}
                renderValue={(exp) => {
                  const scoresData = exp[scoreField] ?? {};
                  const value = scoresData[scoreKey];

                  if (!value || !scoreKey) return <EmptyValue />;

                  const diff =
                    showComparisonDiff &&
                    hasBaseline &&
                    baselineId &&
                    exp.experimentId !== baselineId &&
                    baselineScoresData
                      ? computeScoreDiffs(scoresData, baselineScoresData)[
                          scoreKey
                        ]
                      : null;
                  const diffTitle = diff
                    ? describeRunComparison({
                        baselineName: runNameOf(baselineId),
                        ...(diff.type === "CATEGORICAL"
                          ? {
                              baselineText: diff.from ?? "several values",
                              currentText: diff.to ?? "several values",
                            }
                          : {
                              baselineText: scoreValueOf(
                                baselineScoresData?.[scoreKey],
                              ),
                              currentText: scoreValueOf(value),
                            }),
                      })
                    : undefined;

                  return (
                    <ExperimentScoreHover
                      scoreKey={scoreKey}
                      aggregate={value}
                      diff={diff}
                      projectId={projectId}
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5">
                        <Badge
                          color="filled"
                          text={scoreValueOf(value)}
                          title=""
                        />
                        {diff?.type === "CATEGORICAL" && (
                          <span
                            className="text-muted-foreground text-xs"
                            aria-label="Changed compared to baseline"
                            title={diffTitle}
                          >
                            ↻
                          </span>
                        )}
                        {diff?.type === "NUMERIC" && (
                          <DiffLabel
                            plain
                            diff={diff}
                            formatValue={(v) => v.toFixed(2)}
                            title={diffTitle}
                          />
                        )}
                      </div>
                    </ExperimentScoreHover>
                  );
                }}
              />
            );
          },
        };
      }) as LangfuseColumnDef<ExperimentItemsTableRow>[],
    [
      allExperimentIds,
      baselineId,
      colorExperimentIds,
      hasBaseline,
      comparisonNames,
      summaryExpanded,
      scoreColumnSummaries,
      scoreDataTypesByKey,
      showComparisonDiff,
      comparisonTargets,
      scoreComparisonFilters,
      setScoreComparisonFilter,
      removeScoreComparisonFilter,
      captureScoreComparisonFilter,
      projectId,
      onExperimentCellClick,
      runNameOf,
    ],
  );

  const observationExperimentScoreColumns = useMemo(
    () =>
      buildExperimentScoreColumns(observationScoreColumns, "observationScores"),
    [observationScoreColumns, buildExperimentScoreColumns],
  );

  const traceExperimentScoreColumns = useMemo(
    () => buildExperimentScoreColumns(traceScoreColumns, "traceScores"),
    [traceScoreColumns, buildExperimentScoreColumns],
  );

  const observationScoreOrder = useMemo(
    () =>
      observationScoreColumns
        .map((col) => col.accessorKey)
        .filter((key): key is string => typeof key === "string"),
    [observationScoreColumns],
  );

  const traceScoreOrder = useMemo(
    () =>
      traceScoreColumns
        .map((col) => col.accessorKey?.replace(/^Trace-/, ""))
        .filter((key): key is string => typeof key === "string"),
    [traceScoreColumns],
  );

  const showScoreLevelLabels =
    scoreColumnDefs.observationScoreColumns.length > 0 &&
    scoreColumnDefs.traceScoreColumns.length > 0;

  const expectedOutputColumn = createIOTableColumn<ExperimentItemsTableRow>({
    accessorKey: "expectedOutput",
    header: "Expected Output",
    size: 300,
    enableHiding: true,
    defaultHidden: true,
    // An empty expected output used to render as two literal quote characters.
    getCell: (value) => (ioLoading ? { type: "loading" } : value || undefined),
    // JSON tree. Row height does not collapse this cell to one line.
    followRowHeight: false,
    singleLine: false,
    variant: "output",
  }) as LangfuseColumnDef<ExperimentItemsTableRow>;

  const baselineExperimentOf = (experiments: ExperimentItemData[]) =>
    hasBaseline && baselineId
      ? experiments.find((exp) => exp.experimentId === baselineId)
      : undefined;

  /** A comparison line's move against the baseline's, lower being better. */
  const renderMetricDiff = ({
    exp,
    value,
    baselineValue,
    format,
    verb,
  }: {
    exp: ExperimentItemData;
    value?: number | null;
    baselineValue?: number | null;
    format: (value: number) => string;
    verb: "cost" | "took";
  }) => {
    if (!showComparisonDiff || exp.experimentId === baselineId) return null;
    const diff = calculateNumericDiff(value, baselineValue);
    if (!diff) return null;
    return (
      <DiffLabel
        plain
        diff={diff}
        formatValue={format}
        title={describeRunComparison({
          baselineName: runNameOf(baselineId),
          baselineText: format(baselineValue ?? 0),
          currentText: format(value ?? 0),
          verb,
        })}
      />
    );
  };

  const columns: LangfuseColumnDef<ExperimentItemsTableRow>[] =
    withTopAlignedHeaders([
      selectActionColumn,
      createIOTableColumn<ExperimentItemsTableRow>({
        accessorKey: "input",
        header: () => (
          <ExperimentListInputHeader
            itemCount={(scoreRows ?? []).length}
            expanded={summaryExpanded}
            onToggle={() => setSummaryExpanded((expanded) => !expanded)}
            experiments={allExperimentIds.map((experimentId) => ({
              experimentId,
              experimentName:
                runNameOf(experimentId) ?? experimentId.slice(0, 8),
            }))}
            colorExperimentIds={colorExperimentIds}
          />
        ),
        headerBlock: true,
        headerLabel: "Input",
        headerClassName: "align-top",
        isPinnedLeft: true,
        size: 300,
        enableHiding: true,
        getCell: (value) => (ioLoading ? { type: "loading" } : (value ?? null)),
        // JSON tree. Row height does not collapse this cell to one line.
        followRowHeight: false,
        singleLine: false,
      }),
      // The scores sit between the item's input and its outputs: the input says
      // which item this is, the score headers carry the judgement, and the outputs
      // are the drill-down a regression sends you to (peek carries it too).
      {
        accessorKey: "observationScores",
        header: "Observation Scores",
        id: "observationScores",
        enableHiding: true,
        cell: () => {
          return isObservationScoreColumnsLoading ? (
            <div className="bg-skeleton h-3 w-1/2 rounded-md" />
          ) : null;
        },
        columns: observationExperimentScoreColumns,
      },
      {
        accessorKey: "traceScores",
        header: "Trace Scores",
        id: "traceScores",
        enableHiding: true,
        cell: () => {
          return isTraceScoreColumnsLoading ? (
            <div className="bg-skeleton h-3 w-1/2 rounded-md" />
          ) : null;
        },
        columns: traceExperimentScoreColumns,
      },
      // The expected output moves inside the output cell in that diff mode, so it
      // does not also hold a column of its own.
      ...(showExpectedOutput && !isExpectedDiff ? [expectedOutputColumn] : []),
      {
        accessorKey: "output",
        id: "output",
        header: "Output",
        size: 300,
        enableHiding: true,
        defaultHidden: true,
        cell: ({ row }) => {
          const outputs = row.original.outputs ?? [];
          return (
            <StackedOutputCell
              outputs={outputs}
              allExperimentIds={allExperimentIds}
              colorExperimentIds={colorExperimentIds}
              row={row.original}
              onExperimentClick={onExperimentCellClick}
              isLoading={ioLoading}
              // Items with no expected output get no expected line and no
              // verdict, rather than a diff against nothing.
              expectedOutput={
                isExpectedDiff
                  ? (row.original.expectedOutput ?? undefined)
                  : undefined
              }
            />
          );
        },
      },
      // Measurements sit behind the scores so the analysis is above the fold.
      {
        accessorKey: "totalCost",
        id: "totalCost",
        headerLabel: getExperimentItemsColumnName("totalCost"),
        header: () =>
          renderExperimentSpecificHeader(
            getExperimentItemsColumnName("totalCost"),
          ),
        size: 120,
        enableHiding: true,
        defaultHidden: true,
        cell: ({ row }) => {
          const experiments = row.original.experiments;
          const baselineCost = baselineExperimentOf(experiments)?.totalCost;
          return (
            <StackedExperimentCell
              experiments={experiments}
              allExperimentIds={allExperimentIds}
              colorExperimentIds={colorExperimentIds}
              row={row.original}
              onExperimentClick={onExperimentCellClick}
              renderValue={(exp) => (
                // Wraps rather than clipping: in a 120px column a six-decimal
                // cost and its delta do not fit on one line, and half a currency
                // value reads as data.
                <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5">
                  {exp.totalCost ? (
                    formatUsd(exp.totalCost, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 6,
                    })
                  ) : (
                    <NotRecordedMetric metric="cost" />
                  )}
                  {renderMetricDiff({
                    exp,
                    value: exp.totalCost,
                    baselineValue: baselineCost,
                    format: (value) =>
                      formatUsd(value, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 6,
                      }),
                    verb: "cost",
                  })}
                </span>
              )}
            />
          );
        },
      },
      {
        accessorKey: "latencyMs",
        id: "latencyMs",
        headerLabel: getExperimentItemsColumnName("latencyMs"),
        header: () =>
          renderExperimentSpecificHeader(
            getExperimentItemsColumnName("latencyMs"),
          ),
        size: 120,
        enableHiding: true,
        defaultHidden: true,
        cell: ({ row }) => {
          const experiments = row.original.experiments;
          const baselineLatency = baselineExperimentOf(experiments)?.latencyMs;
          return (
            <StackedExperimentCell
              experiments={experiments}
              allExperimentIds={allExperimentIds}
              colorExperimentIds={colorExperimentIds}
              row={row.original}
              onExperimentClick={onExperimentCellClick}
              renderValue={(exp) => (
                <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5">
                  {exp.latencyMs != null ? (
                    formatLatency(exp.latencyMs)
                  ) : (
                    <NotRecordedMetric metric="latency" />
                  )}
                  {renderMetricDiff({
                    exp,
                    value: exp.latencyMs,
                    baselineValue: baselineLatency,
                    format: formatLatency,
                    verb: "took",
                  })}
                </span>
              )}
            />
          );
        },
      },
      {
        accessorKey: "startTime",
        id: "startTime",
        headerLabel: getExperimentItemsColumnName("startTime"),
        header: () =>
          renderExperimentSpecificHeader(
            getExperimentItemsColumnName("startTime"),
          ),
        size: 180,
        defaultHidden: true,
        enableHiding: true,
        enableSorting: true,
        cell: ({ row }) => {
          const experiments = row.original.experiments;
          return (
            <StackedExperimentCell
              experiments={experiments}
              allExperimentIds={allExperimentIds}
              colorExperimentIds={colorExperimentIds}
              row={row.original}
              onExperimentClick={onExperimentCellClick}
              renderValue={(exp) => {
                const preparedDate = buildLocalIsoDatePresentation({
                  date: exp.startTime,
                });

                return preparedDate ? (
                  <span title={preparedDate.title}>{preparedDate.display}</span>
                ) : null;
              }}
            />
          );
        },
      },
      {
        accessorKey: "level",
        id: "level",
        headerLabel: getExperimentItemsColumnName("level"),
        header: () =>
          renderExperimentSpecificHeader(getExperimentItemsColumnName("level")),
        size: 120,
        defaultHidden: true,
        enableHiding: true,
        cell: ({ row }) => {
          const experiments = row.original.experiments;
          return (
            <StackedExperimentCell
              experiments={experiments}
              allExperimentIds={allExperimentIds}
              colorExperimentIds={colorExperimentIds}
              row={row.original}
              onExperimentClick={onExperimentCellClick}
              renderValue={(exp) => <span>{exp.level}</span>}
            />
          );
        },
      },
      {
        accessorKey: "experimentId",
        id: "experimentId",
        headerLabel: "Experiment",
        header: () => renderExperimentSpecificHeader("Experiment"),
        size: 150,
        defaultHidden: true,
        enableHiding: true,
        cell: ({ row }) => {
          const experiments = row.original.experiments;
          return (
            <StackedExperimentCell
              experiments={experiments}
              allExperimentIds={allExperimentIds}
              colorExperimentIds={colorExperimentIds}
              row={row.original}
              onExperimentClick={onExperimentCellClick}
              renderValue={(exp) => {
                const expOption = selectedExperimentNames.find(
                  (e) => e.experimentId === exp.experimentId,
                );
                const experimentLabel =
                  expOption?.experimentName ?? exp.experimentId.slice(0, 8);
                return (
                  <span className="truncate text-xs" title={experimentLabel}>
                    {experimentLabel}
                  </span>
                );
              }}
            />
          );
        },
      },
    ]);

  const [columnVisibility, setColumnVisibilityState] =
    useColumnVisibility<ExperimentItemsTableRow>(
      `experimentItemsColumnVisibility-compare-v3-${projectId}`,
      columns,
    );

  const [columnOrder, setColumnOrder] = useColumnOrder<ExperimentItemsTableRow>(
    `experimentItemsColumnOrder-compare-v3-${projectId}`,
    columns,
  );

  // The transposed layout's axes: score columns as rows —
  // respecting what the column picker hid — and the selected runs as columns,
  // baseline first. Both are a re-read of what the grid already has, so the
  // layout needs no query of its own.
  const matrixScoreRows = useMemo<ScoreMatrixRow[]>(() => {
    const build = (
      scoreCols: LangfuseColumnDef<ExperimentItemData>[],
      level: ScoreLevel,
    ): ScoreMatrixRow[] =>
      scoreCols.flatMap((scoreCol) => {
        const accessorKey = scoreCol.accessorKey;
        if (!accessorKey || columnVisibility[accessorKey] === false) return [];
        const scoreKey = accessorKey.replace(/^Trace-/, "");
        const dataType =
          scoreDataTypesByKey[scoreFieldForLevel(level)].get(scoreKey);
        if (!dataType) return [];
        return [
          {
            scoreKey,
            level,
            dataType,
            label:
              typeof scoreCol.header === "string" ? scoreCol.header : scoreKey,
          },
        ];
      });
    return [
      ...build(observationScoreColumns, "observation"),
      ...build(traceScoreColumns, "trace"),
    ];
  }, [
    observationScoreColumns,
    traceScoreColumns,
    scoreDataTypesByKey,
    columnVisibility,
  ]);

  const matrixExperiments = useMemo(
    () =>
      [
        ...(primaryExperimentId ? [primaryExperimentId] : []),
        ...allExperimentIds.filter((id) => id !== primaryExperimentId),
      ].map((experimentId) => ({
        experimentId,
        experimentName:
          selectedExperimentNames.find(
            (exp) => exp.experimentId === experimentId,
          )?.experimentName ?? experimentId.slice(0, 8),
        isBaseline: experimentId === primaryExperimentId,
      })),
    [allExperimentIds, primaryExperimentId, selectedExperimentNames],
  );

  const peekNavigationProps = usePeekNavigation({
    queryParams: [
      "observation",
      "display",
      "timestamp",
      "traceId",
      "peekExperimentId",
      "annotation",
      "comments",
      "commentObjectType",
      "commentObjectId",
    ],
    tableName: experimentItemsFilterConfig.tableName,
    isV4: true,
    extractParamsValuesFromRow: (row: ClickedExperimentRow) => {
      const targetExp = resolveExperimentPeekTarget({
        experiments: row.experiments,
        baselineId,
        clickedExperimentId: row.clickedExperimentId,
      });
      return {
        traceId: targetExp?.traceId || "",
        timestamp: targetExp?.startTime.toISOString() || "",
        observation: targetExp?.observationId || "",
        // Tells the peek which experiment it opened on, so its prev/next
        // switcher starts from the clicked run rather than the baseline.
        ...(row.clickedExperimentId
          ? { peekExperimentId: row.clickedExperimentId }
          : {}),
      };
    },
    expandConfig: {
      basePath: `/project/${projectId}/traces`,
      pathParam: "traceId",
    },
  });

  // Hand the per-experiment cell handlers above the live `openPeek`.
  openPeekRef.current = peekNavigationProps.openPeek;

  const { isLoading: isViewLoading, ...viewControllers } = useTableViewManager({
    tableName: TableViewPresetTableName.ExperimentItems,
    projectId,
    stateUpdaters: {
      setOrderBy: setOrderByState,
      setFilters: (filters) =>
        queryFilter.setFilterState(filters, { origin: "saved_view" }),
      setExpandedFilters: queryFilter.onExpandedChange,
      setColumnOrder: setColumnOrder,
      setColumnVisibility: setColumnVisibilityState,
    },
    validationContext: {
      columns,
      filterColumnDefinition: experimentItemsFilterConfig.columnDefinitions,
      expandableFilterColumns: experimentItemsFilterConfig.facets.map(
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
  const handleColumnVisibilityChange: typeof setColumnVisibilityState = (
    next,
  ) => {
    const value = typeof next === "function" ? next(columnVisibility) : next;
    viewControllers.handleUserStateChange(columnVisibility, value);
    setColumnVisibilityState(value);
  };
  const handleOrderByChange: typeof setOrderByState = (next) => {
    viewControllers.handleUserStateChange(orderByState, next);
    setOrderByState(next);
  };
  const peekConfig: DataTablePeekViewProps | undefined = useMemo(() => {
    if (!canUsePeek) return undefined;
    return {
      itemType: "TRACE",
      detailNavigationKey: "experiment-items",
      ...peekNavigationProps,
      resolveDetailNavigationPath: (entry) =>
        peekNavigationProps.resolveDetailNavigationPath({
          ...entry,
          params: {
            ...entry.params,
            ...(router.query.annotation === "open"
              ? { annotation: "open" }
              : {}),
            ...(router.query.annotation !== "open" &&
            router.query.comments === "open"
              ? { comments: "open" }
              : {}),
          },
        }),
    };
  }, [
    peekNavigationProps,
    canUsePeek,
    router.query.annotation,
    router.query.comments,
  ]);

  // The fetched page with local score writes. The column header aggregates and
  // the score matrix deliberately describe this whole page,
  // so the movement a comparison filter was built from stays readable while
  // that filter is applied.
  const unfilteredRows: ExperimentItemsTableRow[] = useMemo(() => {
    if (items.status !== "success" || !scoreRows) return [];
    // Add 'id' field for DataTable row identification (peek view requires it)
    return scoreRows.map((row) => ({ ...row, id: row.itemId }));
  }, [items.status, scoreRows]);

  // The score comparison filters narrow the page here rather than in the
  // query — see `useScoreComparisonFilters` for why.
  const rows: ExperimentItemsTableRow[] = useMemo(
    () =>
      unfilteredRows.filter((row) =>
        rowPassesScoreComparisonFilters({
          filters: scoreComparisonFilters,
          experiments: row.experiments,
          baselineExperimentId: primaryExperimentId,
          comparableExperimentIds,
          dataTypeFor: scoreDataTypeFor,
        }),
      ),
    [
      unfilteredRows,
      scoreComparisonFilters,
      primaryExperimentId,
      comparableExperimentIds,
      scoreDataTypeFor,
    ],
  );

  useEffect(() => {
    if (items.status === "success") {
      // Store all experiment targets for peek navigation
      setDetailPageList(
        "experiment-items",
        rows.map((item: ExperimentItemsTableRow) => {
          // The list's own default target, same rule the peek uses for a row
          // click. A cell click overrides it via `clickedExperimentId`.
          const baselineExp = resolveExperimentPeekTarget({
            experiments: item.experiments,
            baselineId,
          });

          // Build experiment targets map for all experiments
          const experimentTargets = Object.fromEntries(
            item.experiments.map((exp) => [
              exp.experimentId,
              {
                traceId: exp.traceId,
                observationId: exp.observationId,
                timestamp: exp.startTime.toISOString(),
              },
            ]),
          );

          return {
            id: item.itemId,
            params: {
              // Primary trace params (baseline, for URL compat and initial load)
              traceId: baselineExp?.traceId ?? "",
              observation: baselineExp?.observationId ?? "",
              timestamp: baselineExp?.startTime?.toISOString() ?? "",
            },
            // All experiment targets for switching between experiments.
            // Kept out of `params` so they never leak into the URL.
            meta: { experimentTargets },
          };
        }),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.status, rows, baselineId]);

  // Plain English for the active comparisons, and for the table when they leave
  // nothing: "no regressions on this score" is an answer, not a broken table.
  const scoreComparisonPills = useMemo(
    () =>
      scoreComparisonFilters.map((filter) => ({
        filter,
        scoreName:
          scoreNamesByKey[scoreFieldForLevel(filter.level)].get(
            filter.scoreKey,
          ) ?? filter.scoreKey,
        comparisonName:
          selectedExperimentNames.find(
            (exp) => exp.experimentId === filter.comparisonExperimentId,
          )?.experimentName ?? filter.comparisonExperimentId,
      })),
    [scoreComparisonFilters, scoreNamesByKey, selectedExperimentNames],
  );

  const scoreComparisonEmptyMessage = useMemo(() => {
    if (rows.length > 0 || (items.rows ?? []).length === 0) return undefined;
    if (scoreComparisonPills.length !== 1)
      return scoreComparisonPills.length > 1
        ? "No item on this page matches every score comparison."
        : undefined;
    const [pill] = scoreComparisonPills;
    return describeEmptyScoreComparison({
      operator: pill.filter.operator,
      scoreName: pill.scoreName,
      comparisonName: pill.comparisonName,
    });
  }, [rows.length, items.rows, scoreComparisonPills]);

  const pagination = useMemo(
    () => ({
      totalCount: totalCount ?? null,
      // Without this the footer prints "of 1" for as long as the count query
      // is in flight behind rows that are already on screen.
      isTotalCountLoading,
      onChange: setPaginationState,
      state: paginationState,
    }),
    [isTotalCountLoading, paginationState, setPaginationState, totalCount],
  );

  // Compute selected observation IDs for batch evaluation
  const selectedObservationIds = useMemo(() => {
    const selectedItemIds = Object.keys(selectedRows);
    return (
      rows
        ?.filter((row) => selectedItemIds.includes(row.itemId))
        .flatMap((row) => row.experiments.map((exp) => exp.observationId))
        .filter((id): id is string => Boolean(id)) ?? []
    );
  }, [selectedRows, rows]);

  // Get example observation for preview in the evaluation dialog
  const exampleObservation = useMemo(() => {
    // Find first experiment with a non-null observationId from selected rows
    for (const row of rows ?? []) {
      if (!selectedRows[row.itemId]) continue;
      for (const exp of row.experiments) {
        if (exp.observationId && exp.traceId) {
          return {
            id: exp.observationId,
            traceId: exp.traceId,
            startTime: exp.startTime,
          };
        }
      }
    }
    return undefined;
  }, [rows, selectedRows]);

  // Count of selected items (not observations) for display
  const selectedItemCount = useMemo(() => {
    return Object.keys(selectedRows).filter((itemId) =>
      rows?.some((row) => row.itemId === itemId),
    ).length;
  }, [selectedRows, rows]);

  const batchEvaluationFilters = useMemo(
    () =>
      getExperimentBatchEvaluationFilters(
        filtersByExperiment,
        allExperimentIds,
        selectAll,
      ),
    [filtersByExperiment, allExperimentIds, selectAll],
  );
  const isBatchEvaluationDisabled =
    Boolean(groupedFilters.error) ||
    (selectAll && batchEvaluationFilters === null);

  // Build query for batch actions (includes experiment context filter and root span filter)
  const batchActionQuery = useMemo(
    () => ({
      filter: [
        ...(batchEvaluationFilters ?? []),
        // Include experiment context filter
        ...(allExperimentIds.length > 0
          ? [
              {
                column: "experimentId" as const,
                operator: "any of" as const,
                value: allExperimentIds,
                type: "stringOptions" as const,
              },
            ]
          : []),
        // Only target root spans of experiment items
        {
          column: "isExperimentItemRootSpan" as const,
          operator: "=" as const,
          value: true,
          type: "boolean" as const,
        },
      ],
      orderBy: orderByState,
    }),
    [batchEvaluationFilters, orderByState, allExperimentIds],
  );

  const handleColumnGroupToggle = useCallback(
    ({ groupId, enabledCount }: ColumnGroupTogglePayload) => {
      const props = scoreColumnScopeToggledProps({
        tableName: "experiment-items",
        groupId,
        enabledCount,
      });
      if (props) {
        capture("experiment:score_column_scope_toggled", props);
      }
    },
    [capture],
  );

  const tableActions: TableAction[] = hasEvalAccess
    ? [
        {
          id: ActionId.ObservationBatchEvaluation,
          type: BatchActionType.Create,
          label: "Evaluate",
          description: "Run evaluators on selected items",
          disabled: isBatchEvaluationDisabled,
          disabledReason: groupedFilters.error
            ? "Fix unavailable filter targets before evaluating items."
            : "Select individual rows to evaluate when experiments have different filters.",
          icon: <LightbulbIcon size="base" __rawClassName="sm:mr-2" />,
          customDialog: true,
          accessCheck: {
            scope: "evaluationRule:CUD",
          },
        } as TableAction,
      ]
    : [];

  return (
    <TableActionMenu
      projectId={projectId}
      actions={tableActions}
      tableName={BatchExportTableName.Sessions}
      selectionScope="crossPage"
      selection={{
        selectAll,
        onSelectAll: () => setSelectAll(true),
        selectedCount: selectedItemCount,
        pageSelectedCount: selectedItemCount,
        pageSize: paginationState.pageSize,
        pageIndex: paginationState.pageIndex,
        totalCount: totalCount ?? null,
        hasNextPage: false,
        isApproximate: false,
      }}
      onClearSelection={() => {
        setSelectedRows({});
        setSelectAll(false);
      }}
      onCustomAction={(actionId) => {
        if (
          actionId === ActionId.ObservationBatchEvaluation &&
          !isBatchEvaluationDisabled
        ) {
          setShowRunEvaluationDialog(true);
        }
      }}
    >
      {(selectionBar) => (
        <DataTableControlsProvider
          tableName={experimentItemsFilterConfig.tableName}
        >
          <div className="flex h-full w-full flex-col">
            <SearchableTableFilterLayout
              search={
                <TableSearchBar
                  size="large"
                  key={`${projectId}:${viewControllers.filterEditorResetKey}:${queryFilter.draftResetKey}`}
                  projectId={projectId}
                  tableName="experiment-items"
                  registry={searchRegistry}
                  filterState={queryFilter.searchBarFilterState}
                  setFilterState={queryFilter.setFilterState}
                  observed={toObservedOptions(
                    scoreFilterOptions,
                    isFilterOptionsLoading,
                  )}
                  isV4={true}
                />
              }
              toolbar={
                <>
                  <DataTableToolbar
                    columns={columns}
                    filterState={queryFilter.filterState}
                    viewConfig={{
                      tableName: TableViewPresetTableName.ExperimentItems,
                      projectId,
                      controllers: viewControllers,
                    }}
                    tableName={experimentItemsFilterConfig.tableName}
                    isV4={true}
                    onColumnGroupToggle={handleColumnGroupToggle}
                    columnsWithCustomSelect={["datasetItemId"]}
                    columnVisibility={columnVisibility}
                    setColumnVisibility={handleColumnVisibilityChange}
                    columnOrder={columnOrder}
                    setColumnOrder={handleColumnOrderChange}
                    orderByState={orderByState}
                    rowHeight={rowHeight}
                    setRowHeight={setRowHeight}
                    customRowHeight={customRowHeightMenu(adjustableRowHeight)}
                    toolbarSettings={toolbarSettings}
                    actionButtons={
                      queuedEvaluation.status.kind === "started" ||
                      ((selectAll || selectedItemCount > 0) &&
                        tableActions.length > 0)
                        ? [
                            queuedEvaluation.status.kind === "started" ? (
                              <QueuedEvaluationStatus
                                key="queued-evaluation-status"
                                ref={queuedEvaluation.setStatusRef}
                                projectId={projectId}
                                label={queuedEvaluation.status.label}
                                onDismiss={queuedEvaluation.dismiss}
                                onPauseReset={queuedEvaluation.onPauseReset}
                                onResumeReset={queuedEvaluation.onResumeReset}
                              />
                            ) : null,
                            null,
                          ]
                        : undefined
                    }
                  />

                  {/* Score comparison filters — evaluated over the loaded page */}
                  {scoreComparisonPills.length > 0 && (
                    <ScoreComparisonFilterPills
                      pills={scoreComparisonPills}
                      onRemove={removeScoreComparisonFilter}
                    />
                  )}

                  {groupedFilters.error && (
                    <p
                      role="alert"
                      className="text-destructive px-2 py-2 text-sm"
                    >
                      {groupedFilters.error}
                    </p>
                  )}
                  {filterOptionsError && (
                    <div
                      role="alert"
                      className="flex items-center gap-2 px-2 py-2 text-sm"
                    >
                      <span className="text-destructive">
                        {filterOptionsError}
                      </span>
                      <Button
                        text="Retry filter options"
                        variant="secondary"
                        size="sm"
                        onClick={retryFilterOptions}
                      />
                    </div>
                  )}
                </>
              }
            >
              <ExperimentFilterSidebar
                key={`${viewControllers.filterEditorResetKey}:${queryFilter.draftResetKey}`}
                filters={queryFilter.filterState}
                onChange={queryFilter.setFilterState}
                onClearAll={queryFilter.clearAll}
                targets={(searchRegistry.targeting?.targets ?? []).map(
                  (target) => ({
                    ...target,
                    label: target.displayLabel ?? target.label,
                  }),
                )}
                options={sidebarScoreOptions}
                legacyDefaultTarget={
                  searchRegistry.targeting?.legacyDefaultTarget ?? "baseline"
                }
                optionsError={filterOptionsError}
                onRetryOptions={retryFilterOptions}
              />

              <div className="flex flex-1 flex-col overflow-hidden">
                {layout === "matrix" ? (
                  hasSelectedRuns ? (
                    <ExperimentScoreMatrix
                      rows={unfilteredRows}
                      scoreRows={matrixScoreRows}
                      experiments={matrixExperiments}
                      colorExperimentIds={colorExperimentIds}
                      isLoading={items.status === "loading" || isViewLoading}
                      pagination={pagination}
                    />
                  ) : (
                    <div className="flex flex-1 items-center justify-center">
                      <span className="text-muted-foreground text-sm">
                        Please select a baseline experiment.
                      </span>
                    </div>
                  )
                ) : layout === "grid" ? (
                  hasSelectedRuns ? (
                    <ExperimentGridView
                      projectId={projectId}
                      baselineExperimentId={baselineId}
                      comparisonExperimentIds={
                        baselineId ? comparisonIds : allExperimentIds
                      }
                      useExperimentColors={hasBaseline}
                      showDiff={showComparisonDiff}
                      rows={rows}
                      isLoading={items.status === "loading" || isViewLoading}
                      ioLoading={ioLoading}
                      rowHeight={rowHeight}
                      customRowHeightPx={activeHeightPx}
                      onCustomRowHeightChange={setCustomPx}
                      onSelectRowHeight={setRowHeight}
                      showExpectedOutput={showExpectedOutput}
                      pagination={pagination}
                      observationScoreOrder={observationScoreOrder}
                      traceScoreOrder={traceScoreOrder}
                      showScoreLevelLabels={showScoreLevelLabels}
                      peekView={peekConfig}
                      columnVisibility={columnVisibility}
                      selectActionColumn={selectActionColumn}
                      selectionBar={selectionBar}
                      rowSelection={selectedRows}
                      setRowSelection={setSelectedRows}
                      highlightAllRows={selectAll}
                      noResultsMessage={
                        scoreComparisonEmptyMessage ? (
                          <span className="text-muted-foreground text-sm">
                            {scoreComparisonEmptyMessage}
                          </span>
                        ) : undefined
                      }
                    />
                  ) : (
                    <div className="flex flex-1 items-center justify-center">
                      <span className="text-muted-foreground text-sm">
                        Please select a baseline experiment.
                      </span>
                    </div>
                  )
                ) : (
                  <ExperimentCompareTable
                    dataUpdatedAt={dataUpdatedAt}
                    columns={columns}
                    rows={rows}
                    isLoading={items.status === "loading" || isViewLoading}
                    isError={items.status === "error"}
                    pagination={pagination}
                    selectionBar={selectionBar}
                    rowSelection={selectedRows}
                    setRowSelection={setSelectedRows}
                    setOrderBy={handleOrderByChange}
                    orderBy={orderByState}
                    columnOrder={columnOrder}
                    onColumnOrderChange={handleColumnOrderChange}
                    columnVisibility={columnVisibility}
                    onColumnVisibilityChange={handleColumnVisibilityChange}
                    rowHeight={rowHeight}
                    customRowHeightPx={activeHeightPx}
                    onCustomRowHeightChange={setCustomPx}
                    onSelectRowHeight={setRowHeight}
                    peekView={peekConfig}
                    noResultsMessage={
                      !hasSelectedRuns ? (
                        <span className="text-muted-foreground text-sm">
                          Please select a baseline experiment.
                        </span>
                      ) : scoreComparisonEmptyMessage ? (
                        <span className="text-muted-foreground text-sm">
                          {scoreComparisonEmptyMessage}
                        </span>
                      ) : undefined
                    }
                    highlightAllRows={selectAll}
                  />
                )}
              </div>
            </SearchableTableFilterLayout>

            {/* Peek view panel */}
            {peekConfig && (
              <TablePeekViewExperimentItemDetail
                {...peekConfig}
                projectId={projectId}
              />
            )}

            {/* Run Evaluation Dialog */}
            {showRunEvaluationDialog && !isBatchEvaluationDisabled && (
              <RunEvaluationDialog
                projectId={projectId}
                selectedObservationIds={selectedObservationIds}
                query={batchActionQuery}
                selectAll={selectAll}
                totalCount={
                  selectAll
                    ? (totalCount ?? 0) * allExperimentIds.length
                    : selectedItemCount
                }
                onClose={() => {
                  setShowRunEvaluationDialog(false);
                }}
                onCloseAutoFocus={queuedEvaluation.onDialogCloseAutoFocus}
                onSuccess={(summary) => {
                  setSelectedRows({});
                  setSelectAll(false);
                  if (summary) {
                    queuedEvaluation.markStarted({
                      label: formatQueuedEvaluationMessage(summary),
                    });
                  }
                }}
                experimentCount={allExperimentIds.length}
                exampleObservation={exampleObservation}
                sourceTable="experiment-items"
              />
            )}
          </div>
        </DataTableControlsProvider>
      )}
    </TableActionMenu>
  );
}
