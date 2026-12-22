import { useCallback, useMemo } from "react";
import {
  EvalTargetObject,
  eventFilterDefinition,
  experimentEvalFilterColsWithOptions,
  getFilterDefinitionForTarget,
  isTranscriptTargetObject,
  observationEvalFilterColsWithOptions,
  type ColumnDefinition,
  type FilterState,
  type TimeFilter,
} from "@langfuse/shared";

import { useEventsFilterOptions } from "@/src/features/events/hooks/useEventsFilterOptions";
import {
  type FieldRegistry,
  withFieldOptions,
} from "@/src/features/search-bar/lib/fields";
import {
  type ObservedOptions,
  toObservedOptions,
} from "@/src/features/search-bar/lib/observed-options";

import {
  removeInternalEvaluationEnvironmentColumnOptions,
  removeInternalEvaluationEnvironmentOptions,
} from "@/src/features/evals/v2/components/Evaluators/Testing/components/SampleObservationSelectorBase/fns/buildSampleQueryFilters";
import {
  DATASET_NAME_COLUMN,
  DATASET_NAME_FILTER_COLUMN,
  addDatasetNameObservedOptions,
  type DatasetFilterOption,
} from "@/src/features/evals/v2/utils/datasetNameFilter";
import { TRACE_EVAL_HIDDEN_FILTER_COLUMNS } from "@/src/features/evals/v2/constants/traceEvalHiddenFilterColumns";
import type { EvaluatorFilterExperience } from "@/src/features/evals/v2/types/evaluatorFilterExperience";

export type MapSampleObservedOptions = (
  observed: ObservedOptions | undefined,
) => ObservedOptions | undefined;

const optionColumn = (field: string) =>
  field === "tags" ? "traceTags" : field;

const BUILDER_FILTER_OPTION_COLUMNS = [
  "environment",
  "name",
  "traceTags",
  "traceName",
  "calledToolNames",
  "experimentDatasetId",
] satisfies NonNullable<
  Parameters<typeof useEventsFilterOptions>[0]["columns"]
>;

type SampleObservationFilterOptionsProps = {
  projectId: string;
  startTimeFilter: TimeFilter[];
  refiningFilter: FilterState;
  filterMode: EvaluatorFilterExperience;
  datasetOptions: DatasetFilterOption[];
  mapObservedOptions: MapSampleObservedOptions;
  activeRegistry: FieldRegistry;
  targetObject: EvalTargetObject;
};

export function useSampleObservationFilterOptions({
  projectId,
  startTimeFilter,
  refiningFilter,
  filterMode,
  datasetOptions,
  mapObservedOptions,
  activeRegistry,
  targetObject,
}: SampleObservationFilterOptionsProps) {
  // Transcript rules reject any other column or operator on save.
  const builderDefinition = isTranscriptTargetObject(targetObject)
    ? getFilterDefinitionForTarget(targetObject)
    : eventFilterDefinition;
  const options = useEventsFilterOptions({
    projectId,
    startTimeFilter,
    refiningFilter,
    includeApproxCount: true,
    lazy: filterMode === "query",
    columns:
      filterMode === "builder" ? BUILDER_FILTER_OPTION_COLUMNS : undefined,
    silence422: filterMode === "query",
  });
  const {
    filterOptions,
    isFilterOptionsPending,
    requestColumns: requestOptionColumns,
    retryColumn: retryOptionColumn,
    erroredColumns: optionErroredColumns,
    retryingColumns: optionRetryingColumns,
  } = options;
  const requestColumns = useCallback(
    (fields: readonly string[]) =>
      requestOptionColumns(fields.map(optionColumn)),
    [requestOptionColumns],
  );
  const retryColumn = useCallback(
    (field: string) => retryOptionColumn(optionColumn(field)),
    [retryOptionColumn],
  );
  const erroredColumns = useMemo(
    () =>
      optionErroredColumns?.has("traceTags")
        ? new Set([...optionErroredColumns, "tags"])
        : optionErroredColumns,
    [optionErroredColumns],
  );
  const retryingColumns = useMemo(
    () =>
      optionRetryingColumns?.has("traceTags")
        ? new Set([...optionRetryingColumns, "tags"])
        : optionRetryingColumns,
    [optionRetryingColumns],
  );
  const searchRegistry = useMemo(
    () =>
      withFieldOptions(
        activeRegistry,
        DATASET_NAME_COLUMN,
        datasetOptions.map((dataset) => ({
          value: dataset.id,
          displayValue: dataset.name,
        })),
      ),
    [activeRegistry, datasetOptions],
  );

  const observed = useMemo(() => {
    const visibleOptions = removeInternalEvaluationEnvironmentOptions(
      toObservedOptions(filterOptions, isFilterOptionsPending),
      { includePromptExperiments },
    );
    const aliasedOptions =
      visibleOptions !== undefined && visibleOptions.traceTags !== undefined
        ? { ...visibleOptions, tags: visibleOptions.traceTags }
        : visibleOptions;
    const mapped = mapObservedOptions(aliasedOptions);
    return addDatasetNameObservedOptions(mapped, datasetOptions);
  }, [
    datasetOptions,
    filterOptions,
    includePromptExperiments,
    isFilterOptionsPending,
    mapObservedOptions,
  ]);

  const builderColumns = useMemo<ColumnDefinition[]>(() => {
    const supportsDatasetName = searchRegistry.fields.some(
      (field) => field.id === DATASET_NAME_COLUMN,
    );
    const columnsWithOptions = removeInternalEvaluationEnvironmentColumnOptions(
      experimentEvalFilterColsWithOptions(
        filterOptions,
        observationEvalFilterColsWithOptions(
          { ...filterOptions, tags: filterOptions.traceTags },
          [...builderDefinition.columns],
        ),
      ),
      { includePromptExperiments },
    ).filter(
      (column) => !supportsDatasetName || column.id !== "experimentDatasetId",
    );
    const datasetColumn: ColumnDefinition = {
      name: DATASET_NAME_FILTER_COLUMN.name,
      id: "experimentDatasetId",
      aliases: DATASET_NAME_FILTER_COLUMN.aliases,
      type: "stringOptions",
      internal: DATASET_NAME_FILTER_COLUMN.internal,
      nullable: DATASET_NAME_FILTER_COLUMN.nullable,
      options: datasetOptions.map((dataset) => ({
        value: dataset.id,
        displayValue: dataset.name,
      })),
    };

    return supportsDatasetName
      ? [...columnsWithOptions, datasetColumn]
      : columnsWithOptions;
  }, [
    builderDefinition,
    datasetOptions,
    filterOptions,
    includePromptExperiments,
    searchRegistry,
  ]);

  const queryOnlyColumnIds = useMemo(
    () => [
      ...searchRegistry.fields
        .filter((field) => field.directFilter === false)
        .map((field) => field.filterColumn ?? field.id),
      // The builder shows these only on saved filters, which stay removable.
      ...(targetObject === EvalTargetObject.TRACE_TRANSCRIPT
        ? TRACE_EVAL_HIDDEN_FILTER_COLUMNS
        : []),
    ],
    [isTraceTarget, searchRegistry],
  );

  return {
    ...options,
    erroredColumns,
    retryingColumns,
    requestColumns,
    retryColumn,
    searchRegistry,
    observed,
    builderColumns,
    builderOperators: builderDefinition.operators,
    queryOnlyColumnIds,
  };
}
