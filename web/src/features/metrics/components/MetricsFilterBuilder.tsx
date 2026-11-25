/* eslint-disable @typescript-eslint/no-use-before-define */
import { isEqual, startCase } from "lodash";
import { useState, type ComponentProps } from "react";

import {
  type ColumnDefinition,
  type FilterState,
  ObservationLevelDomain,
  ObservationTypeDomain,
  type SingleValueOption,
} from "@langfuse/shared";
import { type views } from "@langfuse/shared/query";
import { type z } from "zod";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { type RouterInputs, type RouterOutputs } from "@/src/utils/api";
import {
  displayNameForFilterColumn,
  mapViewFilterToUiTableFilter,
  partitionWidgetUiTableFiltersToView,
} from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";
import { ControlledFilterBuilderEditor } from "@/src/components/design-system/ControlledFilterBuilderEditor/ControlledFilterBuilderEditor";
import { normalizeSingleValueOptions } from "@/src/features/filters/lib/filter-transform";
import { sortOptionValues } from "@/src/features/filters/lib/option-sort";
import { type GetMetricsFilterColumnsParams } from "@/src/features/metrics/metricsFilterColumns";

const observationLevelOptions = ObservationLevelDomain.options.map((value) => ({
  value,
}));
const observationTypeOptions = ObservationTypeDomain.options.map((value) => ({
  value,
}));

type MetricsFilterBuilderProps = {
  view: z.infer<typeof views>;
  columns: ColumnDefinition[];
  columnsWithCustomSelect: string[];
  stringObjectValueOptions?: Record<string, SingleValueOption[]>;
  onStringObjectKeyChange?: (key: string) => void;
  filters: FilterState;
  onChange: (filters: FilterState) => void;
};

/** Renders the filter controls without fetching. */
export function MetricsFilterBuilder(props: MetricsFilterBuilderProps) {
  return <MetricsFilterEditor key={props.view} {...props} />;
}

function MetricsFilterEditor({
  view,
  columns,
  columnsWithCustomSelect,
  stringObjectValueOptions,
  onStringObjectKeyChange,
  filters,
  onChange,
}: MetricsFilterBuilderProps) {
  const editorFilters = viewFiltersToEditorFilters(view, filters);
  const renderable = editorFilters.filter((filter) =>
    resolvesToColumn(filter, columns),
  );
  type EditorProps = ComponentProps<typeof ControlledFilterBuilderEditor>;
  const [draft, setDraft] = useState<EditorProps["draft"]>(() =>
    renderable.length > 0 ? renderable : [{}],
  );
  const [editorVersion, setEditorVersion] = useState(0);
  const [previousRenderable, setPreviousRenderable] = useState(renderable);
  const [lastEmitted, setLastEmitted] = useState<FilterState>();
  if (!isEqual(previousRenderable, renderable)) {
    setPreviousRenderable(renderable);
    if (!isEqual(lastEmitted, filters)) {
      setDraft(renderable.length > 0 ? renderable : [{}]);
      setEditorVersion(editorVersion + 1);
    }
  }
  const unsupportedColumns = Array.from(
    new Set(
      hiddenEditorFilters(view, filters, columns).map(unsupportedFilterLabel),
    ),
  ).join(", ");

  return (
    <div className="space-y-2">
      {unsupportedColumns.length > 0 && (
        <Banner
          variant="warning"
          title="Unsupported filters"
          actions={[
            {
              text: "Remove hidden filters",
              onClick: () =>
                onChange(editorFiltersToViewFilters(view, renderable)),
            },
          ]}
        >
          {`These filters are not supported for ${startCase(view)} and are hidden: `}
          <span className="ph-no-capture">{unsupportedColumns}</span>
          {". Switch back to a compatible view to edit them, or remove them."}
        </Banner>
      )}
      <ControlledFilterBuilderEditor
        columns={columns.map((column) => ({
          ...column,
          allowCustomValues: columnsWithCustomSelect.includes(column.id),
          ...(column.type === "stringObject" &&
          (stringObjectValueOptions || onStringObjectKeyChange)
            ? { valueSuggestionsByKey: stringObjectValueOptions ?? {} }
            : {}),
        }))}
        draft={draft}
        key={editorVersion}
        onDraftChange={(next, { validFilters }) => {
          setDraft(next);
          const merged = applyEditorChange(
            view,
            columns,
            filters,
            validFilters,
          );
          setLastEmitted(merged);
          onChange(merged);
          if (onStringObjectKeyChange && next.length === draft.length) {
            next.forEach((row, index) => {
              const previous = draft[index];
              if (
                row.type === "stringObject" &&
                row.key &&
                (row.column !== previous?.column || row.key !== previous.key)
              ) {
                onStringObjectKeyChange(row.key);
              }
            });
          }
        }}
      />
    </div>
  );
}

