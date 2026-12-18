import {
  isoDateTime,
  InvalidRequestError,
  ObservationLevelDomain,
  ObservationTypeDomain,
  FTS_MATCH_OPERATOR,
} from "@langfuse/shared";
import {
  getObservationsV2FromEventsTableForPublicApi,
  buildObservationUrl,
} from "@langfuse/shared/src/server";
import { z } from "zod";
import {
  EncodedObservationsCursorV2,
  EncodedObservationsCursorV2String,
  encodeCursor,
} from "@/src/features/public-api/types/observations";
import { defineTool } from "../../../core/define-tool";
import { runMcpTool } from "../../../core/run-mcp-tool";
import { MCP_CLICKHOUSE_SETTINGS } from "../../../core/clickhouse-settings";
import { clampToDataAccessDays } from "@/src/features/entitlements/server/hasEntitlementLimit";
import { RateLimitService } from "@/src/features/public-api/server/RateLimitService";
import { observationRefs } from "@/src/features/audit-logs/server/auditedQuery";
import {
  ExpandMetadataKeysSchema,
  getMetadataExpansionForProjection,
  getProjectionFieldGroups,
  getProjectionFields,
  ObservationFieldsSchema,
  ObservationLimitSchema,
  projectObservation,
} from "../schema";
import {
  buildStartTimeFilters,
  ObservationMcpFilterBaseSchema,
  ObservationMcpFilterSchema,
} from "../filter-schema";

const ObservationCursorSchema =
  EncodedObservationsCursorV2String.optional().describe(
    "Cursor returned by a previous listObservations call",
  );

// Descriptions and errors ask agents for at most 14 days (336 hours), but
// validation accepts up to 15 days (360 hours). Agents often align
// fromStartTime to midnight while toStartTime stays at the current time or the
// end of the day, which overshoots 14 days by up to a day. The extra day absorbs
// that rounding. Advertising 15 days would move the overshoot past 15 instead.
const OBSERVATION_MAX_RANGE_MS = 15 * 24 * 60 * 60 * 1000;
const EXPENSIVE_OBSERVATION_MAX_IO_LIMIT = 50;

const OBSERVATION_FILTER_DESCRIPTION =
  "Advanced filters. Each item must be an object with column, operator, value, optional type, and optional key. When type is omitted, the first type listed for the column by getObservationFilterSchema applies. Use key for metadata filters; numeric metadata comparisons need type numberObject.";

const ListObservationsBaseSchema = z.object({
  fields: ObservationFieldsSchema,
  expandMetadataKeys: ExpandMetadataKeysSchema,
  limit: ObservationLimitSchema,
  cursor: ObservationCursorSchema,
  type: ObservationTypeDomain.optional(),
  name: z.string().optional(),
  userId: z.string().optional(),
  level: ObservationLevelDomain.optional(),
  traceId: z.string().optional(),
  version: z.string().optional(),
  parentObservationId: z
    .string()
    .optional()
    .describe("Physical parent observation ID to match exactly."),
  isRootObservation: z
    .boolean()
    .optional()
    .describe(
      "Filter by logical root status. App-root observations can match true while retaining a non-null parentObservationId.",
    ),
  // TODO: Re-enable string[] once the public observations API correctly
  // applies allow-multiple environment filters instead of dropping arrays.
  // see: https://linear.app/langfuse/issue/LFE-9852/bug-observations-api-accepts-multiple-environment-params-but-ignores
  environment: z
    .string()
    .optional()
    .describe(
      "Environment to filter by. Multiple environments are temporarily unsupported until the public observations API applies allow-multiple environment filters correctly.",
    ),
  fromStartTime: isoDateTime({ offset: true }).describe(
    "Required inclusive lower bound on observation startTime, as an ISO 8601 timestamp with timezone (Z or an explicit offset). Must be before toStartTime; the elapsed duration must not exceed 14 days (336 hours).",
  ),
  toStartTime: isoDateTime({ offset: true }).describe(
    "Required exclusive upper bound on observation startTime, as an ISO 8601 timestamp with timezone. Must be after fromStartTime and at most 336 hours later. For 14 full UTC calendar days starting 2026-10-01T00:00:00Z, use 2026-10-15T00:00:00Z, not 2026-10-15T23:59:59Z. Split longer ranges into adjacent requests of at most 336 hours each.",
  ),
  filter: z
    .array(ObservationMcpFilterBaseSchema)
    .optional()
    .describe(OBSERVATION_FILTER_DESCRIPTION),
});

const ListObservationsInputSchema = ListObservationsBaseSchema.extend({
  filter: z
    .array(ObservationMcpFilterSchema)
    .optional()
    .describe(OBSERVATION_FILTER_DESCRIPTION),
});

