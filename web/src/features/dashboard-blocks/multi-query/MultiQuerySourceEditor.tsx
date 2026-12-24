import { useId, type ReactNode } from "react";
import { CopyPlusIcon, EyeIcon, EyeOff, TrashIcon } from "@langfuse/icons";
import {
  getViewDeclaration,
  getValidAggregationsForMeasureType,
  isSuggestedWidgetView,
  resolveWidgetEditorVersion,
  views,
} from "@langfuse/shared/query";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { MultiQueryFilterBar } from "./MultiQueryFilterBar";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { EditorFieldRow } from "./EditorFieldRow";
import { InlineNameField } from "./InlineNameField";
import { seriesColor } from "@/src/features/widgets/chart-library/seriesColors";
import { type MultiQueryWidgetContext } from "./useMultiQueryWidget";
import {
  multiQueryDimensionLabel,
  readableMultiQueryField,
  readableMultiQueryMeasure,
} from "./multiQueryModel";
import { MAX_PIVOT_TABLE_DIMENSIONS } from "@/src/features/widgets/utils/pivot-table-utils";

import {
  type MultiQueryTab,
  getWidgetQueryView,
} from "@langfuse/shared/dashboards";

type MultiQuerySource = MultiQueryTab["queries"][number];

/** The default query name: its data source. */
function dataSourceName(view: string) {
  return view === "scores"
    ? "Score summary"
    : readableMultiQueryField(view.replaceAll("-", " "));
}

