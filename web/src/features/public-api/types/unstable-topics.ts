import { z } from "zod";
import { optionalJsonParam, singleFilterList } from "@langfuse/shared";
import {
  TOPIC_SUMMARY_STATES,
  topicFacetOutputConfigSchema,
  topicFacetOutputDefinitionSchema,
  topicIdSchema,
} from "@langfuse/shared/topics";

export const TOPIC_MAP_KINDS = ["live", "snapshot"] as const;
export type TopicMapKind = (typeof TOPIC_MAP_KINDS)[number];

const TOPIC_MAP_ASSIGNMENT_STATUSES = [
  "assigned",
  "outlier",
  "awaiting_map",
] as const;

const optionalBooleanParam = z
  .union([z.boolean(), z.enum(["true", "false"])])
  .transform((value) => (typeof value === "boolean" ? value : value === "true"))
  .optional();

const pagination = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(50),
});

const timeWindow = z.object({
  fromTimestamp: z.coerce.date().optional(),
  toTimestamp: z.coerce.date().optional(),
});

const paginationMeta = z.object({
  page: z.number(),
  limit: z.number(),
  totalItems: z.number(),
  totalPages: z.number(),
});

const FacetRefSchema = z
  .object({ id: z.string(), name: z.string(), version: z.number().int() })
  .strict();

const WindowSchema = z
  .object({ from: z.coerce.date(), to: z.coerce.date() })
  .strict();

const TopicFacetSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    isBuiltIn: z.boolean(),
    active: z.boolean(),
    liveMapIds: z.array(z.string()),
    version: z.number().int(),
    prompt: z.string(),
  })
  .strict();

const TopicMapFacetSchema = z
  .object({
    facetId: z.string(),
    facetName: z.string(),
    facetVersion: z.number().int(),
    clusteringRunId: z.string().nullable(),
    outcome: z.string().nullable(),
    completedAt: z.coerce.date().nullable(),
    topicCount: z.number().int(),
  })
  .strict();

const TopicMapSchema = z
  .object({
    id: z.string(),
    kind: z.enum(TOPIC_MAP_KINDS),
    name: z.string(),
    enabled: z.boolean().nullable(),
    status: z.string().nullable(),
    filter: singleFilterList,
    sampling: z.number().nullable(),
    window: WindowSchema.nullable(),
    facetIds: z.array(z.string()),
    lastRefitAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date().nullable(),
    updatedAt: z.coerce.date(),
    facets: z.array(TopicMapFacetSchema),
  })
  .strict();

const TopicSchema = z
  .object({
    stableId: z.string(),
    versionId: z.string(),
    name: z.string(),
    description: z.string(),
    facet: FacetRefSchema,
    mapId: z.string(),
    mapKind: z.enum(TOPIC_MAP_KINDS),
    mapName: z.string(),
    clusteringRunId: z.string(),
    traceCount: z.number().int(),
  })
  .strict();

const TopicStatusCountsSchema = z
  .object({
    assigned: z.number().int(),
    outlier: z.number().int(),
    awaitingMap: z.number().int(),
    notApplicable: z.number().int(),
    insufficientInput: z.number().int(),
    emptyInput: z.number().int(),
    inputTooLarge: z.number().int(),
  })
  .strict();

export const GetUnstableTopicFacetsQuery = pagination.extend({
  name: z.string().min(1).optional(),
  active: optionalBooleanParam,
  filter: optionalJsonParam(singleFilterList, "filter"),
});
export const GetUnstableTopicFacetsResponse = z
  .object({ data: z.array(TopicFacetSchema), meta: paginationMeta })
  .strict();

export const TopicFacetIdQuery = z.object({ facetId: z.string() });
export const GetUnstableTopicFacetResponse = TopicFacetSchema.extend({
  url: z.string(),
  revision: z.string(),
  automaticProcessing: z.boolean(),
  outputDefinition: topicFacetOutputDefinitionSchema.nullable(),
  outputConfig: topicFacetOutputConfigSchema,
});

export const GetUnstableTopicMapsQuery = pagination.extend({
  kind: z.enum(TOPIC_MAP_KINDS).optional(),
  name: z.string().min(1).optional(),
  enabled: optionalBooleanParam,
  status: z.string().min(1).optional(),
  filter: optionalJsonParam(singleFilterList, "filter"),
});
export const GetUnstableTopicMapsResponse = z
  .object({ data: z.array(TopicMapSchema), meta: paginationMeta })
  .strict();

export const TopicMapIdQuery = z.object({ mapId: z.string() });
export const GetUnstableTopicMapQuery = TopicMapIdQuery.extend({
  refreshRequestId: topicIdSchema.optional(),
});
export const GetUnstableTopicMapResponse = TopicMapSchema.extend({
  url: z.string(),
  revision: z.string(),
  automaticProcessing: z.boolean(),
  refresh: z
    .strictObject({
      running: z.boolean(),
      availableAt: z.coerce.date().nullable(),
      runs: z
        .array(
          z.strictObject({
            facetId: z.string(),
            facetVersion: z.number().int(),
            runId: z.string(),
            status: z.enum([
              "pending",
              "running",
              "completed",
              "failed",
              "skipped",
            ]),
            reason: z.string().nullable(),
          }),
        )
        .optional(),
    })
    .nullable(),
});

