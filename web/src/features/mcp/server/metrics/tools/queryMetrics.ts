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
import { distance } from "fastest-levenshtein";
import { z } from "zod";

const DEFAULT_ROW_LIMIT = 100;
const MAX_FIELD_SUGGESTIONS = 3;
// Words that name a kind of field rather than its subject, so "modelId"
// matches "providedModelName" on "model".
const GENERIC_FIELD_NAME_WORDS = new Set(["id", "ids", "name", "names"]);
// The query builder maps any undeclared "…Name" filter column to the view's
// `name` dimension. Only entity aliases mean that; anything else, such as
// "modelName", would silently filter on the wrong column.
const NAME_FILTER_ALIASES = new Set([
  "observationName",
  "scoreName",
  "traceName",
]);

type MetricsQuery = z.infer<typeof MetricsQueryObjectV2>;

const suggestFieldNames = (field: string, candidates: string[]): string[] => {
  const lowerField = field.toLowerCase();
  const caseInsensitiveMatches = candidates.filter(
    (candidate) => candidate.toLowerCase() === lowerField,
  );
  if (caseInsensitiveMatches.length > 0) {
    return caseInsensitiveMatches;
  }

  const words = field
    .split(/(?=[A-Z])|[^a-zA-Z0-9]+/)
    .map((word) => word.toLowerCase())
    .filter((word) => word && !GENERIC_FIELD_NAME_WORDS.has(word));
  const wordMatches =
    words.length > 0
      ? candidates.filter((candidate) =>
          words.every((word) => candidate.toLowerCase().includes(word)),
        )
      : [];

  const maxDistance = Math.max(2, Math.floor(field.length / 4));
  const closeMatches = candidates
    .map((candidate) => ({
      candidate,
      distance: distance(lowerField, candidate.toLowerCase()),
    }))
    .filter((match) => match.distance <= maxDistance)
    .sort((a, b) => a.distance - b.distance)
    .map((match) => match.candidate);

  return [...new Set([...wordMatches, ...closeMatches])].slice(
    0,
    MAX_FIELD_SUGGESTIONS,
  );
};

const formatSuggestions = (suggestions: string[]) =>
  suggestions.length > 0
    ? ` Did you mean ${suggestions.map((name) => `'${name}'`).join(" or ")}?`
    : "";

/**
 * Rejects dimension, measure, and filter column names the view does not
 * declare, suggesting close names and pointing out a measure used as a
 * dimension (or the reverse) so the agent can retry without another schema
 * lookup.
 */
const assertKnownMetricFields = (input: MetricsQuery) => {
  const view = viewDeclarations.v2[input.view];
  const dimensionNames = Object.keys(view.dimensions);
  const measureNames = Object.keys(view.measures);
  const problems: string[] = [];

  for (const { field } of input.dimensions) {
    if (Object.hasOwn(view.dimensions, field)) continue;
    const hint = Object.hasOwn(view.measures, field)
      ? ` '${field}' is a measure: add it to metrics instead, for example {"measure":"${field}","aggregation":"sum"}.`
      : formatSuggestions(suggestFieldNames(field, dimensionNames));
    problems.push(
      `Invalid dimension '${field}' for view '${input.view}'.${hint} Valid dimensions: ${dimensionNames.join(", ")}.`,
    );
  }

  for (const { measure } of input.metrics) {
    if (Object.hasOwn(view.measures, measure)) continue;
    const hint = Object.hasOwn(view.dimensions, measure)
      ? ` '${measure}' is a dimension: group by it with dimensions [{"field":"${measure}"}] instead.`
      : formatSuggestions(suggestFieldNames(measure, measureNames));
    problems.push(
      `Invalid metric '${measure}' for view '${input.view}'.${hint} Valid measures: ${measureNames.join(", ")}.`,
    );
  }

  for (const { column } of input.filters) {
    if (
      Object.hasOwn(view.dimensions, column) ||
      column === view.timeDimension ||
      column === "metadata" ||
      (NAME_FILTER_ALIASES.has(column) &&
        Object.hasOwn(view.dimensions, "name"))
    ) {
      continue;
    }
    problems.push(
      `Invalid filter column '${column}' for view '${input.view}'.${formatSuggestions(suggestFieldNames(column, dimensionNames))} Filter on a dimension of the view or on metadata.`,
    );
  }

  if (problems.length > 0) {
    throw new InvalidRequestError(
      `${problems.join(" ")} Call getMetricsSchema for the fields of each view.`,
    );
  }
};

