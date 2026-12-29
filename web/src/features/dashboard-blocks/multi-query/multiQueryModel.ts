import { startCase } from "lodash";
import { InvalidRequestError, type FilterState } from "@langfuse/shared";
import { homeCategoryQuery, isHomeCategoryMeasure } from "./homeCategoryQuery";
import { homeScoreAggregate } from "./homeScoreAggregate";
import {
  multiQueryTabSaveSchema,
  getWidgetQueryView,
  type MultiQueryTab,
} from "@langfuse/shared/dashboards";
import {
  getResultUnit,
  getViewDeclaration,
  measureLabelOverride,
  resolveWidgetRenderVersion,
  validateQuery,
  type QueryType,
  type ViewVersion,
} from "@langfuse/shared/query";
import {
  displayNameForViewField,
  mapLegacyUiTableFilterToView,
} from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";
import { mergeWidgetAndDashboardFilters } from "@/src/features/widgets/utils";
import { isTimeSeriesChart } from "@/src/features/widgets/chart-library/utils";
import {
  seriesColor,
  seriesFillColor,
} from "@/src/features/widgets/chart-library/seriesColors";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import {
  dashboardDateRangeAggregationSettings,
  findClosestDashboardInterval,
} from "@/src/utils/date-range-utils";
import {
  applyTimeBucketLimit,
  isFixedTimeBucket,
  type FixedTimeBucket,
} from "./timeBuckets";

export type MultiQuerySource = MultiQueryTab["queries"][number];
export type MultiQueryContext = {
  dateRange: { from: Date; to: Date };
  filterState: FilterState;
  readPath: ResolvedReadPath;
};
export type PlannedMultiQuery = {
  source: MultiQuerySource;
  query: QueryType;
  version: ViewVersion;
  dimensions: string[];
  homeCategory?: ReturnType<typeof homeCategoryQuery>;
  homeScoreFilters?: ReturnType<typeof homeScoreAggregate>;
};
export type MultiQueryPlan = {
  queries: PlannedMultiQuery[];
  warnings: string[];
  /** Set when the chart's fixed bucket size is too fine for the range. */
  coarsenedTimeBuckets?: {
    requested: FixedTimeBucket;
    applied: FixedTimeBucket;
  };
};
export type MultiQueryResult = {
  data: Record<string, unknown>[] | undefined;
  isPending: boolean;
  isError: boolean;
  error: string | null;
  /** True when this slot streams ClickHouse progress instead of a one-shot fetch. */
  usesBackendProgress?: boolean;
  progress?: {
    read_rows: number;
    total_rows_to_read: number;
    percent: number;
  } | null;
};

const spinnerProgress = { type: "spinner" as const };

export type MultiQueryLoadingProgress =
  | typeof spinnerProgress
  | { type: "indeterminate" }
  | {
      type: "determinate";
      fraction: number;
      read_rows: number;
      total_rows_to_read: number;
    };

/**
 * ClickHouse progress for a chart that is still loading. The fraction is the
 * mean of each streaming query's monotonic percent. A query that already
 * finished stays in that mean, and a failed query stays at the percent it
 * reported (zero when it reported none), so the bar neither rewinds nor
 * counts a failure as complete. A one-shot fetch keeps the spinner.
 */
export function multiQueryLoadingProgress(
  plan: MultiQueryPlan,
  results: MultiQueryResult[],
): MultiQueryLoadingProgress {
  const slots = plan.queries.map((_, index) => results[index]);
  if (slots.every((result) => result && !result.isPending))
    return spinnerProgress;
  const streaming = slots.filter((result): result is MultiQueryResult =>
    Boolean(result?.usesBackendProgress),
  );
  const pending = streaming.filter((result) => result.isPending);
  if (pending.length === 0) return spinnerProgress;
  if (pending.some((result) => !result.progress))
    return { type: "indeterminate" as const };
  const read_rows = streaming.reduce(
    (sum, result) => sum + (result.progress?.read_rows ?? 0),
    0,
  );
  const total_rows_to_read = streaming.reduce(
    (sum, result) => sum + (result.progress?.total_rows_to_read ?? 0),
    0,
  );
  const fraction =
    streaming.reduce((sum, result) => {
      const reported = result.progress?.percent;
      const percent = reported ?? (result.isError || result.isPending ? 0 : 1);
      return sum + Math.min(1, Math.max(0, percent));
    }, 0) / streaming.length;
  return {
    type: "determinate",
    fraction,
    read_rows,
    total_rows_to_read,
  };
}

