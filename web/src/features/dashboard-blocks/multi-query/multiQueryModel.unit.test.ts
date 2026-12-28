import { describe, expect, it } from "vitest";
import { MAX_PIVOT_TABLE_DIMENSIONS } from "@/src/features/widgets/utils/pivot-table-utils";
import {
  curatedDashboardWidgets,
  multiQueryConfigSaveSchema,
  multiQueryTabSchema,
  multiQueryTabSaveSchema,
  type MultiQueryTab,
} from "@langfuse/shared/dashboards";
import {
  applyMultiQueryFormulas,
  multiQueryTabUnits,
} from "./multiQueryFormulas";
import { multiQueryFormatter } from "./multiQueryPresentation";
import { toFullMetricString } from "@/src/features/widgets/chart-library/utils";
import {
  formatMultiQueryFormula,
  parseMultiQueryFormulaInput,
} from "./formulaOperands";
import {
  buildMultiQueryPlan,
  multiQueryLoadingProgress,
  normalizeMultiQueryResults,
} from "./multiQueryModel";
import { previewPresetFor } from "./timeBuckets";
import { toAbsoluteTimeRange } from "@/src/utils/date-range-utils";

const config: MultiQueryTab = {
  id: "main",
  label: "Metadata populations",
  display: { chartType: "VERTICAL_BAR" },
  queries: ["abc", "bbc"].map((key, index) => ({
    id: index ? "b" : "a",
    label: `Has ${key}`,
    view: "observations",
    metrics: [{ id: "count", measure: "count", aggregation: "count" }],
    dimensions: [],
    filters: [
      {
        type: "stringObject",
        column: "metadata",
        key,
        operator: "is set",
        value: "",
      },
    ],
  })),
};
const context = {
  dateRange: {
    from: new Date("2026-11-01T00:00:00Z"),
    to: new Date("2026-11-02T00:00:00Z"),
  },
  filterState: [],
  readPath: "v4" as const,
};

