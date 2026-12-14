import { isoDateTime, InvalidRequestError } from "@langfuse/shared";
import { executeQuery } from "@langfuse/shared/query/server";
import {
  dimension,
  metric,
  validateQuery,
  viewDeclarations,
  viewsV2,
} from "@langfuse/shared/query";
import {
  MetricsQueryObjectV2,
  publicGranularities,
} from "@/src/features/public-api/types/metrics";
import { defineTool } from "../../../core/define-tool";
import { McpAdvancedFilterBaseSchema } from "../../../core/filter-schema";
import { runMcpTool } from "../../../core/run-mcp-tool";
import { MCP_CLICKHOUSE_SETTINGS } from "../../../core/clickhouse-settings";
import { clampToDataAccessDays } from "@/src/features/entitlements/server/hasEntitlementLimit";
import { z } from "zod";

const DEFAULT_ROW_LIMIT = 100;

const normalizeMetricFilters = (
  input: z.infer<typeof MetricsQueryObjectV2>,
): z.infer<typeof MetricsQueryObjectV2> => {
  const tagsDimension = viewDeclarations.v2[input.view].dimensions.tags;
  const tagsAreArray =
    tagsDimension?.type === "string[]" || tagsDimension?.type === "arrayString";

  if (!tagsAreArray) {
    return input;
  }

  return {
    ...input,
    filters: input.filters.map((filter) => {
      if (filter.column !== "tags") {
        return filter;
      }

      if (filter.type === "string" && filter.operator === "=") {
        return {
          type: "arrayOptions",
          column: filter.column,
          operator: "any of",
          value: [filter.value],
        };
      }

      if (filter.type === "stringOptions") {
        return {
          ...filter,
          type: "arrayOptions",
        };
      }

      return filter;
    }),
  };
};

const normalizeMetricOrderByFields = (
  input: z.infer<typeof MetricsQueryObjectV2>,
) => {
  if (!input.orderBy) {
    return input;
  }

  const metricAliases = input.metrics.map(
    (metric) => `${metric.aggregation}_${metric.measure}`,
  );
  const reversedMetricAliases = new Map(
    input.metrics.map((metric) => [
      `${metric.measure}_${metric.aggregation}`,
      `${metric.aggregation}_${metric.measure}`,
    ]),
  );
  const allowedOrderByFields = new Set([
    ...input.dimensions.map((dimension) => dimension.field),
    ...metricAliases,
    ...(input.timeDimension ? ["time_dimension"] : []),
  ]);

  return {
    ...input,
    orderBy: input.orderBy.map((orderBy) => {
      const isDimensionField = input.dimensions.some(
        (dimension) => dimension.field === orderBy.field,
      );
      const matchingMetrics = isDimensionField
        ? []
        : input.metrics.filter((metric) => metric.measure === orderBy.field);
      const normalizedField = (() => {
        if (isDimensionField) {
          return orderBy.field;
        }
        if (matchingMetrics.length === 1) {
          return `${matchingMetrics[0].aggregation}_${matchingMetrics[0].measure}`;
        }
        return reversedMetricAliases.get(orderBy.field) ?? orderBy.field;
      })();

      if (!allowedOrderByFields.has(normalizedField)) {
        throw new InvalidRequestError(
          `Invalid orderBy field: ${orderBy.field}. Use returned metric aliases like 'sum_totalCost' or fields returned by getMetricsSchema.`,
        );
      }

      return {
        ...orderBy,
        field: normalizedField,
      };
    }),
  };
};