/**
 * Grouping by a high cardinality dimension needs an explicit row limit and a
 * descending order on a measure. Fill in whichever the agent left out (the
 * default row limit, and a descending order on the first orderable metric)
 * so the query returns the top rows instead of failing. An order that is only
 * ascending is left alone because it asks for the bottom rows.
 */
const applyDefaultTopN = (
  input: MetricsQuery,
): { query: MetricsQuery; notice?: string } => {
  const validation = validateQuery(input, "v2");
  if (
    validation.valid ||
    validation.highCardinality?.code !== "missing_top_n"
  ) {
    return { query: input };
  }

  const hasDescendingOrder =
    input.orderBy?.some((orderBy) => orderBy.direction === "desc") ?? false;
  const orderableMetric = input.metrics.find(
    (metric) => metric.aggregation !== "histogram",
  );
  if (
    !hasDescendingOrder &&
    ((input.orderBy?.length ?? 0) > 0 || !orderableMetric)
  ) {
    return { query: input };
  }

  const orderBy =
    hasDescendingOrder || !orderableMetric
      ? input.orderBy
      : [
          {
            field: `${orderableMetric.aggregation}_${orderableMetric.measure}`,
            direction: "desc" as const,
          },
        ];
  const rowLimit = input.config?.row_limit ?? DEFAULT_ROW_LIMIT;
  const ranking = orderBy
    ?.map((order) => `${order.field} ${order.direction}`)
    .join(", ");
  return {
    query: {
      ...input,
      orderBy,
      config: { ...input.config, row_limit: rowLimit },
    },
    notice: `Grouping by high cardinality dimension(s) '${validation.highCardinality.dimensions.join(", ")}' returns the top ${rowLimit} rows by ${ranking}. Pass orderBy and config.row_limit to choose a different ranking or size.`,
  };
};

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
  view: viewsV2,
  dimensions: z.array(dimension).optional().default([]),
  metrics: z.array(metric),
  filters: z.array(McpAdvancedFilterBaseSchema).optional().default([]),
  timeDimension: z
    .object({
      granularity: publicGranularities,
    })
    .optional(),
  fromTimestamp: isoDateTime({ offset: true }).describe(
    "Required start of the analytics time range, as an ISO 8601 timestamp with timezone (Z or an explicit offset). Must be before toTimestamp.",
  ),
  toTimestamp: isoDateTime({ offset: true }).describe(
    "Required end of the analytics time range, as an ISO 8601 timestamp with timezone. Must be after fromTimestamp. timeDimension.granularity controls aggregation buckets; it does not replace these explicit time bounds.",
  ),
  orderBy: z
    .array(
      z.object({
        field: z.string(),
        direction: z.enum(["asc", "desc"]),
      }),
    )
    .optional(),
  config: z
    .object({
      bins: z.number().int().min(1).max(100).optional(),
      row_limit: z.number().int().positive().lte(1000).optional(),
    })
    .optional(),
});

export const [queryMetricsTool, handleQueryMetrics] = defineTool({
  name: "queryMetrics",
  action: "metrics:read",
  description:
    "Answer analytics questions about the current Langfuse project, such as usage over time, model costs, latency, errors, scores, or grouped breakdowns by environment, trace, observation, model, user, session, or score name.",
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
        assertKnownMetricFields(input);
        const normalizedInputUnclamped = normalizeMetricOrderByFields(
          normalizeMetricFilters(input),
        );
        const dataAccessWindow = clampToDataAccessDays({
          plan: context.plan,
          fromTimestamp: normalizedInputUnclamped.fromTimestamp,
        });
        const { query: normalizedInput, notice } = applyDefaultTopN({
          ...normalizedInputUnclamped,
          fromTimestamp:
            dataAccessWindow.effectiveFromTimestamp?.toISOString() ??
            normalizedInputUnclamped.fromTimestamp,
        });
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

        return notice ? { data: result, meta: { notice } } : { data: result };
      },
    });
  },
  annotations: { readOnlyHint: true },
});