/** buildV1FilterColumnsParams assembles the metric filter column options from the v1 endpoints; v1 keeps plain-string columns, so the events-only suggestion lists stay empty. */
export const buildV1FilterColumnsParams = ({
  view,
  traceFilterOptions,
  generationsFilterOptions,
  environmentFilterOptions,
  evaluatorOptions = [],
}: {
  view: z.infer<typeof views>;
  traceFilterOptions: RouterOutputs["traces"]["filterOptions"] | undefined;
  generationsFilterOptions:
    | RouterOutputs["generations"]["filterOptions"]
    | undefined;
  environmentFilterOptions:
    | RouterOutputs["projects"]["environmentFilterOptions"]
    | undefined;
  evaluatorOptions?: SingleValueOption[];
}): GetMetricsFilterColumnsParams => ({
  selectedView: view,
  viewVersion: "v1",
  environmentOptions:
    environmentFilterOptions?.map((value) => ({
      value: value.environment,
    })) ?? [],
  nameOptions: normalizeSingleValueOptions(traceFilterOptions?.name),
  observationNameOptions: normalizeSingleValueOptions(
    generationsFilterOptions?.name,
  ),
  tagsOptions: traceFilterOptions?.tags ?? [],
  modelOptions: generationsFilterOptions?.model ?? [],
  toolNamesOptions: generationsFilterOptions?.toolNames ?? [],
  calledToolNamesOptions: generationsFilterOptions?.calledToolNames ?? [],
  observationLevelOptions,
  experimentNameOptions: [],
  experimentDatasetOptions: [],
  observationTypeOptions,
  userOptions: [],
  sessionOptions: [],
  versionOptions: [],
  releaseOptions: [],
  scoreNameOptions: [],
  experimentIdOptions: [],
  evaluatorOptions,
  metadataKeyOptions: [],
});

/** buildV2FilterColumnsParams assembles the metric filter column options from the v2 events filter-options discovery; closed Type/Level enums come from the domain schemas. */
export const buildV2FilterColumnsParams = ({
  view,
  filterOptions,
  slowFilterOptions,
  datasets,
  evaluatorOptions = [],
  metadataKeys,
}: {
  view: z.infer<typeof views>;
  filterOptions: RouterOutputs["events"]["filterOptions"] | undefined;
  slowFilterOptions?: RouterOutputs["events"]["filterOptions"];
  datasets: Array<{ id: string; name: string }> | undefined;
  evaluatorOptions?: SingleValueOption[];
  metadataKeys?: string[];
}): GetMetricsFilterColumnsParams => {
  const datasetIds = new Set(
    (filterOptions?.experimentDatasetId ?? []).map((e) => e.value),
  );
  return {
    selectedView: view,
    viewVersion: "v2",
    environmentOptions: filterOptions?.environment ?? [],
    nameOptions: normalizeSingleValueOptions(filterOptions?.traceName),
    observationNameOptions: normalizeSingleValueOptions(filterOptions?.name),
    tagsOptions: sortOptionValues(filterOptions?.traceTags ?? []),
    modelOptions: filterOptions?.providedModelName ?? [],
    toolNamesOptions: slowFilterOptions?.toolNames ?? [],
    calledToolNamesOptions: filterOptions?.calledToolNames ?? [],
    skillNamesAvailableOptions: filterOptions?.skillNamesAvailable ?? [],
    skillsNamesLoadedOptions: filterOptions?.skillsNamesLoaded ?? [],
    observationLevelOptions,
    experimentNameOptions: filterOptions?.experimentName ?? [],
    experimentDatasetOptions:
      datasets
        ?.filter((d) => datasetIds.has(d.id))
        .map((d) => ({ value: d.id, displayValue: d.name })) ?? [],
    observationTypeOptions,
    userOptions: normalizeSingleValueOptions(filterOptions?.userId),
    sessionOptions: normalizeSingleValueOptions(filterOptions?.sessionId),
    versionOptions: normalizeSingleValueOptions(filterOptions?.version),
    releaseOptions: normalizeSingleValueOptions(filterOptions?.release),
    scoreNameOptions: scoreNameOptionsForView(view, filterOptions),
    experimentIdOptions: normalizeSingleValueOptions(
      filterOptions?.experimentId,
    ),
    evaluatorOptions,
    metadataKeyOptions: metadataKeys ?? [],
  };
};