export type MultiQueryValue = {
  seriesId: string;
  queryId: string;
  metricId: string;
  queryLabel: string;
  metricLabel: string;
  time: string | null;
  dimensions: Record<string, string | null>;
  value: number | null;
  unit: string | undefined;
  evaluationCount?: number;
  bin?: string;
};
export type MultiQuerySeries = {
  id: string;
  label: string;
  unit: string | undefined;
  bucketUnit?: string;
  aggregation: string;
  color: string;
  fillColor: string;
};

export const readableMultiQueryField = (field: string) => {
  const words = field.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The breakdown field's name: the filter name of the same field, if it has one. */
export const multiQueryDimensionLabel = (
  view: MultiQuerySource["view"],
  field: string,
) => {
  if (field === "aiGatewayMcpServerName") return "Server";
  return (
    displayNameForViewField(getWidgetQueryView(view), field) ??
    startCase(field).replace(/\bId\b/g, "ID")
  );
};
export const readableMultiQueryMeasure = (measure: string) =>
  measureLabelOverride(measure) ?? readableMultiQueryField(measure);
export function multiQueryMetricLabel(
  metric: MultiQuerySource["metrics"][number],
) {
  if (metric.label) return metric.label;
  if (metric.measure === "count" && metric.aggregation === "count")
    return "Count";
  const aggregation = metric.aggregation.startsWith("p")
    ? metric.aggregation
    : readableMultiQueryField(metric.aggregation);
  return `${aggregation} ${readableMultiQueryMeasure(metric.measure).toLowerCase()}`;
}

export function createMultiQueryTab(): MultiQueryTab {
  return {
    id: "chart",
    label: "Chart",
    queries: [
      {
        id: "a",
        label: "Observations",
        view: "observations",
        metrics: [{ id: "count", measure: "count", aggregation: "count" }],
        dimensions: [],
        filters: [],
      },
    ],
    display: {
      chartType: "VERTICAL_BAR",
      rowLimit: 100,
      bins: 10,
      legend: true,
    },
  };
}

/** Rendering choices with the same query grain reuse the production query cache. */
function queryChartType(type: MultiQueryTab["display"]["chartType"]) {
  if (isTimeSeriesChart(type)) return "LINE_TIME_SERIES";
  if (type === "HORIZONTAL_BAR") return "VERTICAL_BAR";
  return type;
}

export function buildMultiQueryPlan(
  config: MultiQueryTab,
  context: MultiQueryContext,
  selectedQueryIds?: readonly string[],
): MultiQueryPlan {
  const parsed = multiQueryTabSaveSchema.safeParse({
    ...config,
    // Formulas run on returned data and must not interrupt their input queries.
    formulas: undefined,
    label: config.label || "Preview",
    queries: config.queries.map((source) => ({
      ...source,
      label: source.label || "Query",
    })),
  });
  if (!parsed.success)
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "Invalid chart configuration",
    );
  if (!(context.dateRange.from < context.dateRange.to))
    throw new InvalidRequestError("Choose a valid time range");
  const warnings: string[] = [];
  const timeSeries = isTimeSeriesChart(config.display.chartType);
  const { timeBuckets } = config.display;
  // The v3 endpoint behind Home category measures picks its own buckets. Every
  // query of the chart follows, so that they share one time axis.
  const automaticOnly =
    context.readPath === "v3" &&
    config.queries.some((source) =>
      source.metrics.some(({ measure }) => isHomeCategoryMeasure(measure)),
    );
  const fixedTimeBucket =
    timeSeries && !automaticOnly && isFixedTimeBucket(timeBuckets)
      ? applyTimeBucketLimit(timeBuckets, context.dateRange)
      : undefined;
  const granularity: NonNullable<QueryType["timeDimension"]>["granularity"] =
    fixedTimeBucket ??
    (timeBuckets === "dashboard"
      ? (dashboardDateRangeAggregationSettings[
          findClosestDashboardInterval(context.dateRange) ?? "last7Days"
        ].dateTrunc ?? "day")
      : "auto");
  const queries = config.queries
    .filter(
      (source) => !selectedQueryIds || selectedQueryIds.includes(source.id),
    )
    .map((source): PlannedMultiQuery => {
      const readVersion = context.readPath === "v4" ? "v2" : "v1";
      const version =
        source.view === "scores"
          ? readVersion
          : resolveWidgetRenderVersion({
              newestReadableVersion: readVersion,
              shape: {
                view: getWidgetQueryView(source.view),
                measures: source.metrics,
                dimensions: source.dimensions,
                filters: [...source.filters, ...context.filterState],
              },
            });
      const declaration = getViewDeclaration(
        getWidgetQueryView(source.view),
        version,
      );
      const localFilters = mapLegacyUiTableFilterToView(
        getWidgetQueryView(source.view),
        source.filters,
      );
      if (localFilters.length !== source.filters.length)
        throw new InvalidRequestError(
          `${source.label}: remove filters that are not supported by this data source`,
        );
      const mappedGlobal = mapLegacyUiTableFilterToView(
        getWidgetQueryView(source.view),
        context.filterState,
      );
      if (
        source.view === "scores" &&
        mappedGlobal.length !== context.filterState.length
      ) {
        throw new InvalidRequestError(
          `${source.label}: a dashboard filter is unavailable for this score query`,
        );
      }
      if (mappedGlobal.length !== context.filterState.length)
        warnings.push(
          `${source.label}: some dashboard filters do not apply to this data source`,
        );
      if (
        localFilters.some((filter) => filter.column === "environment") &&
        mappedGlobal.some((filter) => filter.column === "environment")
      )
        warnings.push(
          `${source.label}: its environment filter overrides the dashboard environment`,
        );
      const dimensions = [
        ...new Set([
          ...source.dimensions.map((dimension) => dimension.field),
          ...source.metrics.flatMap(
            (metric) =>
              declaration.measures[metric.measure]?.requiresDimension ?? [],
          ),
        ]),
      ];
      const metrics = source.metrics.map(({ measure, aggregation }) => ({
        measure,
        aggregation,
      }));
      const needsBucketCount =
        (timeSeries &&
          dimensions.length > 0 &&
          !metrics.some((metric) => isHomeCategoryMeasure(metric.measure))) ||
        metrics.some(
          (metric) =>
            !["count", "sum", "uniq", "histogram"].includes(metric.aggregation),
        );
      if (
        needsBucketCount &&
        !metrics.some(
          (metric) =>
            metric.measure === "count" && metric.aggregation === "count",
        )
      )
        metrics.push({ measure: "count", aggregation: "count" });
      const query: QueryType = {
        view: getWidgetQueryView(source.view),
        metrics,
        dimensions: dimensions.map((field) => ({ field })),
        filters: mergeWidgetAndDashboardFilters({
          view: getWidgetQueryView(source.view),
          widgetFilters: source.filters,
          dashboardFilters: context.filterState,
        }),
        timeDimension: timeSeries ? { granularity } : null,
        fromTimestamp: context.dateRange.from.toISOString(),
        toTimestamp: context.dateRange.to.toISOString(),
        orderBy:
          source.orderBy ??
          (config.display.chartType === "PIVOT_TABLE" &&
          config.display.defaultSort
            ? [
                {
                  field: config.display.defaultSort.column,
                  direction:
                    config.display.defaultSort.order === "ASC" ? "asc" : "desc",
                },
              ]
            : undefined) ??
          (!timeSeries &&
          !metrics.some((metric) => metric.aggregation === "histogram")
            ? [
                {
                  field: `${metrics[0]!.aggregation}_${declaration.measures[metrics[0]!.measure]?.alias ?? metrics[0]!.measure}`,
                  direction: "desc",
                },
              ]
            : null),
        chartConfig: {
          type: queryChartType(config.display.chartType),
          bins: config.display.bins ?? 10,
          ...(!timeSeries ? { row_limit: config.display.rowLimit ?? 100 } : {}),
        },
      };
      const validation = validateQuery(query, version);
      if (!validation.valid)
        throw new InvalidRequestError(`${source.label}: ${validation.reason}`);
      const homeCategory =
        context.readPath === "v3" ? homeCategoryQuery(query) : undefined;
      const homeScoreFilters =
        source.view === "scores" ? homeScoreAggregate(query) : undefined;
      return {
        source,
        query,
        version: homeCategory ? "v1" : version,
        dimensions,
        homeCategory,
        homeScoreFilters,
      };
    });
  return {
    queries,
    warnings,
    coarsenedTimeBuckets:
      isFixedTimeBucket(timeBuckets) &&
      fixedTimeBucket &&
      fixedTimeBucket !== timeBuckets
        ? { requested: timeBuckets, applied: fixedTimeBucket }
        : undefined,
  };
}