type ListObservationsInput = z.infer<typeof ListObservationsInputSchema>;

const OBSERVATION_ADVERTISED_RANGE_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_LISTED_SPLIT_WINDOWS = 6;

/**
 * Adjacent windows of at most 14 days covering the requested range, newest
 * first to match the result order. Only the first few are listed so a very
 * long range does not produce an oversized error.
 */
const formatSplitWindows = (from: Date, to: Date) => {
  const windows: string[] = [];
  let windowTo = to.getTime();
  const fromMs = from.getTime();
  const windowCount = Math.ceil(
    (windowTo - fromMs) / OBSERVATION_ADVERTISED_RANGE_MS,
  );
  while (windowTo > fromMs && windows.length < MAX_LISTED_SPLIT_WINDOWS) {
    const windowFrom = Math.max(
      fromMs,
      windowTo - OBSERVATION_ADVERTISED_RANGE_MS,
    );
    windows.push(
      `{"fromStartTime":"${new Date(windowFrom).toISOString()}","toStartTime":"${new Date(windowTo).toISOString()}"}`,
    );
    windowTo = windowFrom;
  }

  const listed = windows.join(", ");
  return windowCount > windows.length
    ? `${listed}, and ${windowCount - windows.length} more windows continuing the same way`
    : listed;
};

const assertAllowedObservationRange = (input: ListObservationsInput) => {
  const from = new Date(input.fromStartTime);
  const to = new Date(input.toStartTime);
  const rangeMs = to.getTime() - from.getTime();
  const requirement =
    "listObservations requires fromStartTime before toStartTime with a maximum range of 14 days (336 elapsed hours).";
  if (rangeMs <= 0) {
    throw new InvalidRequestError(requirement);
  }
  if (rangeMs > OBSERVATION_MAX_RANGE_MS) {
    throw new InvalidRequestError(
      `${requirement} This range spans ${Math.ceil(rangeMs / (60 * 60 * 1000))} hours. Split it into adjacent requests, newest first: ${formatSplitWindows(from, to)}. Keep the other arguments unchanged and page each window with its own cursor. To count or aggregate over the whole range in one call, use queryMetrics instead.`,
    );
  }
};

/**
 * Input/output projections are expensive, so their pages hold at most
 * EXPENSIVE_OBSERVATION_MAX_IO_LIMIT observations. A larger requested limit is
 * lowered rather than rejected; the cursor returns the remaining observations.
 */
const getEffectiveLimit = (
  requestedLimit: number,
  projectionFields: string[],
) => {
  const projectsIo = projectionFields.some(
    (field) => field === "input" || field === "output",
  );
  return projectsIo
    ? Math.min(requestedLimit, EXPENSIVE_OBSERVATION_MAX_IO_LIMIT)
    : requestedLimit;
};

