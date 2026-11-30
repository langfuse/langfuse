import { useState } from "react";
import {
  CopyPlusIcon,
  PlusIcon,
  TrashIcon,
  EllipsisVertical,
  X,
} from "@langfuse/icons";
import {
  getViewDeclaration,
  getValidAggregationsForMeasureType,
  isSuggestedWidgetView,
  resolveWidgetEditorVersion,
  views,
} from "@langfuse/shared/query";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { SelectInput } from "@/src/components/design-system/SelectInput/SelectInput";
import { MultiSelectTagInput } from "@/src/components/design-system/MultiSelectTagInput/MultiSelectTagInput";
import { TagShell } from "@/src/components/design-system/Tag/Tag";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@/src/components/ui/popover";
import { ConnectedMetricsFilterBuilder } from "@/src/features/metrics/components/ConnectedMetricsFilterBuilder";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { EditorFieldRow } from "./EditorFieldRow";
import { InlineNameField } from "./InlineNameField";
import { seriesColor } from "@/src/features/widgets/chart-library/seriesColors";
import { type MultiQueryWidgetContext } from "./useMultiQueryWidget";
import { readableMultiQueryField } from "./multiQueryModel";

import {
  type MultiQueryTab,
  getWidgetQueryView,
} from "@langfuse/shared/dashboards";

type MultiQuerySource = MultiQueryTab["queries"][number];

/** The default series name: its data source. */
function dataSourceName(view: string) {
  return view === "scores"
    ? "Score summary"
    : readableMultiQueryField(view.replaceAll("-", " "));
}

/** Chip text for one filter, e.g. "Type is any of 8 values". */
function filterChip(filter: MultiQuerySource["filters"][number]) {
  const name = readableMultiQueryField(filter.column);
  const column = "key" in filter && filter.key ? `${name}.${filter.key}` : name;
  const raw: unknown = "value" in filter ? filter.value : "";
  const values = (Array.isArray(raw) ? raw : [raw]).map((value) =>
    value instanceof Date ? value.toLocaleString() : String(value ?? ""),
  );
  const operator =
    {
      "=": "is",
      "any of": "is any of",
      "none of": "is none of",
      "all of": "has all of",
    }[filter.operator as string] ?? filter.operator;
  return {
    column,
    operator,
    value: values.length > 2 ? `${values.length} values` : values.join(", "),
    title: `${column} ${operator} ${values.join(", ")}`.trim(),
  };
}