const finite = (value: unknown): number | null =>
  value === null ||
  value === undefined ||
  value === "" ||
  !Number.isFinite(Number(value))
    ? null
    : Number(value);
const dimensionText = (value: unknown): string | null => {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string") return value;
  return JSON.stringify(value);
};

export function normalizeMultiQueryResults(
  plan: MultiQueryPlan,
  results: MultiQueryResult[],
) {
  const values: MultiQueryValue[] = [];
  const bucketTimes = new Set<string>();
  const descriptions = new Map<
    string,
    Omit<MultiQuerySeries, "color" | "fillColor">
  >();
  const failures: { id: string; label: string; message: string }[] = [];
  let pending = false;
  for (const [index, item] of plan.queries.entries()) {
    const result = results[index];
    if (!result || result.isPending) {
      pending = true;
      continue;
    }
    if (result.isError) {
      failures.push({
        id: item.source.id,
        label: item.source.label,
        message: result.error ?? "This query could not be loaded",
      });
      continue;
    }
    const resultVersion = item.homeCategory ? "v2" : item.version;
    const declaration = getViewDeclaration(
      getWidgetQueryView(item.source.view),
      resultVersion,
    );
    for (const row of result.data ?? []) {
      const dimensions = Object.fromEntries(
        item.dimensions.map((field) => [
          field,
          dimensionText(row[declaration.dimensions[field]?.alias ?? field]),
        ]),
      );
      const dimensionLabel = Object.values(dimensions)
        .map((value) => value ?? "Unknown")
        .join(" · ");
      const time =
        typeof row.time_dimension === "string" ? row.time_dimension : null;
      if (time) bucketTimes.add(time);
      const count = finite(row.count_count);
      if (
        time &&
        item.dimensions.length > 0 &&
        Object.values(dimensions).every((value) => value === null) &&
        (count === 0 ||
          item.source.metrics.some((metric) =>
            ["costByType", "usageByType"].includes(metric.measure),
          ))
      )
        continue;
      for (const metric of item.source.metrics) {
        const metricLabel = multiQueryMetricLabel(metric);
        const id = `${item.source.id}.${metric.id}${item.dimensions.length > 0 ? `:${JSON.stringify(dimensions)}` : ""}`;
        const labels = [];
        if (!dimensionLabel || plan.queries.length > 1)
          labels.push(item.source.label);
        if (
          item.source.metrics.length > 1 ||
          (!dimensionLabel && metric.label && metricLabel !== item.source.label)
        )
          labels.push(metricLabel);
        if (dimensionLabel) labels.push(dimensionLabel);
        const label = labels.join(" · ");
        const bucketUnit = getResultUnit(
          getWidgetQueryView(item.source.view),
          metric.measure,
          metric.aggregation,
          resultVersion,
        );
        const unit =
          metric.aggregation === "histogram" ? "integer" : bucketUnit;
        descriptions.set(id, {
          id,
          label,
          unit,
          bucketUnit:
            metric.aggregation === "histogram" ? bucketUnit : undefined,
          aggregation: metric.aggregation,
        });
        const common = {
          seriesId: id,
          queryId: item.source.id,
          metricId: metric.id,
          queryLabel: item.source.label,
          metricLabel,
          time,
          dimensions,
          unit,
        };
        const raw =
          row[
            `${metric.aggregation}_${declaration.measures[metric.measure]?.alias ?? metric.measure}`
          ];
        const bins =
          metric.aggregation === "histogram" && Array.isArray(raw) ? raw : null;
        if (values.length + (bins?.length ?? 1) > 100_000) {
          return {
            values: [],
            bucketTimes: [],
            series: [],
            pending: false,
            status: "error" as const,
            failures: [
              {
                id: item.source.id,
                label: item.source.label,
                message:
                  "The chart returned too many values. Narrow its time range or breakdown.",
              },
            ],
          };
        }
        if (bins) {
          for (const bin of bins)
            if (Array.isArray(bin) && bin.length >= 3)
              values.push({
                ...common,
                value: finite(bin[2]),
                bin: `[${bin[0]}, ${bin[1]})${bucketUnit ? ` ${bucketUnit}` : ""}`,
              });
        } else {
          const empty =
            count === 0 &&
            !["count", "sum", "uniq"].includes(metric.aggregation);
          values.push({
            ...common,
            value: empty ? null : finite(raw),
            ...(item.source.view.startsWith("scores-") &&
            metric.measure === "value" &&
            metric.aggregation === "avg" &&
            count !== null
              ? { evaluationCount: count }
              : {}),
          });
        }
      }
    }
  }
  const sourceOrder = new Map(
    plan.queries
      .flatMap((query) =>
        query.source.metrics.map((metric) => `${query.source.id}.${metric.id}`),
      )
      .map((id, index) => [id, index]),
  );
  const series = [...descriptions.values()]
    .sort((a, b) => {
      const order =
        (sourceOrder.get(a.id.split(":")[0]!) ?? 0) -
        (sourceOrder.get(b.id.split(":")[0]!) ?? 0);
      return order || (a.id < b.id ? -1 : Number(a.id > b.id));
    })
    .map((series, index) => ({
      ...series,
      color: seriesColor(index),
      fillColor: seriesFillColor(index),
    }));
  return {
    values,
    bucketTimes: [...bucketTimes].sort(),
    series,
    failures,
    pending,
    status: (() => {
      if (pending) return "loading" as const;
      if (failures.length > 0)
        return failures.length === plan.queries.length
          ? ("error" as const)
          : ("partial" as const);
      return "complete" as const;
    })(),
  };
}