const MetricsQueryObjectV2BaseSchema = z.object({
  view: viewsV2.describe(
    "Data to aggregate: observations (usage, cost, latency, errors, distinct traces, users and sessions), scores-numeric, scores-categorical, scores-boolean, or billable-units. One view per call.",
  ),
  dimensions: z
    .array(dimension)
    .optional()
    .default([])
    .describe(
      'Fields to group by, for example [{"field":"providedModelName"}]. Omit for a single total. Use dimension names from getMetricsSchema for the chosen view; its high-cardinality dimensions (such as ids) carry extra constraints listed there.',
    ),
  metrics: z
    .array(metric)
    .describe(
      'Numbers to compute, each a measure with an aggregation, for example [{"measure":"totalCost","aggregation":"sum"}] or [{"measure":"latency","aggregation":"p95"}]. getMetricsSchema lists the measures of each view and their valid aggregations. Each result column is named <aggregation>_<measure>, such as sum_totalCost.',
    ),
  filters: z
    .array(McpAdvancedFilterBaseSchema)
    .optional()
    .default([])
    .describe(
      'Conditions that rows must meet before aggregation, combined with AND. Each item needs column, operator, value and type, for example {"column":"level","operator":"=","value":"ERROR","type":"string"}. Take the column, its filterType (pass it as type) and its operators from filterableColumns in getMetricsSchema. Metadata filters also need key. Do not repeat the time range here; use fromTimestamp and toTimestamp.',
    ),
  timeDimension: z
    .object({
      granularity: publicGranularities.describe(
        "Bucket size. auto picks one from the length of the time range.",
      ),
    })
    .optional()
    .describe(
      "Set to get one row per time bucket (a time series), returned in the time_dimension column. Omit for totals over the whole time range.",
    ),
  fromTimestamp: isoDateTime({ offset: true }).describe(
    "Required start of the analytics time range, as an ISO 8601 timestamp with timezone (Z or an explicit offset). Must be before toTimestamp.",
  ),
  toTimestamp: isoDateTime({ offset: true }).describe(
    "Required end of the analytics time range, as an ISO 8601 timestamp with timezone. Must be after fromTimestamp. timeDimension.granularity controls aggregation buckets; it does not replace these explicit time bounds.",
  ),
  orderBy: z
    .array(
      z.object({
        field: z
          .string()
          .describe(
            "A dimension in this query, a metric column named <aggregation>_<measure> (such as sum_totalCost), or time_dimension.",
          ),
        direction: z.enum(["asc", "desc"]),
      }),
    )
    .optional()
    .describe(
      'Sort order of the result rows, for example [{"field":"sum_totalCost","direction":"desc"}] to get the most expensive groups first.',
    ),
  config: z
    .object({
      bins: z
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        .describe("Number of buckets for the histogram aggregation (1-100)."),
      row_limit: z
        .number()
        .int()
        .positive()
        .lte(1000)
        .optional()
        .describe(
          `Maximum number of result rows (1-1000, default: ${DEFAULT_ROW_LIMIT}). Rows beyond the limit are dropped without a cursor, so combine it with orderBy to keep the rows that matter.`,
        ),
    })
    .optional()
    .describe("Optional result settings."),
});

export const [queryMetricsTool, handleQueryMetrics] = defineTool({
  name: "queryMetrics",
  action: "metrics:read",
  description: [
    "Answer analytics questions about the current Langfuse project, such as usage over time, model costs, latency, errors, scores, or grouped breakdowns by environment, trace, observation, model, user, session, or score name.",
    "Use this instead of paging through listObservations or listScores whenever the answer is a number or a table of numbers: counts, sums, averages, percentiles and distinct counts are computed on the server in one call.",
    "Call getMetricsSchema first: only the views, measures, dimensions and filter columns it lists can be queried. There is no full-text search over input or output and no per-trace view; count distinct traces with the traceId measure of the observations view and the uniq aggregation.",
    `Returns at most ${DEFAULT_ROW_LIMIT} rows by default (config.row_limit up to 1000) and is not paginated.`,
    "To see the individual records behind a number, follow up with listObservations or listScores using equivalent filters and the same time range.",
  ].join("\n"),
  baseSchema: MetricsQueryObjectV2BaseSchema,
  inputSchema: MetricsQueryObjectV2,
  handler: async (input, context) => {
    return await runMcpTool({
      spanName: "mcp.metrics.query",
      context,
      attributes: {
        "mcp.metrics_view": input.view,
      },
      fn: async () => {
        const normalizedInputUnclamped = normalizeMetricOrderByFields(
          normalizeMetricFilters(input),
        );
        const dataAccessWindow = clampToDataAccessDays({
          plan: context.plan,
          fromTimestamp: normalizedInputUnclamped.fromTimestamp,
        });
        const normalizedInput = {
          ...normalizedInputUnclamped,
          fromTimestamp:
            dataAccessWindow.effectiveFromTimestamp?.toISOString() ??
            normalizedInputUnclamped.fromTimestamp,
        };
        const validation = validateQuery(normalizedInput, "v2");

        if (!validation.valid) {
          throw new InvalidRequestError(validation.reason);
        }

        const { config, ...query } = normalizedInput;
        const queryParams = {
          ...query,
          chartConfig: {
            type: "TABLE",
            ...config,
            row_limit: config?.row_limit ?? DEFAULT_ROW_LIMIT,
          },
        };

        const result = await executeQuery(
          context.projectId,
          queryParams,
          "v2",
          true,
          { clickhouseSettings: MCP_CLICKHOUSE_SETTINGS },
        );

        return { data: result };
      },
    });
  },
  annotations: { readOnlyHint: true },
});
