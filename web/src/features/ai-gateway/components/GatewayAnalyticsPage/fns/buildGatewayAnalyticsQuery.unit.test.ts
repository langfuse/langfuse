import { describe, expect, it } from "vitest";
import {
  AI_GATEWAY_MCP_SERVER_ID_METADATA_KEY,
  type FilterState,
} from "@langfuse/shared";
import {
  multiQueryConfigSaveSchema,
  singleChart,
} from "@langfuse/shared/dashboards";
import { query as querySchema, validateQuery } from "@langfuse/shared/query";

import {
  GATEWAY_ANALYTICS_WIDGETS,
  GATEWAY_UNPRICED_USAGE_QUERY,
} from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/constants/gatewayAnalyticsWidgets";
import { GATEWAY_MCP_ANALYTICS_WIDGETS } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/constants/gatewayMcpAnalyticsWidgets";
import { applyMultiQueryFormulas } from "@/src/features/dashboard-blocks/multi-query/multiQueryFormulas";
import {
  buildMultiQueryPlan,
  normalizeMultiQueryResults,
} from "@/src/features/dashboard-blocks/multi-query/multiQueryModel";
import { numberTileStatus } from "@/src/features/widgets/chart-library/prepareBigNumber";
import { buildGatewayAnalyticsQuery } from "./buildGatewayAnalyticsQuery";

const timeRange = {
  from: new Date("2026-01-01T00:00:00.000Z"),
  to: new Date("2026-01-31T00:00:00.000Z"),
};

const noFilters: FilterState = [];

const widget = (id: string) => {
  const found = GATEWAY_ANALYTICS_WIDGETS.find((w) => w.id === id);
  if (!found) throw new Error(`Unknown widget ${id}`);
  return found;
};

describe("buildGatewayAnalyticsQuery", () => {
  it.each(GATEWAY_ANALYTICS_WIDGETS.map((w) => [w.id, w] as const))(
    "builds a valid v2 query scoped to gateway traffic for %s",
    (_id, w) => {
      const query = buildGatewayAnalyticsQuery(w, timeRange, noFilters);

      expect(w.chartConfig.type).toBe(w.chartType);
      expect(querySchema.safeParse(query).success).toBe(true);
      expect(validateQuery(query, "v2")).toEqual({ valid: true });
      expect(query.filters[0]).toEqual({
        column: "aiGatewayKeyId",
        operator: "is not null",
        value: "",
        type: "null",
      });
    },
  );

  it("counts only unpriced gateway observations by model within the selected scope", () => {
    const keyFilter: FilterState[number] = {
      column: "aiGatewayKeyId",
      operator: "any of",
      value: ["key-1"],
      type: "stringOptions",
    };
    const query = buildGatewayAnalyticsQuery(
      GATEWAY_UNPRICED_USAGE_QUERY,
      timeRange,
      [keyFilter],
    );

    expect(validateQuery(query, "v2")).toEqual({ valid: true });
    expect(query.filters).toEqual([
      {
        column: "aiGatewayKeyId",
        operator: "is not null",
        value: "",
        type: "null",
      },
      {
        column: "hasUnpricedUsage",
        operator: "=",
        value: true,
        type: "boolean",
      },
      keyFilter,
    ]);
    expect(query.fromTimestamp).toBe(timeRange.from.toISOString());
    expect(query.toTimestamp).toBe(timeRange.to.toISOString());
    expect(query.dimensions).toEqual([{ field: "providedModelName" }]);
    expect(query.metrics).toEqual([
      { measure: "count", aggregation: "count" },
      { measure: "totalTokens", aggregation: "sum" },
    ]);
  });

  it("ranks breakdowns by their first metric and caps the rows", () => {
    const query = buildGatewayAnalyticsQuery(
      widget("cost-by-api-key"),
      timeRange,
      noFilters,
    );

    expect(query.dimensions).toEqual([{ field: "aiGatewayKeyId" }]);
    expect(query.orderBy).toEqual([
      { field: "sum_totalCost", direction: "desc" },
    ]);
    expect(query.chartConfig?.row_limit).toBe(20);
    expect(query.timeDimension).toBeNull();
  });

  it("buckets time series automatically without ordering", () => {
    const query = buildGatewayAnalyticsQuery(
      widget("cost-over-time"),
      timeRange,
      noFilters,
    );

    expect(query.timeDimension).toEqual({ granularity: "auto" });
    expect(query.orderBy).toBeNull();
  });

  it("appends the header filters as valid v2 filters", () => {
    const filters: FilterState = [
      {
        column: "aiGatewayKeyOwnerUserId",
        operator: "any of",
        value: ["user-a", "user-b"],
        type: "stringOptions",
      },
      {
        column: "aiGatewayKeyId",
        operator: "any of",
        value: ["key-1"],
        type: "stringOptions",
      },
    ];
    const query = buildGatewayAnalyticsQuery(
      widget("cost-by-user"),
      timeRange,
      filters,
    );

    expect(validateQuery(query, "v2")).toEqual({ valid: true });
    expect(query.filters).toEqual(expect.arrayContaining(filters));
  });
});

