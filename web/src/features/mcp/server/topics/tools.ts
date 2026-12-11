import { InvalidRequestError, singleFilterList } from "@langfuse/shared";
import { buildTopicMapUrl, buildTraceUrl } from "@langfuse/shared/src/server";
import { z } from "zod";

import { defineTool } from "@/src/features/mcp/core/define-tool";
import { McpAdvancedFilterBaseSchema } from "@/src/features/mcp/core/filter-schema";
import { runMcpTool } from "@/src/features/mcp/core/run-mcp-tool";
import {
  GetUnstableTopicAssignmentsQuery,
  GetUnstableTopicFacetsQuery,
  GetUnstableTopicMapsQuery,
  GetUnstableTopicsQuery,
  GetUnstableTopicSummariesQuery,
  TOPIC_MAP_KINDS,
} from "@/src/features/public-api/types/unstable-topics";
import { StructuredPublicApiError } from "@/src/features/public-api/types/structuredPublicApiError";
import {
  listPublicTopicAssignments,
  listPublicTopicFacets,
  listPublicTopicMaps,
  listPublicTopics,
  listPublicTopicSummaries,
  parseTopicMapId,
} from "@/src/features/topics/server/publicApi";

const MCP_TOPIC_RESULTS_MAX_LIMIT = 100;

const windowBaseFields = {
  fromTimestamp: z
    .string()
    .optional()
    .describe(
      "ISO 8601 start of the window (trace start time, inclusive). Defaults to 7 days before toTimestamp for live maps, or the snapshot's fixed window when querying a snapshot.",
    ),
  toTimestamp: z
    .string()
    .optional()
    .describe(
      "ISO 8601 end of the window (trace start time, exclusive). Defaults to now for live maps, or the snapshot's fixed window when querying a snapshot.",
    ),
};

const mapScopeBaseFields = {
  mapId: z
    .string()
    .optional()
    .describe(
      "Scope to a specific topic map by ID (`live_<id>` for a live map or `snapshot_<id>` for a snapshot).",
    ),
  mapName: z
    .string()
    .optional()
    .describe(
      "Scope by map name (case-insensitive). Searches both live maps and snapshots and returns all matching maps.",
    ),
  mapKind: z
    .enum(TOPIC_MAP_KINDS)
    .optional()
    .describe(
      "Scope by map kind (`live` or `snapshot`). Defaults to live maps only when no map filter is provided.",
    ),
  facetId: z.string().optional().describe("Filter to a specific facet ID."),
  facetName: z
    .string()
    .optional()
    .describe("Filter by facet name (case-insensitive)."),
};

const filterInput = { filter: singleFilterList.optional() };

function topicMapUrl(
  projectId: string,
  mapId: string | null,
  facetId?: string,
): string | undefined {
  if (!mapId || !parseTopicMapId(mapId)) return undefined;
  return buildTopicMapUrl({ projectId, mapId, facetId });
}

/** Agents recover from bad filters faster when the allowed values are in the message. */
async function withAllowedValues<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const allowed =
      error instanceof StructuredPublicApiError && error.httpCode === 400
        ? (error.details?.allowedValues ?? [])
        : [];
    if (allowed.length > 0)
      throw new InvalidRequestError(
        `${(error as Error).message} Allowed: ${allowed.join(", ")}.`,
      );
    throw error;
  }
}

export const [listTopicMapsTool, handleListTopicMaps] = defineTool({
  name: "listTopicMaps",
  description:
    "List the project's topic maps: both continuous live maps (`live_<id>`) and one-off snapshot analyses (`snapshot_<id>`). Each map selects traces with a filter and clusters them across its configured facets.",
  action: "topics:read",
  baseSchema: z.object({
    kind: z
      .enum(TOPIC_MAP_KINDS)
      .optional()
      .describe("Filter by map kind (`live` or `snapshot`)."),
    name: z
      .string()
      .optional()
      .describe("Filter by map name (case-insensitive)."),
    enabled: z
      .boolean()
      .optional()
      .describe("Filter live maps by whether automatic processing is enabled."),
    status: z
      .string()
      .optional()
      .describe(
        "Filter snapshots by execution status (queued, running, completed, completed_with_errors, failed).",
      ),
    filter: z
      .array(McpAdvancedFilterBaseSchema)
      .optional()
      .describe(
        "Filter conditions combined with AND. Columns: id (stringOptions), kind (stringOptions), name (string, stringOptions), enabled (boolean), status (stringOptions).",
      ),
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().max(100).optional(),
  }),
  inputSchema: GetUnstableTopicMapsQuery.extend(filterInput),
  handler: async (input, context) =>
    runMcpTool({
      spanName: "mcp.topics.list_maps",
      context,
      fn: async () => {
        const result = await withAllowedValues(() =>
          listPublicTopicMaps({ projectId: context.projectId, ...input }),
        );
        return {
          ...result,
          data: result.data.map((map) => {
            const url = topicMapUrl(context.projectId, map.id);
            if (!url) return map;
            return {
              ...map,
              url,
              facets: map.facets.map((facet) => ({
                ...facet,
                url: topicMapUrl(context.projectId, map.id, facet.facetId),
              })),
            };
          }),
        };
      },
    }),
  annotations: { readOnlyHint: true },
});