export const [listObservationsTool, handleListObservations] = defineTool({
  name: "listObservations",
  description: [
    "Find and review observations in the current Langfuse project, such as generations, spans, events, agent steps, and tool calls.",
    "Traces consist of observations. Use this tool when the user asks to inspect traces: pass traceId to page through the observations for a specific trace; those observation records are the trace data returned by the API.",
    "Prefer structured filters such as trace, name, type, level, and environment, combined with narrow time ranges. Use input/output/metadata content search only when matching that content is necessary to answer the user's question. Results are paginated with an opaque cursor.",
    'For metadata filters, first inspect metadata by passing both fromStartTime and toStartTime with a maximum range of 14 days (336 elapsed hours) and fields: ["id", "metadata"]. Then use a discovered key in a stringObject filter, or in a numberObject filter to compare its value as a number (for example {"type":"numberObject","column":"metadata","key":"retries","operator":">","value":3}).',
    "",
    'Start with the default compact summary fields, then use getObservation to fetch full input/output only for selected observations that need closer inspection. Pass specific field names to limit the response size; fields: ["*"] returns the full observation.',
    'Important: if you request metadata explicitly, for example fields: ["id", "metadata"], metadata values are truncated to 200 UTF-8 characters per key unless you also pass expandMetadataKeys with the keys that may need full values.',
    "All requests must include explicit fromStartTime (inclusive) and toStartTime (exclusive) with 0 < toStartTime - fromStartTime <= 336 hours (14 days), even when scoped by traceId or observation id. This is elapsed time, not a count of calendar dates. For example, 2026-10-01T00:00:00Z to 2026-10-15T00:00:00Z is valid; ending at 2026-10-15T23:59:59Z exceeds the limit. Split longer ranges into adjacent windows, using each window's toStartTime as the next window's fromStartTime. Reuse timestamps from earlier results to narrow the search. Pages that project input or output hold at most 50 observations; a larger limit is lowered to 50 and the cursor returns the rest.",
  ].join("\n"),
  action: "traces:read",
  accessAudit: { resourceType: "observation", action: "list" },
  baseSchema: ListObservationsBaseSchema,
  inputSchema: ListObservationsInputSchema,
  handler: async (input, context, audit) => {
    const projectionFields = getProjectionFields(input.fields);
    const limit = getEffectiveLimit(input.limit, projectionFields);
    const filterColumns = new Set(input.filter?.map((filter) => filter.column));

    return await runMcpTool({
      spanName: "mcp.observations.list",
      context,
      attributes: {
        "mcp.requested_limit": input.limit,
        "mcp.applied_limit": limit,
        "mcp.filters_input": filterColumns.has("input"),
        "mcp.filters_output": filterColumns.has("output"),
        "mcp.filters_metadata": filterColumns.has("metadata"),
        "mcp.filters_observation_id": filterColumns.has("id"),
        "mcp.filters_trace_id":
          Boolean(input.traceId) || filterColumns.has("traceId"),
        "mcp.uses_full_text_search":
          input.filter?.some(
            (filter) => filter.operator === FTS_MATCH_OPERATOR,
          ) ?? false,
        "mcp.projects_input": projectionFields.includes("input"),
        "mcp.projects_output": projectionFields.includes("output"),
        "mcp.projects_metadata": projectionFields.includes("metadata"),
        "mcp.time_range_hours":
          (new Date(input.toStartTime).getTime() -
            new Date(input.fromStartTime).getTime()) /
          (60 * 60 * 1000),
      },
      fn: async () => {
        const fieldGroups = getProjectionFieldGroups(projectionFields);
        assertAllowedObservationRange(input);
        const dataAccessWindow = clampToDataAccessDays({
          plan: context.plan,
          fromTimestamp: input.fromStartTime,
        });
        const advancedFilters = dataAccessWindow.accessFloor
          ? [
              ...(input.filter ?? []),
              ...buildStartTimeFilters({
                fromStartTime: dataAccessWindow.effectiveFromTimestamp,
                toStartTime: input.toStartTime,
              }),
            ]
          : input.filter;

        const query = () =>
          getObservationsV2FromEventsTableForPublicApi(
            {
              projectId: context.projectId,
              page: 0,
              limit,
              traceId: input.traceId,
              userId: input.userId,
              level: input.level,
              name: input.name,
              type: input.type,
              environment: input.environment,
              parentObservationId: input.parentObservationId,
              isRootObservation: input.isRootObservation,
              fromStartTime:
                dataAccessWindow.effectiveFromTimestamp?.toISOString(),
              toStartTime: input.toStartTime,
              version: input.version,
              advancedFilters,
              cursor: input.cursor
                ? EncodedObservationsCursorV2.parse(input.cursor)
                : undefined,
              fields: fieldGroups,
              expandMetadataKeys: getMetadataExpansionForProjection(
                projectionFields,
                input.expandMetadataKeys,
              ),
            },
            {
              clickhouseSettings: MCP_CLICKHOUSE_SETTINGS,
            },
          );
        const items = await RateLimitService.getInstance().withMcpQueryCooldown(
          context.projectId,
          query,
        );

        const hasMore = items.length > limit;
        const dataToReturn = hasMore ? items.slice(0, limit) : items;
        audit.refs(observationRefs(dataToReturn));
        audit.count(dataToReturn.length);

        const data = dataToReturn.map((item) => {
          const projectedObservation = projectObservation(
            {
              ...item,
              parentObservationId:
                item.parentObservationId === ""
                  ? null
                  : item.parentObservationId,
            },
            projectionFields,
          );

          return {
            ...projectedObservation,
            ...(item.traceId
              ? {
                  url: buildObservationUrl({
                    projectId: context.projectId,
                    traceId: item.traceId,
                    observationId: item.id,
                  }),
                }
              : {}),
          };
        });

        const lastItem = dataToReturn[dataToReturn.length - 1];

        return {
          data,
          meta: {
            ...(hasMore && lastItem
              ? {
                  cursor: encodeCursor({
                    lastStartTimeTo: lastItem.startTime,
                    lastTraceId: lastItem.traceId ?? "",
                    lastId: lastItem.id,
                  }),
                }
              : {}),
            ...(limit < input.limit
              ? {
                  notice: `limit lowered from ${input.limit} to ${limit}: pages that project input or output hold at most ${EXPENSIVE_OBSERVATION_MAX_IO_LIMIT} observations. Use the cursor for the rest.`,
                }
              : {}),
          },
        };
      },
    });
  },
  annotations: { readOnlyHint: true },
});
