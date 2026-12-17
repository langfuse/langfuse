// MCP listScores tool: filtered, paginated score search with subject URLs.

import {
  isoDateTime,
  InvalidRequestError,
  SCORE_FIELD_GROUPS_V3,
  ScoreDataTypeDomain,
  ScoreSourceDomain,
} from "@langfuse/shared";
import { z } from "zod";
import { defineTool } from "../../../core/define-tool";
import { runMcpTool } from "../../../core/run-mcp-tool";
import { MCP_CLICKHOUSE_SETTINGS } from "../../../core/clickhouse-settings";
import { clampToDataAccessDays } from "@/src/features/entitlements/server/hasEntitlementLimit";
import { scoreV3Refs } from "@/src/features/audit-logs/server/auditedQuery";
import {
  listScoresV3ForPublicApi,
  EncodedScoresCursorV3,
  buildScoreSubjectUrl,
} from "@langfuse/shared/src/server";

const ListScoresBaseSchema = z
  .object({
    limit: z
      .number()
      .int()
      .gte(1)
      .lte(100)
      .default(50)
      .describe("Number of scores to return (1-100, default: 50)"),
    cursor: z
      .string()
      .optional()
      .describe("meta.cursor returned by a previous listScores call"),
    scoreIds: z
      .array(z.string())
      .optional()
      .describe("Return only the scores with these IDs."),
    name: z
      .array(z.string())
      .optional()
      .describe(
        "Score names to match exactly, such as the name of an evaluator or a feedback score. Any of the listed names matches.",
      ),
    source: z
      .array(ScoreSourceDomain)
      .optional()
      .describe(
        "How the score was created: API (SDK or API), EVAL (a Langfuse evaluator), or ANNOTATION (a human in the UI).",
      ),
    dataType: z
      .array(ScoreDataTypeDomain)
      .optional()
      .describe(
        "Value type of the scores to return. Needed for value, valueMin and valueMax.",
      ),
    environment: z.array(z.string()).optional(),
    configId: z
      .array(z.string())
      .optional()
      .describe("Score config IDs, from listScoreConfigs."),
    queueId: z
      .array(z.string())
      .optional()
      .describe(
        "Annotation queue IDs, from listAnnotationQueues: scores created while reviewing items of these queues.",
      ),
    authorUserId: z
      .array(z.string())
      .optional()
      .describe(
        "IDs of the Langfuse users who created the scores by annotating. Not the end user of the scored trace.",
      ),
    value: z
      .array(z.coerce.string())
      .optional()
      .describe(
        "string-encoded, requires a single dataType (NUMERIC, BOOLEAN, or CATEGORICAL)",
      ),
    valueMin: z
      .number()
      .optional()
      .describe('inclusive, requires dataType: ["NUMERIC"]'),
    valueMax: z
      .number()
      .optional()
      .describe('inclusive, requires dataType: ["NUMERIC"]'),
    traceId: z
      .array(z.string())
      .optional()
      .describe(
        "Scores on these traces, including scores on their observations. Cannot be combined with sessionId or experimentId.",
      ),
    sessionId: z
      .array(z.string())
      .optional()
      .describe(
        "Scores attached to these sessions. Cannot be combined with traceId or experimentId.",
      ),
    observationId: z.array(z.string()).optional().describe("requires traceId"),
    experimentId: z
      .array(z.string())
      .optional()
      .describe(
        "Scores attached to these experiments; same ID as datasetRunId in createScore. Cannot be combined with traceId or sessionId.",
      ),
    fromTimestamp: isoDateTime({ offset: true })
      .optional()
      .describe(
        "Optional inclusive lower bound on the score timestamp, as an ISO 8601 timestamp with timezone (Z or an explicit offset). Filters scores by their own timestamp, not the associated observation's startTime.",
      ),
    toTimestamp: isoDateTime({ offset: true })
      .optional()
      .describe(
        "Optional exclusive upper bound on the score timestamp, as an ISO 8601 timestamp with timezone. For a full calendar day, use midnight at the start of the next day, not 23:59:59.",
      ),
  })
  .strict();

// EncodedScoresCursorV3 throws InvalidRequestError for undecodable base64/JSON
// but a ZodError for decodable JSON with a mismatched schema (e.g. a future
// cursor version); normalize both to the same client-facing error.
const parseCursor = (cursor: string) => {
  try {
    return EncodedScoresCursorV3.parse(cursor);
  } catch (_e) {
    throw new InvalidRequestError("Invalid cursor format");
  }
};