export const [listTopicFacetsTool, handleListTopicFacets] = defineTool({
  name: "listTopicFacets",
  description:
    "List the project's Topics facets (the dimensions traces are clustered by, such as issues or intents) and which live maps include each facet. Only active facets are returned unless `active` is set or filtered.",
  action: "topics:read",
  baseSchema: z.object({
    name: z
      .string()
      .optional()
      .describe("Filter by facet name (case-insensitive)."),
    active: z
      .boolean()
      .optional()
      .describe(
        "Filter by whether the facet is active in at least one live map.",
      ),
    filter: z
      .array(McpAdvancedFilterBaseSchema)
      .optional()
      .describe(
        "Filter conditions combined with AND. Columns: id (stringOptions), name (string, stringOptions), description (string), isBuiltIn (boolean), active (boolean).",
      ),
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().max(100).optional(),
  }),
  inputSchema: GetUnstableTopicFacetsQuery.extend(filterInput),
  handler: async (input, context) =>
    runMcpTool({
      spanName: "mcp.topics.list_facets",
      context,
      fn: async () => {
        const result = await withAllowedValues(() =>
          listPublicTopicFacets({ projectId: context.projectId, ...input }),
        );
        return {
          ...result,
          data: result.data.map((facet) => ({
            ...facet,
            liveMapUrls: facet.liveMapIds.flatMap(
              (mapId) => topicMapUrl(context.projectId, mapId, facet.id) ?? [],
            ),
          })),
        };
      },
    }),
  annotations: { readOnlyHint: true },
});

export const [listTopicsTool, handleListTopics] = defineTool({
  name: "listTopics",
  description:
    "List topics with assigned trace counts and per-(map, facet) status counts. Defaults to all live maps when no map filter is passed; pass `mapId`, `mapName`, or `mapKind` to inspect a specific live map or snapshot. The window spans at most 30 days.",
  action: "topics:read",
  baseSchema: z.object({
    ...windowBaseFields,
    ...mapScopeBaseFields,
    filter: z
      .array(McpAdvancedFilterBaseSchema)
      .optional()
      .describe(
        "Filter conditions combined with AND. Columns: mapId (stringOptions), mapKind (stringOptions), mapName (string, stringOptions), facetId (stringOptions), facetName (string, stringOptions), stableId (stringOptions), name (string, stringOptions).",
      ),
    orderBy: z
      .enum(["traceCount.desc", "traceCount.asc", "name.asc", "name.desc"])
      .optional(),
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().max(100).optional(),
  }),
  inputSchema: GetUnstableTopicsQuery.extend(filterInput),
  handler: async (input, context) =>
    runMcpTool({
      spanName: "mcp.topics.list",
      context,
      fn: async () => {
        const result = await withAllowedValues(() =>
          listPublicTopics({ projectId: context.projectId, ...input }),
        );
        return {
          ...result,
          facets: result.facets.map((entry) => {
            const url = topicMapUrl(
              context.projectId,
              entry.mapId,
              entry.facet.id,
            );
            return url ? { ...entry, url } : entry;
          }),
          data: result.data.map((topic) => {
            const url = topicMapUrl(
              context.projectId,
              topic.mapId,
              topic.facet.id,
            );
            return url ? { ...topic, url } : topic;
          }),
        };
      },
    }),
  annotations: { readOnlyHint: true },
});

const resultListBaseFields = {
  ...windowBaseFields,
  ...mapScopeBaseFields,
  topicStableId: z
    .string()
    .optional()
    .describe("Filter to a specific topic stable ID."),
  topicName: z
    .string()
    .optional()
    .describe("Filter by topic name (case-insensitive)."),
  traceId: z
    .string()
    .optional()
    .describe(
      "Filter to a specific trace ID. Without timestamps, covers the trace's own start time within the last 93 days.",
    ),
  orderBy: z.enum(["timestamp.desc", "timestamp.asc"]).optional(),
  limit: z
    .number()
    .int()
    .positive()
    .max(MCP_TOPIC_RESULTS_MAX_LIMIT)
    .optional()
    .describe(
      `Rows per page. Defaults to 20, at most ${MCP_TOPIC_RESULTS_MAX_LIMIT}.`,
    ),
  cursor: z.string().optional().describe("meta.cursor of the previous page."),
};