describe("GATEWAY_MCP_ANALYTICS_WIDGETS", () => {
  const headerFilters: FilterState = [
    {
      column: "aiGatewayGroupId",
      operator: "any of",
      value: ["group-1"],
      type: "arrayOptions",
    },
    {
      column: "aiGatewayKeyOwnerUserId",
      operator: "any of",
      value: ["user-1"],
      type: "stringOptions",
    },
    {
      column: "aiGatewayKeyId",
      operator: "any of",
      value: ["key-1"],
      type: "stringOptions",
    },
  ];

  it.each(GATEWAY_MCP_ANALYTICS_WIDGETS.map((w) => [w.id, w] as const))(
    "plans valid v2 MCP queries with header filters for %s",
    (_id, mcpWidget) => {
      expect(
        multiQueryConfigSaveSchema.safeParse(mcpWidget.config).success,
      ).toBe(true);
      const plan = buildMultiQueryPlan(singleChart(mcpWidget.config), {
        dateRange: timeRange,
        filterState: headerFilters,
        readPath: "v4",
      });
      expect(plan.warnings).toEqual([]);
      for (const item of plan.queries) {
        expect(item.version).toBe("v2");
        expect(validateQuery(item.query, "v2")).toEqual({ valid: true });
        expect(item.query.filters).toEqual(
          expect.arrayContaining([
            {
              column: "metadata",
              type: "stringObject",
              key: AI_GATEWAY_MCP_SERVER_ID_METADATA_KEY,
              operator: "is set",
              value: "",
            },
            ...headerFilters,
          ]),
        );
      }
    },
  );

  it("computes MCP error rate percentage and threshold statuses", () => {
    const errorRateWidget = GATEWAY_MCP_ANALYTICS_WIDGETS.find(
      (candidate) => candidate.id === "mcp-error-rate",
    )!;
    const tab = singleChart(errorRateWidget.config);
    const plan = buildMultiQueryPlan(tab, {
      dateRange: timeRange,
      filterState: noFilters,
      readPath: "v4",
    });

    const evaluate = (errors: number, total: number) => {
      const normalized = normalizeMultiQueryResults(plan, [
        {
          data: [{ count_count: errors }],
          isPending: false,
          isError: false,
          error: null,
        },
        {
          data: [{ count_count: total }],
          isPending: false,
          isError: false,
          error: null,
        },
      ]);
      const result = applyMultiQueryFormulas(tab, normalized, "v4");
      const value = result.values[0]?.value ?? null;
      return {
        value,
        status:
          value === null
            ? null
            : numberTileStatus(
                value,
                errorRateWidget.config.display.thresholds,
              ),
      };
    };

    expect(evaluate(0, 100)).toEqual({
      value: 0,
      status: { color: "green", label: "Healthy" },
    });
    expect(evaluate(2, 100)).toEqual({
      value: 2,
      status: { color: "amber", label: "Warning" },
    });
    expect(evaluate(5, 100)).toEqual({
      value: 5,
      status: { color: "red", label: "Critical" },
    });
    expect(evaluate(0, 0)).toEqual({ value: null, status: null });
  });
});