/** scoreNameOptionsForView sources Score Name suggestions from the view's score facet. */
const scoreNameOptionsForView = (
  view: z.infer<typeof views>,
  filterOptions: RouterOutputs["events"]["filterOptions"] | undefined,
): SingleValueOption[] => {
  if (view === "scores-numeric") {
    return (filterOptions?.scores_avg ?? []).map((value) => ({ value }));
  }
  if (view === "scores-categorical") {
    return (filterOptions?.score_categories ?? []).map((category) => ({
      value: category.label,
    }));
  }
  if (view === "scores-boolean") {
    return (filterOptions?.score_booleans ?? []).map((value) => ({ value }));
  }
  return [];
};

/** viewFiltersToEditorFilters relabels canonical view-dimension rows into UI-table labels for the builder, preserving unmapped rows. */
const viewFiltersToEditorFilters = (
  view: z.infer<typeof views>,
  filters: FilterState,
): FilterState => {
  const { mappedFilters, unsupportedFilters } =
    partitionWidgetUiTableFiltersToView(view, filters);
  return [
    ...mapViewFilterToUiTableFilter(view, mappedFilters),
    ...unsupportedFilters,
  ];
};

/** editorFiltersToViewFilters canonicalizes edited UI-table rows back into view-dimension space, preserving unmapped rows. */
const editorFiltersToViewFilters = (
  view: z.infer<typeof views>,
  filters: FilterState,
): FilterState => {
  const { mappedFilters, unsupportedFilters } =
    partitionWidgetUiTableFiltersToView(view, filters);
  return [...mappedFilters, ...unsupportedFilters];
};

/**
 * resolvesToColumn reports whether the builder has a column definition able to
 * render the row. A numeric (`numberObject`) row on a stringObject column
 * resolves only if the column has `numericValues`: a widget
 * switched away from the v2 observations view keeps its numeric metadata
 * filters in the form, which the other views reject.
 */
const resolvesToColumn = (
  filter: FilterState[number],
  columns: ColumnDefinition[],
): boolean =>
  columns.some(
    (column) =>
      (column.id === filter.column ||
        column.name === filter.column ||
        column.aliases?.includes(filter.column) === true) &&
      !(
        filter.type === "numberObject" &&
        column.type === "stringObject" &&
        !column.numericValues
      ),
  );

/** hiddenEditorFilters lists the editor rows no column of the view can render. */
const hiddenEditorFilters = (
  view: z.infer<typeof views>,
  filters: FilterState,
  columns: ColumnDefinition[],
): FilterState =>
  viewFiltersToEditorFilters(view, filters).filter(
    (filter) => !resolvesToColumn(filter, columns),
  );

/**
 * applyEditorChange turns the builder's edited rows into the new form value.
 * The builder only sees rendered rows, so the hidden ones are re-appended:
 * an edit keeps them and switching back to a compatible view restores them.
 * Rows the builder emits that the view cannot render are stale copies from
 * before a view switch; the form value stays their only source.
 */
const applyEditorChange = (
  view: z.infer<typeof views>,
  columns: ColumnDefinition[],
  filters: FilterState,
  next: FilterState,
): FilterState =>
  editorFiltersToViewFilters(view, [
    ...next.filter((filter) => resolvesToColumn(filter, columns)),
    ...hiddenEditorFilters(view, filters, columns),
  ]);

/**
 * unsupportedFilterLabel names a hidden row in the banner. A numeric key/value
 * row names its key: the column's text rows may still render.
 */
const unsupportedFilterLabel = (filter: FilterState[number]): string => {
  const column = displayNameForFilterColumn(filter.column);
  return filter.type === "numberObject"
    ? `${column}.${filter.key} (numeric)`
    : column;
};

/** EventFilterOptionsColumn is one facet column the events filter-options endpoint understands. */
export type EventFilterOptionsColumn = NonNullable<
  RouterInputs["events"]["filterOptions"]["columns"]
>[number];

/** @internal */
export const __test = {
  buildV2FilterColumnsParams,
  viewFiltersToEditorFilters,
  editorFiltersToViewFilters,
  resolvesToColumn,
  applyEditorChange,
};