export function MultiQuerySourceEditor({
  source,
  chartType,
  index,
  context,
  lastRow,
  onChange,
  onDuplicate,
  onRemove,
  onHasInvalidFiltersChange,
}: {
  source: MultiQuerySource;
  chartType: MultiQueryTab["display"]["chartType"];
  index: number;
  context: MultiQueryWidgetContext;
  /** A row under Group by. */
  lastRow?: ReactNode;
  onChange: (source: MultiQuerySource) => void;
  onDuplicate: (() => void) | undefined;
  onRemove: (() => void) | undefined;
  onHasInvalidFiltersChange: (hasInvalidFilters: boolean) => void;
}) {
  const version = resolveWidgetEditorVersion({
    baseMinVersion: 1,
    activeVersion: context.readPath === "v4" ? "v2" : "v1",
    shape: {
      view: getWidgetQueryView(source.view),
      dimensions: source.dimensions,
      measures: source.metrics,
      filters: source.filters,
    },
  });
  const declaration = getViewDeclaration(
    getWidgetQueryView(source.view),
    version,
  );
  const isScoreSummary = source.view === "scores";
  const availableMeasures = isScoreSummary
    ? ["count", "value"]
    : Object.keys(declaration.measures);
  const defaultAggregation = (measure: string) => {
    if (isScoreSummary)
      return measure === "value" ? ("avg" as const) : ("count" as const);
    const declared = declaration.measures[measure]?.defaultAggregation;
    if (declared) return declared;
    if (measure === "count") return "count" as const;
    // Identifier measures such as user ids only count or count distinct.
    const valid = getValidAggregationsForMeasureType(
      declaration.measures[measure]?.type,
    );
    if (valid.includes("sum")) return "sum" as const;
    return valid.includes("uniq") ? ("uniq" as const) : valid[0]!;
  };
  const availableAggregations = (
    metric: MultiQuerySource["metrics"][number],
  ) => {
    if (isScoreSummary) {
      const allowed: (typeof metric.aggregation)[] = [];
      if (metric.measure === "count") allowed.push("count", "sum");
      if (metric.measure === "value") allowed.push("avg");
      return [...new Set([...allowed, metric.aggregation])];
    }
    if (metric.measure === "count") return ["count" as const];
    return getValidAggregationsForMeasureType(
      declaration.measures[metric.measure]?.type,
    );
  };
  const groupingFields = isScoreSummary
    ? [
        ...new Set([
          "name",
          "source",
          "dataType",
          ...source.dimensions.map((dimension) => dimension.field),
        ]),
      ]
    : Object.entries(declaration.dimensions)
        .filter(([, definition]) => !definition.uiHidden)
        .map(([field]) => field);
  const capture = usePostHogClientCapture();
  const track = (action: string, count?: number) =>
    capture("dashboard:block_interaction", {
      blockKind: "multiQuery",
      action,
      count,
      isV4: version === "v2",
    });
  const updateMetrics = (metrics: MultiQuerySource["metrics"]) => {
    const fields = new Set([
      ...metrics.map(
        (metric) =>
          `${metric.aggregation}_${declaration.measures[metric.measure]?.alias ?? metric.measure}`,
      ),
      ...source.dimensions.map((dimension) => dimension.field),
    ]);
    const orderBy = source.orderBy?.filter((order) => fields.has(order.field));
    onChange({
      ...source,
      metrics,
      orderBy: orderBy && orderBy.length > 0 ? orderBy : undefined,
    });
    track("multi_query_metric_changed", metrics.length);
  };
  const savedGrouping = source.dimensions.length > 1;
  const invalidGrouping =
    chartType === "PIVOT_TABLE" &&
    source.dimensions.length > MAX_PIVOT_TABLE_DIMENSIONS;
  const groupingDescriptionId = useId();
  const setGrouping = (field: string | undefined) => {
    const dimensions = field ? [{ field }] : [];
    const orderBy = source.orderBy?.filter(
      (order) =>
        source.metrics.some(
          (metric) =>
            order.field ===
            `${metric.aggregation}_${declaration.measures[metric.measure]?.alias ?? metric.measure}`,
        ) || order.field === field,
    );
    onChange({
      ...source,
      dimensions,
      orderBy: orderBy && orderBy.length > 0 ? orderBy : undefined,
    });
    track("multi_query_grouping_changed", dimensions.length);
  };
  const toggleHidden = () => {
    onChange({ ...source, hidden: !source.hidden || undefined });
    track("multi_query_series_visibility_changed");
  };
  const letter = String.fromCharCode(65 + index);
  const color = seriesColor(index);
  return (
    <section className="ph-no-capture flex min-w-0 flex-col gap-3 border-b pb-4">
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          aria-pressed={!source.hidden}
          aria-label={`${source.hidden ? "Show" : "Hide"} query ${letter}`}
          onClick={toggleHidden}
          className="focus-visible:ring-ring flex size-6 shrink-0 cursor-pointer items-center justify-center rounded border font-mono text-xs font-normal focus-visible:ring-2 focus-visible:outline-hidden"
          style={
            source.hidden
              ? { borderColor: color, color }
              : { borderColor: color, backgroundColor: color, color: "white" }
          }
        >
          {letter}
        </button>

        <div
          className={`flex min-w-0 flex-1 items-center ${source.hidden ? "opacity-50" : ""}`}
        >
          <InlineNameField
            label={`Query ${letter} name`}
            placeholder="Query name"
            value={source.label}
            emptyFallback={dataSourceName(source.view)}
            onChange={(label) => onChange({ ...source, label })}
          />
        </div>
        <IconButton
          label={
            source.hidden
              ? `Show query ${letter} on chart`
              : `Hide query ${letter} from chart`
          }
          icon={source.hidden ? EyeOff : EyeIcon}
          size="sm"
          onClick={toggleHidden}
        />
        {onDuplicate ? (
          <IconButton
            label={`Duplicate query ${letter}`}
            icon={CopyPlusIcon}
            size="sm"
            onClick={() => onDuplicate()}
          />
        ) : null}
        {onRemove ? (
          <IconButton
            label={`Remove query ${letter}`}
            icon={TrashIcon}
            size="sm"
            onClick={() => onRemove()}
          />
        ) : null}
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        <EditorFieldRow label="From">
          <div className="w-50 min-w-0">
            <SelectInput
              aria-label="Data source"
              placeholder="Choose data"
              value={source.view}
              options={[
                { value: "scores", label: dataSourceName("scores") },
                ...views.options
                  .filter(
                    (view) =>
                      isSuggestedWidgetView(view, version) ||
                      view === source.view,
                  )
                  .map((view) => ({
                    value: view,
                    label: dataSourceName(view),
                  })),
              ]}
              onValueChange={(view) => {
                const score =
                  view === "scores-numeric" || view === "scores-boolean";
                onChange({
                  ...source,
                  view,
                  // A name the user typed stays; the default follows the data.
                  label:
                    source.label === dataSourceName(source.view)
                      ? dataSourceName(view)
                      : source.label,
                  metrics: [
                    {
                      id: "value",
                      measure: score ? "value" : "count",
                      aggregation: score ? "avg" : "count",
                    },
                  ],
                  dimensions: [],
                  orderBy: undefined,
                });
                track("multi_query_source_changed");
              }}
            />
          </div>
        </EditorFieldRow>
        <EditorFieldRow label="Where">
          <MultiQueryFilterBar
            key={`${source.view}:${version}`}
            onHasInvalidFiltersChange={onHasInvalidFiltersChange}
            version={version}
            view={getWidgetQueryView(source.view)}
            projectId={context.projectId}
            dateRange={context.dateRange}
            filters={source.filters}
            onChange={(filters) => {
              onChange({ ...source, filters });
              track("multi_query_filter_changed", filters.length);
            }}
          />
        </EditorFieldRow>
        {source.metrics.map((metric, metricIndex) => (
          <EditorFieldRow
            key={metric.id}
            label={metricIndex === 0 ? "Aggregate" : ""}
          >
            {(metric.measure !== "count" || metric.aggregation !== "count") && (
              <div className="w-28 shrink-0">
                <SelectInput
                  aria-label="Aggregation"
                  placeholder="Choose aggregation"
                  value={metric.aggregation}
                  options={availableAggregations(metric).map((aggregation) => ({
                    value: aggregation,
                    label: /^p\d+$/.test(aggregation)
                      ? aggregation
                      : readableMultiQueryField(aggregation),
                  }))}
                  onValueChange={(aggregation) =>
                    updateMetrics(
                      source.metrics.map((item) =>
                        item.id === metric.id ? { ...item, aggregation } : item,
                      ),
                    )
                  }
                />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <SelectInput
                noCapture
                aria-label="Metric"
                placeholder="Choose metric"
                search={{ placeholder: "Find a metric" }}
                value={metric.measure}
                options={(isScoreSummary
                  ? [...new Set([...availableMeasures, metric.measure])]
                  : availableMeasures
                ).map((measure) => ({
                  value: measure,
                  label: readableMultiQueryMeasure(measure),
                }))}
                onValueChange={(measure) =>
                  updateMetrics(
                    source.metrics.map((item) =>
                      item.id === metric.id
                        ? {
                            ...item,
                            measure,
                            aggregation: defaultAggregation(measure),
                          }
                        : item,
                    ),
                  )
                }
              />
            </div>
            {source.metrics.length > 1 && (
              <IconButton
                label="Remove metric"
                icon={TrashIcon}
                size="sm"
                onClick={() =>
                  updateMetrics(
                    source.metrics.filter((item) => item.id !== metric.id),
                  )
                }
              />
            )}
          </EditorFieldRow>
        ))}
        <EditorFieldRow label="Group by">
          <div className="min-w-0 flex-1">
            <div className="w-50 min-w-0">
              <SelectInput
                aria-label="Group by"
                aria-describedby={
                  savedGrouping ? groupingDescriptionId : undefined
                }
                aria-invalid={invalidGrouping || undefined}
                error={invalidGrouping}
                value={
                  savedGrouping
                    ? "__saved_grouping__"
                    : source.dimensions[0]?.field
                }
                options={[
                  ...(savedGrouping
                    ? [
                        {
                          value: "__saved_grouping__",
                          disabled: true as const,
                          disabledReason:
                            "Choose one field to replace the saved breakdowns",
                          label: source.dimensions
                            .map(({ field }) =>
                              multiQueryDimensionLabel(source.view, field),
                            )
                            .join(" + "),
                        },
                      ]
                    : []),
                  ...groupingFields.map((field) => ({
                    value: field,
                    label: multiQueryDimensionLabel(source.view, field),
                  })),
                ]}
                placeholder="None"
                search={{ placeholder: "Find a field" }}
                emptyMessage="No grouping fields"
                clearAction={{
                  label: "Remove breakdown",
                  onClear: () => setGrouping(undefined),
                }}
                onValueChange={(field) => {
                  if (field !== "__saved_grouping__") setGrouping(field);
                }}
              />
            </div>
            {savedGrouping && (
              <p
                id={groupingDescriptionId}
                className={`mt-2 text-xs ${invalidGrouping ? "text-destructive" : "text-muted-foreground"}`}
              >
                {invalidGrouping
                  ? `Tables support at most ${MAX_PIVOT_TABLE_DIMENSIONS} breakdown fields. Choose one field or remove the breakdown to use a table, or switch chart type to keep the saved grouping.`
                  : "This saved query has several breakdowns. Choosing a field replaces them with one."}
              </p>
            )}
          </div>
        </EditorFieldRow>
        {lastRow}
      </div>
    </section>
  );
}