const resultListInput = {
  ...filterInput,
  limit: z
    .number()
    .int()
    .positive()
    .max(MCP_TOPIC_RESULTS_MAX_LIMIT)
    .default(20),
};

const TRACE_ID_HINT =
  "For a specific trace, pass `traceId` (or filter traceId with `any of` for up to 100 traces); without a window, that lookup covers the traces' own start time within the last 93 days.";

export const [listTopicSummariesTool, handleListTopicSummaries] = defineTool({
  name: "listTopicSummaries",
  description: [
    "List the current Topics summary of traces, one row per trace and facet: what the trace is about from that facet's perspective.",
    TRACE_ID_HINT,
    "Filter by mapId/mapName/mapKind, facetName, topicStableId, topicName, state, or assignmentStatus to read the summaries of a topic's traces, outliers, or traces awaiting map assignment.",
    "The window spans at most 30 days. Use meta.cursor to fetch the next page; a short or empty page with a cursor is not the end.",
  ].join(" "),
  action: "topics:read",
  baseSchema: z.object({
    ...resultListBaseFields,
    state: z
      .string()
      .optional()
      .describe(
        "Filter by summary state (complete, not_applicable, insufficient_input, empty_input, input_too_large).",
      ),
    assignmentStatus: z
      .string()
      .optional()
      .describe(
        "Filter by assignment status (assigned, outlier, awaiting_map).",
      ),
    filter: z
      .array(McpAdvancedFilterBaseSchema)
      .optional()
      .describe(
        "Filter conditions combined with AND. Columns: traceId, mapId, mapKind, mapName, facetId, facetName, environment (stringOptions), timestamp, createdAt (datetime), state (stringOptions: complete, not_applicable, insufficient_input, empty_input, input_too_large), topicStableId, topicName (stringOptions), assignmentStatus (stringOptions, any of: assigned, outlier, awaiting_map).",
      ),
    truncateSummaries: z
      .boolean()
      .optional()
      .describe("Truncate summaries to 500 characters. Defaults to true."),
  }),
  inputSchema: GetUnstableTopicSummariesQuery.extend({
    ...resultListInput,
    truncateSummaries: z.boolean().default(true),
  }),
  handler: async (input, context) =>
    runMcpTool({
      spanName: "mcp.topics.list_summaries",
      context,
      attributes: { "mcp.pagination_limit": input.limit },
      fn: async (span) => {
        const result = await withAllowedValues(() =>
          listPublicTopicSummaries({
            projectId: context.projectId,
            plan: context.plan,
            ...input,
          }),
        );
        span.setAttribute("mcp.result_count", result.data.length);
        return {
          ...result,
          data: result.data.map((row) => ({
            ...row,
            traceUrl: buildTraceUrl({
              projectId: context.projectId,
              traceId: row.traceId,
            }),
          })),
        };
      },
    }),
  annotations: { readOnlyHint: true },
});

export const [listTopicAssignmentsTool, handleListTopicAssignments] =
  defineTool({
    name: "listTopicAssignments",
    description: [
      "List the current topic assignment of traces, one row per trace, facet, and map. Defaults to live maps unless `mapId`, `mapName`, or `mapKind` targets a snapshot. `status` is `assigned` (with its topic) or `outlier`.",
      TRACE_ID_HINT,
      "Filter by mapName/mapId, facetName, topicStableId, or topicName to list a topic's traces.",
      "The window spans at most 30 days. Use meta.cursor to fetch the next page; a short or empty page with a cursor is not the end.",
    ].join(" "),
    action: "topics:read",
    baseSchema: z.object({
      ...resultListBaseFields,
      status: z
        .string()
        .optional()
        .describe("Filter by assignment status (`assigned` or `outlier`)."),
      filter: z
        .array(McpAdvancedFilterBaseSchema)
        .optional()
        .describe(
          "Filter conditions combined with AND. Columns: traceId, mapId, mapKind, mapName, facetId, facetName, environment, topicStableId, topicName (stringOptions), status (stringOptions, any of: assigned, outlier), timestamp, createdAt (datetime).",
        ),
    }),
    inputSchema: GetUnstableTopicAssignmentsQuery.extend(resultListInput),
    handler: async (input, context) =>
      runMcpTool({
        spanName: "mcp.topics.list_assignments",
        context,
        attributes: { "mcp.pagination_limit": input.limit },
        fn: async (span) => {
          const result = await withAllowedValues(() =>
            listPublicTopicAssignments({
              projectId: context.projectId,
              plan: context.plan,
              ...input,
            }),
          );
          span.setAttribute("mcp.result_count", result.data.length);
          return {
            ...result,
            data: result.data.map((row) => ({
              ...row,
              traceUrl: buildTraceUrl({
                projectId: context.projectId,
                traceId: row.traceId,
              }),
            })),
          };
        },
      }),
    annotations: { readOnlyHint: true },
  });