export function MultiQuerySourceEditor({
  source,
  index,
  context,
  onChange,
  onDuplicate,
  onRemove,
  hasInvalidFilters,
  onHasInvalidFiltersChange,
}: {
  source: MultiQuerySource;
  index: number;
  context: MultiQueryWidgetContext;
  onChange: (source: MultiQuerySource) => void;
  onDuplicate: (() => void) | undefined;
  onRemove: (() => void) | undefined;
  hasInvalidFilters: boolean;
  onHasInvalidFiltersChange: (hasInvalidFilters: boolean) => void;
}) {
  const [filtersOpen, setFiltersOpen] = useState(false);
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
  const nextMeasure = availableMeasures.find(
    (measure) =>
      !source.metrics.some(
        (metric) =>
          metric.measure === measure &&
          metric.aggregation === defaultAggregation(measure),
      ),
  );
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
  const canAddMetric =
    source.metrics.length < 5 && (!isScoreSummary || Boolean(nextMeasure));
  const addMetric = () => {
    const measure = nextMeasure;
    if (!measure) return;
    let next = 1;
    while (source.metrics.some((metric) => metric.id === `metric_${next}`))
      next++;
    updateMetrics([
      ...source.metrics,
      {
        id: `metric_${next}`,
        measure,
        aggregation: defaultAggregation(measure),
      },
    ]);
  };
  const groupedFields = source.dimensions.map((dimension) => dimension.field);
  const setGroupedFields = (fields: string[]) => {
    const dimensions = fields.slice(0, 3).map((field) => ({ field }));
    const orderBy = source.orderBy?.filter(
      (order) =>
        source.metrics.some(
          (metric) => order.field === `${metric.aggregation}_${metric.measure}`,
        ) || fields.includes(order.field),
    );
    onChange({
      ...source,
      dimensions,
      orderBy: orderBy && orderBy.length > 0 ? orderBy : undefined,
    });
    track("multi_query_grouping_changed", dimensions.length);
  };
  const letter = String.fromCharCode(65 + index);
  const color = seriesColor(index);
  const menuItems = [
    ...(onDuplicate
      ? [
          {
            id: "duplicate",
            type: "item" as const,
            title: "Duplicate series",
            icon: CopyPlusIcon,
            onClick: onDuplicate,
          },
        ]
      : []),
    ...(onRemove
      ? [
          {
            id: "remove",
            type: "item" as const,
            variant: "destructive" as const,
            title: "Remove series",
            icon: TrashIcon,
            onClick: onRemove,
          },
        ]
      : []),
  ];
  return (
    <section className="ph-no-capture flex min-w-0 flex-col gap-3 border-b pb-4">
      <div className="flex min-w-0 items-center gap-2">
        {onRemove ? (
          <button
            type="button"
            aria-pressed={!source.hidden}
            aria-label={`${source.hidden ? "Show" : "Hide"} series ${letter}`}
            onClick={() => {
              onChange({ ...source, hidden: !source.hidden || undefined });
              track("multi_query_series_visibility_changed");
            }}
            className="focus-visible:ring-ring flex size-6 shrink-0 cursor-pointer items-center justify-center rounded border font-mono text-xs font-bold focus-visible:ring-2 focus-visible:outline-hidden"
            style={
              source.hidden
                ? { borderColor: color, color }
                : { borderColor: color, backgroundColor: color, color: "white" }
            }
          >
            {letter}
          </button>
        ) : (
          <span
            className="flex size-6 shrink-0 items-center justify-center rounded font-mono text-xs font-bold text-white"
            style={{ backgroundColor: color }}
          >
            {letter}
          </span>
        )}
        <div
          className={`flex min-w-0 flex-1 items-center ${source.hidden ? "opacity-50" : ""}`}
        >
          <InlineNameField
            label={`Series ${letter} name`}
            placeholder="Series name"
            value={source.label}
            emptyFallback={dataSourceName(source.view)}
            onChange={(label) => onChange({ ...source, label })}
          />
        </div>
        {hasInvalidFilters ? (
          <span className="text-xs text-amber-600" role="status">
            Incomplete filter
          </span>
        ) : null}
        {menuItems.length > 0 ? (
          <DropdownMenu
            ariaLabel={`Series ${letter} actions`}
            items={menuItems}
          >
            {({ getTriggerProps }) => (
              <IconButton
                {...getTriggerProps()}
                label={`Series ${letter} actions`}
                icon={EllipsisVertical}
                size="sm"
              />
            )}
          </DropdownMenu>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-col gap-3">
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
          <Popover
            open={filtersOpen}
            onOpenChange={(open) => {
              setFiltersOpen(open);
              if (!open) onHasInvalidFiltersChange(false);
            }}
          >
            <PopoverAnchor asChild>
              <div className="border-input bg-background focus-within:ring-ring flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-1 rounded-md border px-1.5 py-1 focus-within:ring-2 focus-within:ring-offset-2">
                {source.filters.map((filter, filterIndex) => {
                  const chip = filterChip(filter);
                  return (
                    <TagShell key={filterIndex}>
                      <button
                        type="button"
                        className="min-w-0 truncate py-0.5 text-left"
                        title={chip.title}
                        aria-label={`Edit filter ${chip.column}`}
                        onClick={() => setFiltersOpen(true)}
                      >
                        {chip.column}
                        <span className="text-foreground-tertiary mx-1">
                          {chip.operator}
                        </span>
                        {chip.value}
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove filter ${chip.column}`}
                        className="text-foreground-tertiary hover:text-foreground -mr-0.5 flex shrink-0 items-center rounded-sm"
                        onClick={() => {
                          const filters = source.filters.filter(
                            (_, position) => position !== filterIndex,
                          );
                          onChange({ ...source, filters });
                          track("multi_query_filter_changed", filters.length);
                        }}
                      >
                        <X size="sm" />
                      </button>
                    </TagShell>
                  );
                })}
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label="Add filter"
                    className="h-5 min-w-8 flex-1 outline-hidden"
                  />
                </PopoverTrigger>
              </div>
            </PopoverAnchor>
            <PopoverContent
              align="start"
              className="ph-no-capture w-lg max-w-[90vw]"
            >
              <ConnectedMetricsFilterBuilder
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
            </PopoverContent>
          </Popover>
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
                value={metric.measure}
                options={(isScoreSummary
                  ? [...new Set([...availableMeasures, metric.measure])]
                  : availableMeasures
                ).map((measure) => ({
                  value: measure,
                  label: readableMultiQueryField(measure),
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
            {canAddMetric && metricIndex === source.metrics.length - 1 && (
              <IconButton
                label="Add metric"
                icon={PlusIcon}
                size="sm"
                onClick={addMetric}
              />
            )}
            {canAddMetric && metricIndex < source.metrics.length - 1 && (
              <span className="size-6 shrink-0" aria-hidden />
            )}
          </EditorFieldRow>
        ))}
        <EditorFieldRow label="Group by">
          <div className="min-w-0 flex-1">
            <MultiSelectTagInput
              aria-label="Group by"
              value={groupedFields}
              options={groupingFields.map((field) => ({
                value: field,
                label: readableMultiQueryField(field),
              }))}
              placeholder="Add field"
              searchPlaceholder="Find a field"
              emptyMessage="No grouping fields"
              onValueChange={setGroupedFields}
            />
          </div>
        </EditorFieldRow>
      </div>
    </section>
  );
}