describe("multi-query ordinary query composition", () => {
  it.each(["v3", "v4"] as const)(
    "builds the published Home category charts on the %s read path",
    (readPath) => {
      for (const [key, queryName] of [
        ["cost-types", "observations-cost-by-type-timeseries"],
        ["token-types", "observations-usage-by-type-timeseries"],
      ]) {
        const definition = curatedDashboardWidgets.find(
          ({ id }) => id === `langfuse-chart-home-${readPath}-${key}`,
        )!.definition;
        if (definition.kind !== "multiQuery")
          throw new Error("Expected a single-chart Home widget");
        const tab = {
          ...definition.config,
          id: "main",
          label: definition.config.title,
        };
        const plan = buildMultiQueryPlan(tab, { ...context, readPath });
        expect(plan.queries).toHaveLength(1);
        expect(plan.queries[0]!.homeCategory?.queryName).toBe(
          readPath === "v3" ? queryName : undefined,
        );
        expect(plan.queries[0]!.query.timeDimension?.granularity).toBe(
          readPath === "v3" ? "auto" : "hour",
        );
        const weekly = buildMultiQueryPlan(
          { ...tab, display: { ...tab.display, timeBuckets: "week" } },
          { ...context, readPath },
        );
        expect(weekly.queries[0]!.query.timeDimension?.granularity).toBe(
          readPath === "v3" ? "auto" : "week",
        );
      }
    },
  );
  it("keeps a fixed bucket size across ranges, coarsening only past the bucket limit", () => {
    const granularity = (
      timeBuckets: MultiQueryTab["display"]["timeBuckets"],
      days: number,
    ) => {
      const to = new Date("2026-11-01T00:00:00Z");
      const plan = buildMultiQueryPlan(
        { ...config, display: { chartType: "LINE_TIME_SERIES", timeBuckets } },
        {
          ...context,
          dateRange: { from: new Date(to.getTime() - days * 86_400_000), to },
        },
      );
      return {
        granularity: plan.queries[0]!.query.timeDimension?.granularity,
        coarsened: plan.coarsenedTimeBuckets,
      };
    };
    expect(granularity(undefined, 7)).toEqual({ granularity: "auto" });
    expect(granularity("week", 7)).toEqual({ granularity: "week" });
    expect(granularity("week", 90)).toEqual({ granularity: "week" });
    expect(granularity("hour", 14)).toEqual({ granularity: "hour" });
    expect(granularity("day", 365)).toEqual({ granularity: "day" });
    expect(granularity("hour", 365)).toEqual({
      granularity: "day",
      coarsened: { requested: "hour", applied: "day" },
    });
    expect(granularity("day", 730)).toEqual({
      granularity: "week",
      coarsened: { requested: "day", applied: "week" },
    });
  });
  it("previews each interval over a preset that shows it, within the plan's history", () => {
    const line = "LINE_TIME_SERIES" as const;
    const open = () => false;
    for (const timeBuckets of ["hour", "day", "week", "month"] as const) {
      const preset = previewPresetFor({ chartType: line, timeBuckets }, open);
      const plan = buildMultiQueryPlan(
        { ...config, display: { chartType: line, timeBuckets } },
        { ...context, dateRange: toAbsoluteTimeRange({ range: preset })! },
      );
      expect(plan.coarsenedTimeBuckets).toBeUndefined();
    }
    const locksLongRanges = (preset: string) => preset !== "last30Days";
    expect(
      previewPresetFor(
        { chartType: line, timeBuckets: "month" },
        locksLongRanges,
      ),
    ).toBe("last30Days");
    // A saved interval outlives a change to a chart type that doesn't use it.
    expect(
      previewPresetFor({ chartType: "NUMBER", timeBuckets: "hour" }, open),
    ).toBe("last30Days");
  });
  it("keeps source queries running while a formula is incomplete, but rejects invalid queries and saves", () => {
    const draft: MultiQueryTab = {
      ...config,
      formulas: [
        { id: "f", label: "", expression: "a.count +", format: "number" },
      ],
    };
    expect(buildMultiQueryPlan(draft, context)).toEqual(
      buildMultiQueryPlan(config, context),
    );
    expect(multiQueryTabSaveSchema.safeParse(draft).success).toBe(false);
    const invalid = structuredClone(draft);
    invalid.queries[0]!.metrics[0]!.measure = "missingMeasure";
    expect(() => buildMultiQueryPlan(invalid, context)).toThrow(
      /Unknown measure/,
    );
  });
  it("rejects a pivot table with more breakdown fields than it can draw", () => {
    for (const readPath of ["v3", "v4"] as const) {
      const widget = curatedDashboardWidgets.find(
        ({ id }) => id === `langfuse-chart-home-${readPath}-score-counts`,
      );
      if (widget?.definition.kind !== "multiQuery")
        throw new Error("Expected the Home score counts chart");
      expect(
        widget.definition.config.queries[0]?.dimensions.length,
      ).toBeLessThanOrEqual(MAX_PIVOT_TABLE_DIMENSIONS);
      expect(
        multiQueryConfigSaveSchema.safeParse(widget.definition.config).success,
      ).toBe(true);
    }

    const pivot = structuredClone(config);
    pivot.display.chartType = "PIVOT_TABLE";
    pivot.queries = [pivot.queries[0]!];
    pivot.queries[0]!.dimensions = [
      { field: "name" },
      { field: "type" },
      { field: "providedModelName" },
    ];
    const saved = {
      title: pivot.label,
      description: "",
      queries: pivot.queries,
      display: pivot.display,
    };
    const rejected = multiQueryConfigSaveSchema.safeParse(saved);
    expect(rejected.success).toBe(false);
    if (!rejected.success) {
      expect(rejected.error.issues.map((issue) => issue.message)).toContain(
        `A pivot table supports at most ${MAX_PIVOT_TABLE_DIMENSIONS} dimensions.`,
      );
    }
    expect(multiQueryTabSaveSchema.safeParse(pivot).success).toBe(true);

    const series = structuredClone(saved);
    series.display.chartType = "LINE_TIME_SERIES";
    expect(multiQueryConfigSaveSchema.safeParse(series).success).toBe(true);
  });
  it("preserves a classic pivot table's saved dimension sort", () => {
    const pivot = structuredClone(config);
    pivot.display = {
      chartType: "PIVOT_TABLE",
      defaultSort: { column: "name", order: "ASC" },
    };
    pivot.queries[0]!.dimensions = [{ field: "name" }];
    const plan = buildMultiQueryPlan(pivot, context);
    expect(plan.queries[0]!.query.orderBy).toEqual([
      { field: "name", direction: "asc" },
    ]);
  });
  it("runs saved Home map categories against their original data on the legacy read path", () => {
    const categories = structuredClone(config);
    categories.display.chartType = "LINE_TIME_SERIES";
    categories.queries = [
      {
        id: "usage",
        label: "Usage by type",
        view: "observations",
        dimensions: [{ field: "usageType" }],
        metrics: [{ id: "tokens", measure: "usageByType", aggregation: "sum" }],
        filters: [
          {
            column: "providedModelName",
            type: "stringOptions",
            operator: "any of",
            value: ["Model A"],
          },
        ],
      },
    ];
    const [legacy] = buildMultiQueryPlan(categories, {
      ...context,
      readPath: "v3",
    }).queries;
    expect(legacy?.homeCategory?.queryName).toBe(
      "observations-usage-by-type-timeseries",
    );
    expect(legacy?.homeCategory?.filters).toContainEqual({
      column: "model",
      type: "stringOptions",
      operator: "any of",
      value: ["Model A"],
    });
    const result = normalizeMultiQueryResults(
      { queries: [legacy!], warnings: [] },
      [
        {
          data: [
            {
              usageType: "input",
              time_dimension: "2026-11-01T00:00:00Z",
              sum_usageByType: 12,
            },
            {
              usageType: null,
              time_dimension: "2026-11-02T00:00:00Z",
              sum_usageByType: 0,
            },
          ],
          isPending: false,
          isError: false,
          error: null,
        },
      ],
    );
    expect(result.series[0]).toMatchObject({ label: "input", unit: "tokens" });
    expect(result.series).toHaveLength(1);
    expect(result.bucketTimes).toHaveLength(2);
    expect(
      buildMultiQueryPlan(categories, context).queries[0]?.homeCategory,
    ).toBeUndefined();
    categories.queries[0]!.dimensions.push({ field: "name" });
    expect(() =>
      buildMultiQueryPlan(categories, { ...context, readPath: "v3" }),
    ).toThrow(/category/i);
  });
  it("aligns hidden formula operands by bucket and breakdown, retaining null for missing or zero denominators", () => {
    const base = config;
    const tab = {
      ...base!,
      queries: base!.queries.map((q) => ({
        ...q,
        hidden: true,
        dimensions: [{ field: "name" }],
      })),
      formulas: [
        {
          id: "rate",
          label: "Error rate",
          expression: "a.count / b.count",
          format: "percent" as const,
        },
      ],
    };
    const plan = buildMultiQueryPlan(
      {
        ...config,
        display: { chartType: "LINE_TIME_SERIES" },
        queries: tab.queries,
      },
      context,
    );
    const result = normalizeMultiQueryResults(plan, [
      {
        data: [
          { name: "a", time_dimension: "day1", count_count: 2 },
          { name: "b", time_dimension: "day1", count_count: 7 },
          { name: "a", time_dimension: "day2", count_count: 2 },
        ],
        isPending: false,
        isError: false,
        error: null,
      },
      {
        data: [
          { name: "b", time_dimension: "day1", count_count: 0 },
          { name: "a", time_dimension: "day1", count_count: 8 },
        ],
        isPending: false,
        isError: false,
        error: null,
      },
    ]);
    const computed = applyMultiQueryFormulas(tab, result);
    expect(
      computed.values.map((v) => [v.time, v.dimensions.name, v.value, v.unit]),
    ).toEqual([
      ["day1", "a", 25, "percent"],
      ["day1", "b", null, "percent"],
      ["day2", "a", null, "percent"],
    ]);
    expect(computed.series.map((s) => s.label)).toEqual(["a", "b"]);
    const visibleQueryPending = applyMultiQueryFormulas(
      {
        ...tab,
        queries: [
          ...tab.queries,
          { ...tab.queries[0]!, id: "c", hidden: false },
        ],
      },
      result,
    );
    expect(visibleQueryPending.series.map((s) => s.label)).toEqual([
      "Error rate · a",
      "Error rate · b",
    ]);
    const emptyDenominator = applyMultiQueryFormulas(
      {
        ...tab,
        formulas: tab.formulas.map((f) => ({ ...f, format: "number" })),
      },
      { ...result, values: result.values.filter((row) => row.queryId === "a") },
    );
    expect(emptyDenominator.values.map((row) => [row.value, row.unit])).toEqual(
      [
        [null, undefined],
        [null, undefined],
        [null, undefined],
      ],
    );
  });

  it("preserves cost and duration formatting when dividing by a count", () => {
    for (const [measure, total, expectedUnit, expectedDisplay] of [
      ["totalCost", 7, "USD/integer", "$3.50"],
      ["latency", 4_000, "milliseconds/integer", "2s"],
    ] as const) {
      const tab: MultiQueryTab = {
        ...config,
        display: { chartType: "NUMBER" },
        queries: [
          {
            ...config.queries[0]!,
            id: "total",
            hidden: true,
            filters: [],
            metrics: [{ id: "value", measure, aggregation: "sum" }],
          },
          {
            ...config.queries[1]!,
            id: "count",
            hidden: true,
            filters: [],
          },
        ],
        formulas: [
          {
            id: "average",
            label: "Average",
            expression: "total.value / count.count",
            format: "number",
          },
        ],
      };
      expect(multiQueryTabSaveSchema.safeParse(tab).success).toBe(true);
      const plan = buildMultiQueryPlan(tab, context);
      const raw = normalizeMultiQueryResults(
        plan,
        [{ [`sum_${measure}`]: total }, { count_count: 2 }].map((row) => ({
          data: [row],
          isPending: false,
          isError: false,
          error: null,
        })),
      );
      const result = applyMultiQueryFormulas(tab, raw, context.readPath);
      expect(result.failures).toEqual([]);
      expect(result.values).toHaveLength(1);
      const row = result.values[0]!;
      expect(row).toMatchObject({ value: total / 2, unit: expectedUnit });
      expect(multiQueryTabUnits(tab, context.readPath).get("average")).toEqual([
        expectedUnit,
      ]);
      expect(
        toFullMetricString(
          multiQueryFormatter(row.unit, true)(row.value!, { style: "full" }),
        ),
      ).toBe(expectedDisplay);
    }
  });

  it("labels unnamed formulas with letter expressions while preserving saved custom names", () => {
    const tab = structuredClone(config);
    const result = normalizeMultiQueryResults(
      buildMultiQueryPlan(config, context),
      config.queries.map(() => ({
        data: [{ count_count: 3 }],
        isPending: false,
        isError: false,
        error: null,
      })),
    );
    for (const [label, expression, expected] of [
      ["", "a.count / b.count", "A / B"],
      ["", "(a.count + b.count) / 2", "(A + B) / 2"],
      ["Average", "(a.count + b.count) / 2", "Average"],
    ] as const) {
      const saved = multiQueryTabSchema.parse({
        ...tab,
        formulas: [{ id: "f", label, expression, format: "number" }],
      });
      const chart = applyMultiQueryFormulas(saved, result);
      expect(chart.series.find((s) => s.id === "formula:f")?.label).toBe(
        expected,
      );
      expect(chart.values.find((v) => v.queryId === "f")).toMatchObject({
        queryLabel: expected,
        metricLabel: expected,
      });
    }
  });

  it("round-trips stable metric references when series names are duplicated or renamed", () => {
    const tab = structuredClone(config);
    const source = tab.queries[0]!;
    tab.queries = [
      { ...source, id: "a", label: "Count" },
      { ...source, id: "b", label: "Count" },
      { ...source, id: "c", label: "Count [A]" },
    ];
    const stored = "a.count + b.count / c.count";
    const named = "A + B / C";
    expect(formatMultiQueryFormula(tab, stored)).toBe(named);
    expect(parseMultiQueryFormulaInput(tab, named)).toBe(stored);
    tab.queries[0]!.label = "Renamed";
    expect(formatMultiQueryFormula(tab, stored)).toBe(named);
    expect(parseMultiQueryFormulaInput(tab, named)).toBe(stored);
  });

  it("builds separate presence queries with production environment override and canonical query versions", () => {
    const local = {
      ...config,
      queries: config.queries.map((query, index) =>
        index
          ? query
          : {
              ...query,
              filters: [
                ...query.filters,
                {
                  type: "stringOptions" as const,
                  column: "environment",
                  operator: "any of" as const,
                  value: ["staging"],
                },
              ],
            },
      ),
    };
    const plan = buildMultiQueryPlan(local, {
      ...context,
      filterState: [
        {
          type: "stringOptions",
          column: "environment",
          operator: "any of",
          value: ["production"],
        },
      ],
    });
    expect(plan.queries).toHaveLength(2);
    expect(plan.queries[0]!.query.filters).toContainEqual(
      config.queries[0]!.filters[0],
    );
    expect(
      plan.queries.map(
        (item) =>
          item.query.filters.find((filter) => filter.column === "environment")
            ?.value,
      ),
    ).toEqual([["staging"], ["production"]]);
    expect(plan.queries.every((item) => item.version === "v2")).toBe(true);
    expect(plan.warnings).toHaveLength(1);
    const presentationOnly = structuredClone(local);
    presentationOnly.label = "Different title";
    presentationOnly.queries[0]!.label = "Different name";
    expect(
      buildMultiQueryPlan(presentationOnly, context).queries.map(
        (item) => item.query,
      ),
    ).toEqual(
      buildMultiQueryPlan(local, context).queries.map((item) => item.query),
    );
  });

  it("distinguishes an actual zero score mean from an empty bucket and preserves completed series on partial failure", () => {
    const score: MultiQueryTab = {
      ...config,
      display: { chartType: "LINE_TIME_SERIES" },
      queries: [
        {
          id: "score",
          label: "Quality",
          view: "scores-numeric",
          metrics: [{ id: "mean", measure: "value", aggregation: "avg" }],
          dimensions: [],
          filters: [],
        },
        config.queries[0]!,
      ],
    };
    const plan = buildMultiQueryPlan(score, context);
    expect(plan.queries[0]!.query.metrics).toContainEqual({
      measure: "count",
      aggregation: "count",
    });
    const prepared = normalizeMultiQueryResults(plan, [
      {
        data: [
          {
            time_dimension: "2026-11-01T00:00:00Z",
            avg_value: 0,
            count_count: 1,
          },
          {
            time_dimension: "2026-11-01T01:00:00Z",
            avg_value: 0,
            count_count: 0,
          },
        ],
        isPending: false,
        isError: false,
        error: null,
      },
      {
        data: undefined,
        isPending: false,
        isError: true,
        error: "Query failed",
      },
    ]);
    expect(
      prepared.values.map((row) => [row.value, row.evaluationCount]),
    ).toEqual([
      [0, 1],
      [null, 0],
    ]);
    expect(prepared.status).toBe("partial");
    expect(prepared.failures).toEqual([
      { id: "a", label: "Has abc", message: "Query failed" },
    ]);
    const reversed = normalizeMultiQueryResults(plan, [
      {
        data: [...plan.queries[0]!.source.metrics].flatMap(() => [
          {
            time_dimension: "2026-11-01T01:00:00Z",
            avg_value: 0,
            count_count: 0,
          },
          {
            time_dimension: "2026-11-01T00:00:00Z",
            avg_value: 0,
            count_count: 1,
          },
        ]),
        isPending: false,
        isError: false,
        error: null,
      },
      { data: [], isPending: false, isError: false, error: null },
    ]);
    expect(reversed.series.map((series) => [series.id, series.color])).toEqual(
      prepared.series.map((series) => [series.id, series.color]),
    );
  });
});

