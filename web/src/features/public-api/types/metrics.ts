import {
  isoDateTime,
  deprecationResponseZod,
  InvalidRequestError,
  paginationMetaResponseZod,
  publicApiPaginationZod,
  singleFilterList,
} from "@langfuse/shared";
import { stringDateTime } from "@langfuse/shared/src/server";
import { z } from "zod";
import {
  dimension,
  granularities,
  metric,
  views,
  viewsV2,
} from "@langfuse/shared/query";

/** publicGranularities is the base 6 granularities exposed on the public metrics API and MCP. */
export const publicGranularities = granularities.extract([
  "auto",
  "minute",
  "hour",
  "day",
  "week",
  "month",
]);

const PUBLIC_QUERY_FILTER_ERROR =
  "Agent filters are only supported on internal observation queries.";

export const publicQueryFilters = singleFilterList.refine(
  (filters) =>
    filters.every(
      ({ column }) => column !== "agentName" && column !== "isAgentRun",
    ),
  { message: PUBLIC_QUERY_FILTER_ERROR },
);

/** Enforces the public filter boundary when queries come from saved widgets. */
export function assertPublicQueryFilters(
  filters: z.input<typeof singleFilterList>,
): void {
  if (!publicQueryFilters.safeParse(filters).success)
    throw new InvalidRequestError(PUBLIC_QUERY_FILTER_ERROR);
}

/**
 * Query Object Structure
 */
const MetricsQueryObject = z
  .object({
    // Pagination parameters
    // page: z.number().min(1).default(1),
    // limit: z.number().min(1).max(100).default(10),

    // QueryType structure. Billable units are a v2-only view.
    view: views.exclude(["billable-units"]),
    dimensions: z.array(dimension).optional().default([]),
    metrics: z.array(metric),
    filters: publicQueryFilters.optional().default([]),
    timeDimension: z
      .object({
        granularity: publicGranularities,
      })
      .nullable()
      .optional()
      .default(null),
    fromTimestamp: isoDateTime({ offset: true }),
    toTimestamp: isoDateTime({ offset: true }),
    orderBy: z
      .array(
        z.object({
          field: z.string(),
          direction: z.enum(["asc", "desc"]),
        }),
      )
      .nullable()
      .optional()
      .default(null),
    config: z
      .object({
        bins: z.number().int().min(1).max(100).optional(),
        row_limit: z.number().int().positive().lte(1000).optional(),
      })
      .optional(),
  })
  .refine(
    (query) =>
      // Ensure fromTimestamp is before toTimestamp
      new Date(query.fromTimestamp).getTime() <
      new Date(query.toTimestamp).getTime(),
    {
      message: "fromTimestamp must be before toTimestamp",
    },
  );

/**
 * Endpoints
 */

// GET /api/public/metrics
export const GetMetricsV1Query = z.object({
  query: z
    .string()
    .transform((str) => {
      try {
        return JSON.parse(str);
      } catch (_e) {
        throw new InvalidRequestError("Invalid JSON in query parameter");
      }
    })
    .pipe(MetricsQueryObject),
});

export const GetMetricsV1Response = z.object({
  data: z.array(z.record(z.string(), z.unknown())),
  // meta: paginationMetaResponseZod,
});

/**
 * V2 Query Object Structure - excludes "traces" view
 */
export const MetricsQueryObjectV2 = z
  .object({
    view: viewsV2,
    dimensions: z.array(dimension).optional().default([]),
    metrics: z.array(metric),
    filters: publicQueryFilters.optional().default([]),
    timeDimension: z
      .object({
        granularity: publicGranularities,
      })
      .nullable()
      .optional()
      .default(null),
    fromTimestamp: isoDateTime({ offset: true }),
    toTimestamp: isoDateTime({ offset: true }),
    orderBy: z
      .array(
        z.object({
          field: z.string(),
          direction: z.enum(["asc", "desc"]),
        }),
      )
      .nullable()
      .optional()
      .default(null),
    config: z
      .object({
        bins: z.number().int().min(1).max(100).optional(),
        row_limit: z.number().int().positive().lte(1000).optional(),
      })
      .optional(),
  })
  .refine(
    (query) =>
      new Date(query.fromTimestamp).getTime() <
      new Date(query.toTimestamp).getTime(),
    {
      message: "fromTimestamp must be before toTimestamp",
    },
  );

// GET /api/public/v2/metrics
export const GetMetricsV2Query = z.object({
  query: z
    .string()
    .transform((str) => {
      try {
        return JSON.parse(str);
      } catch (_e) {
        throw new InvalidRequestError("Invalid JSON in query parameter");
      }
    })
    .pipe(MetricsQueryObjectV2),
});

/** @alias */
export const GetMetricsV2Response = GetMetricsV1Response;

// Get /metrics/daily
export const GetMetricsDailyV1Query = z.object({
  ...publicApiPaginationZod,
  traceName: z.string().nullish(),
  userId: z.string().nullish(),
  tags: z.union([z.array(z.string()), z.string()]).nullish(),
  environment: z.union([z.array(z.string()), z.string()]).nullish(),
  fromTimestamp: stringDateTime,
  toTimestamp: stringDateTime,
});
export const GetMetricsDailyV1Response = z
  .object({
    data: z.array(
      z
        .object({
          date: z.iso.date(),
          countTraces: z.number(),
          countObservations: z.number(),
          totalCost: z.number(),
          usage: z.array(
            z
              .object({
                model: z.string().nullable(),
                inputUsage: z.number(),
                outputUsage: z.number(),
                totalUsage: z.number(),
                countObservations: z.number(),
                countTraces: z.number(),
                totalCost: z.number(),
              })
              .strict(),
          ),
        })
        .strict(),
    ),
    meta: paginationMetaResponseZod,
    _deprecation: deprecationResponseZod.optional(),
  })
  .strict();