const TOPICS_ORDER_BY = [
  "traceCount.desc",
  "traceCount.asc",
  "name.asc",
  "name.desc",
] as const;

const mapScopeParams = {
  mapId: z.string().min(1).optional(),
  mapName: z.string().min(1).optional(),
  mapKind: z.enum(TOPIC_MAP_KINDS).optional(),
};

const facetScopeParams = {
  facetId: z.string().min(1).optional(),
  facetName: z.string().min(1).optional(),
};

export const GetUnstableTopicsQuery = pagination
  .extend(timeWindow.shape)
  .extend(mapScopeParams)
  .extend(facetScopeParams)
  .extend({
    filter: optionalJsonParam(singleFilterList, "filter"),
    orderBy: z.enum(TOPICS_ORDER_BY).default("traceCount.desc"),
  });
export const GetUnstableTopicsResponse = z
  .object({
    window: WindowSchema.nullable(),
    data: z.array(TopicSchema),
    facets: z.array(
      z
        .object({
          mapId: z.string(),
          mapKind: z.enum(TOPIC_MAP_KINDS),
          mapName: z.string(),
          window: WindowSchema,
          facet: FacetRefSchema,
          clusteringRunId: z.string().nullable(),
          counts: TopicStatusCountsSchema,
        })
        .strict(),
    ),
    meta: paginationMeta,
  })
  .strict();

const TopicResultCursor = z.object({
  v: z.literal(1),
  timestamp: z.coerce.date(),
  traceId: z.string(),
  facetId: z.string(),
  // Assignment pages: maps sharing a facet each have a row per trace.
  runId: z.string().optional(),
});

export const encodeTopicResultCursor = (cursor: {
  timestamp: Date;
  traceId: string;
  facetId: string;
  runId?: string;
}) =>
  Buffer.from(
    JSON.stringify({
      v: 1,
      timestamp: cursor.timestamp.toISOString(),
      traceId: cursor.traceId,
      facetId: cursor.facetId,
      ...(cursor.runId !== undefined ? { runId: cursor.runId } : {}),
    }),
  ).toString("base64url");

const resultListQuery = timeWindow
  .extend(mapScopeParams)
  .extend(facetScopeParams)
  .extend({
    topicStableId: z.string().min(1).optional(),
    topicName: z.string().min(1).optional(),
    traceId: z.string().min(1).optional(),
    filter: optionalJsonParam(singleFilterList, "filter"),
    orderBy: z
      .enum(["timestamp.desc", "timestamp.asc"])
      .default("timestamp.desc"),
    limit: z.coerce.number().int().positive().max(100).default(50),
    cursor: z
      .string()
      .optional()
      .transform((value, ctx) => {
        if (value === undefined) return undefined;
        try {
          return TopicResultCursor.parse(
            JSON.parse(Buffer.from(value, "base64url").toString("utf-8")),
          );
        } catch {
          ctx.addIssue({ code: "custom", message: "Invalid cursor." });
          return z.NEVER;
        }
      }),
  });

const resultListMeta = z
  .object({ cursor: z.string().nullable(), comment: z.string().optional() })
  .strict();

export const GetUnstableTopicSummariesQuery = resultListQuery.extend({
  state: z.enum(TOPIC_SUMMARY_STATES).optional(),
  assignmentStatus: z.enum(TOPIC_MAP_ASSIGNMENT_STATUSES).optional(),
  truncateSummaries: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .default(false),
});
export const GetUnstableTopicSummariesResponse = z
  .object({
    window: WindowSchema,
    data: z.array(
      z
        .object({
          traceId: z.string(),
          traceName: z.string(),
          environment: z.string(),
          timestamp: z.coerce.date(),
          facetId: z.string(),
          facetName: z.string(),
          facetVersion: z.number().int(),
          state: z.enum(TOPIC_SUMMARY_STATES),
          summary: z.string().nullable(),
          summaryTruncated: z.boolean(),
          createdAt: z.coerce.date(),
        })
        .strict(),
    ),
    meta: resultListMeta,
  })
  .strict();

export const GetUnstableTopicAssignmentsQuery = resultListQuery.extend({
  status: z.enum(["assigned", "outlier"]).optional(),
});
export const GetUnstableTopicAssignmentsResponse = z
  .object({
    window: WindowSchema,
    data: z.array(
      z
        .object({
          traceId: z.string(),
          timestamp: z.coerce.date(),
          facetId: z.string(),
          facetName: z.string(),
          facetVersion: z.number().int(),
          mapId: z.string(),
          mapKind: z.enum(TOPIC_MAP_KINDS),
          mapName: z.string(),
          clusteringRunId: z.string().nullable(),
          status: z.enum(["assigned", "outlier"]),
          topic: z
            .object({
              stableId: z.string(),
              versionId: z.string(),
              name: z.string(),
            })
            .strict()
            .nullable(),
          createdAt: z.coerce.date(),
        })
        .strict(),
    ),
    meta: resultListMeta,
  })
  .strict();

export const GetUnstableTopicQuery = timeWindow.extend(mapScopeParams).extend({
  topicStableId: z.string(),
});
export const GetUnstableTopicResponse = TopicSchema.extend({
  inCurrentMap: z.boolean(),
  window: WindowSchema,
}).strict();