const ListScoresInputSchema = ListScoresBaseSchema.superRefine((data, ctx) => {
  if (data.value !== undefined && data.value.length > 0) {
    // Number("") and Number("  ") coerce to 0, which would silently turn an
    // empty placeholder into a value=0 filter — reject instead.
    for (const v of data.value) {
      if (v.trim().length === 0) {
        ctx.addIssue({
          code: "custom",
          message: "value filter entries must be non-empty strings",
        });
      }
    }
    const dataType = data.dataType?.length === 1 ? data.dataType[0] : undefined;
    if (
      !dataType ||
      !["NUMERIC", "BOOLEAN", "CATEGORICAL"].includes(dataType)
    ) {
      ctx.addIssue({
        code: "custom",
        message:
          "value filter requires a single dataType from: NUMERIC, BOOLEAN, CATEGORICAL",
      });
    } else if (dataType === "NUMERIC") {
      for (const v of data.value) {
        if (!isFinite(Number(v))) {
          ctx.addIssue({
            code: "custom",
            message: `value filter with dataType=NUMERIC requires each value to be a finite number (got "${v}")`,
          });
        }
      }
    } else if (dataType === "BOOLEAN") {
      for (const v of data.value) {
        if (v !== "true" && v !== "false") {
          ctx.addIssue({
            code: "custom",
            message: `value filter with dataType=BOOLEAN requires each value to be "true" or "false" (got "${v}")`,
          });
        }
      }
    }
  }

  if (
    (data.valueMin !== undefined || data.valueMax !== undefined) &&
    !(data.dataType?.length === 1 && data.dataType[0] === "NUMERIC")
  ) {
    ctx.addIssue({
      code: "custom",
      message:
        "valueMin and valueMax require dataType=NUMERIC as a single value",
    });
  }

  if (
    (data.observationId?.length ?? 0) > 0 &&
    (data.traceId?.length ?? 0) === 0
  ) {
    ctx.addIssue({
      code: "custom",
      message:
        "observationId filter requires traceId — observation IDs are scoped to a trace",
    });
  }

  const exclusiveEntityFilters = [
    data.traceId,
    data.sessionId,
    data.experimentId,
  ].filter((arr) => arr && arr.length > 0);
  if (exclusiveEntityFilters.length > 1) {
    ctx.addIssue({
      code: "custom",
      message:
        "At most one of traceId, sessionId, experimentId may be specified",
    });
  }
});

export const [listScoresTool, handleListScores] = defineTool({
  name: "listScores",
  description: [
    "Find scores in Langfuse.",
    "Not for totals: to count or aggregate scores (average score by name, score counts over time), use queryMetrics when this server lists it. It computes on the server in one call.",
    "Use this to review quality, evaluation, or feedback scores for traces, observations, sessions, and experiments (dataset runs).",
    "Each score carries a polymorphic value matching its dataType (number, boolean, or string) and a subject describing what it scores: { kind: trace | observation | session | experiment, id }.",
    "Results are paginated with an opaque cursor: pass meta.cursor from the previous response to fetch the next page; a response without meta.cursor is the last page.",
    "Filtering by trace user or trace tags is not supported. To find scores for a specific user, first resolve the user's trace IDs (e.g. via listObservations with userId), then filter scores by traceId.",
    "Score reads are eventually consistent: a score created with createScore may not appear in listScores immediately. If a newly created score is missing, wait briefly and retry.",
  ].join("\n"),
  action: "scores:read",
  accessAudit: { resourceType: "score", action: "list" },
  baseSchema: ListScoresBaseSchema,
  inputSchema: ListScoresInputSchema,
  handler: async (input, context, audit) => {
    return await runMcpTool({
      spanName: "mcp.scores.list",
      context,
      attributes: {
        "mcp.pagination_limit": input.limit,
      },
      fn: async (span) => {
        const dataAccessWindow = clampToDataAccessDays({
          plan: context.plan,
          fromTimestamp: input.fromTimestamp,
        });
        const result = await listScoresV3ForPublicApi(
          {
            projectId: context.projectId,
            limit: input.limit,
            cursor: input.cursor ? parseCursor(input.cursor) : undefined,
            // Always fetch every field group: subject feeds the url mapping below.
            fields: [...SCORE_FIELD_GROUPS_V3],
            id: input.scoreIds,
            name: input.name,
            source: input.source,
            dataType: input.dataType,
            environment: input.environment,
            configId: input.configId,
            queueId: input.queueId,
            authorUserId: input.authorUserId,
            value: input.value,
            valueMin: input.valueMin,
            valueMax: input.valueMax,
            traceId: input.traceId,
            sessionId: input.sessionId,
            observationId: input.observationId,
            experimentId: input.experimentId,
            fromTimestamp: dataAccessWindow.effectiveFromTimestamp,
            toTimestamp: input.toTimestamp
              ? new Date(input.toTimestamp)
              : undefined,
          },
          { clickhouseSettings: MCP_CLICKHOUSE_SETTINGS },
        );

        const data = result.data.map((score) => {
          const url = buildScoreSubjectUrl(context.projectId, score.subject);
          return url ? { ...score, url } : score;
        });
        span.setAttribute("mcp.result_count", data.length);
        audit.refs(scoreV3Refs(result.data));
        audit.count(result.data.length);

        return {
          data,
          meta: {
            limit: input.limit,
            ...(result.cursor ? { cursor: result.cursor } : {}),
          },
        };
      },
    });
  },
  annotations: { readOnlyHint: true },
});