it("keeps an oversized result inside the chart's error state", () => {
  const plan = buildMultiQueryPlan(config, context);
  const result = normalizeMultiQueryResults(plan, [
    {
      data: Array.from({ length: 100_001 }, () => ({ count_count: 1 })),
      isPending: false,
      isError: false,
      error: null,
    },
  ]);
  expect(result.status).toBe("error");
  expect(result.values).toHaveLength(0);
  expect(result.failures[0]?.message).toContain("time range");
});

it("preserves successful grouped bucket markers without inventing series for empty or failed queries", () => {
  const grouped: MultiQueryTab = {
    ...config,
    display: { chartType: "LINE_TIME_SERIES" },
    queries: config.queries.map((source) => ({
      ...source,
      metrics: [
        { id: "cost", measure: "totalCost", aggregation: "sum" },
        { id: "traces", measure: "traceId", aggregation: "uniq" },
      ],
      dimensions: [{ field: "providedModelName" }],
    })),
  };
  const plan = buildMultiQueryPlan(grouped, context);
  expect(
    plan.queries.every((source) =>
      source.query.metrics.some(
        (metric) =>
          metric.measure === "count" && metric.aggregation === "count",
      ),
    ),
  ).toBe(true);
  const result = normalizeMultiQueryResults(plan, [
    {
      data: [
        {
          time_dimension: "2026-11-01T00:00:00Z",
          providedModelName: "one",
          sum_totalCost: 2,
          uniq_traceId: 1,
          count_count: 1,
        },
        {
          time_dimension: "2026-11-02T00:00:00Z",
          providedModelName: null,
          sum_totalCost: 0,
          uniq_traceId: 0,
          count_count: 0,
        },
        {
          time_dimension: "2026-11-03T00:00:00Z",
          providedModelName: null,
          sum_totalCost: 0,
          uniq_traceId: 0,
          count_count: 1,
        },
      ],
      isPending: false,
      isError: false,
      error: null,
    },
    { data: undefined, isPending: false, isError: true, error: "Query failed" },
  ]);
  expect(result.bucketTimes).toEqual([
    "2026-11-01T00:00:00Z",
    "2026-11-02T00:00:00Z",
    "2026-11-03T00:00:00Z",
  ]);
  expect(result.series).toHaveLength(4);
  expect(result.values.map((row) => row.value)).toEqual([2, 1, 0, 0]);
  expect(
    result.values.every((row) => row.time !== "2026-11-02T00:00:00Z"),
  ).toBe(true);
  expect(result.status).toBe("partial");
});

it("shows ClickHouse progress while a streaming multi-query chart is loading", () => {
  const plan = buildMultiQueryPlan(
    { ...config, queries: [config.queries[0]!] },
    context,
  );
  const pending = {
    data: undefined,
    isPending: true,
    isError: false,
    error: null,
  };
  const progress = {
    read_rows: 40,
    total_rows_to_read: 100,
    elapsed_ns: 1,
    read_bytes: 8,
    percent: 0.4,
  };

  expect(
    multiQueryLoadingProgress(plan, [
      { ...pending, usesBackendProgress: true, progress },
    ]),
  ).toEqual({
    type: "determinate",
    fraction: 0.4,
    read_rows: 40,
    total_rows_to_read: 100,
  });
  expect(
    multiQueryLoadingProgress(plan, [
      { ...pending, usesBackendProgress: true, progress: null },
    ]),
  ).toEqual({ type: "indeterminate" });
  expect(multiQueryLoadingProgress(plan, [pending])).toEqual({
    type: "spinner",
  });

  const both = buildMultiQueryPlan(config, context);
  expect(
    multiQueryLoadingProgress(both, [
      { ...pending, usesBackendProgress: true, progress },
      {
        ...pending,
        usesBackendProgress: true,
        progress: { ...progress, read_rows: 10, percent: 0.1 },
      },
    ]),
  ).toEqual({
    type: "determinate",
    fraction: 0.25,
    read_rows: 50,
    total_rows_to_read: 200,
  });
  expect(
    multiQueryLoadingProgress(both, [
      { ...pending, usesBackendProgress: true, progress },
      { ...pending, usesBackendProgress: true, progress: null },
    ]),
  ).toEqual({ type: "indeterminate" });
  expect(
    multiQueryLoadingProgress(plan, [
      {
        ...pending,
        usesBackendProgress: true,
        progress: { ...progress, total_rows_to_read: 200, percent: 0.5 },
      },
    ]),
  ).toEqual({
    type: "determinate",
    fraction: 0.5,
    read_rows: 40,
    total_rows_to_read: 200,
  });
  expect(
    multiQueryLoadingProgress(both, [
      {
        data: [],
        isPending: false,
        isError: false,
        error: null,
        usesBackendProgress: true,
        progress: {
          ...progress,
          read_rows: 100,
          total_rows_to_read: 100,
          percent: 1,
        },
      },
      {
        ...pending,
        usesBackendProgress: true,
        progress: { ...progress, read_rows: 10, percent: 0.2 },
      },
    ]),
  ).toEqual({
    type: "determinate",
    fraction: 0.6,
    read_rows: 110,
    total_rows_to_read: 200,
  });
  expect(
    multiQueryLoadingProgress(plan, [
      {
        data: [],
        isPending: false,
        isError: false,
        error: null,
        usesBackendProgress: true,
        progress,
      },
    ]),
  ).toEqual({ type: "spinner" });
  const failed = {
    data: undefined,
    isPending: false,
    isError: true,
    error: "stream failed",
    usesBackendProgress: true,
  };
  expect(
    multiQueryLoadingProgress(both, [
      { ...failed, progress: null },
      { ...pending, usesBackendProgress: true, progress },
    ]),
  ).toEqual({
    type: "determinate",
    fraction: 0.2,
    read_rows: 40,
    total_rows_to_read: 100,
  });
  expect(
    multiQueryLoadingProgress(both, [
      {
        ...failed,
        progress: { ...progress, read_rows: 30, percent: 0.3 },
      },
      {
        ...pending,
        usesBackendProgress: true,
        progress: { ...progress, read_rows: 10, percent: 0.2 },
      },
    ]),
  ).toEqual({
    type: "determinate",
    fraction: 0.25,
    read_rows: 40,
    total_rows_to_read: 200,
  });
});
