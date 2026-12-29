import { sumMapValuesWhereKeyContainsSql } from "../../utils/clickhouseMapSql";
import { z } from "zod";
import {
  type ViewVersion,
  type AstViewDeclaration,
  type ViewDeclarationType,
  type DimensionsDeclarationType,
  type SqlTextDimensionsDeclaration,
  type SqlTextViewDeclaration,
  type metricAggregations,
  type views,
  type viewsV2,
  SCORES_LISTABLE_COUNT_VIEW,
} from "./types";
import { InvalidRequestError } from "../../errors/InvalidRequestError";
import { LISTABLE_SCORE_TYPES } from "../../domain/scores";
import { EvalExecutionMetadataKey } from "../evals/evalExecutionMetadata";

/** numericMeasureTypes are the measure types whose values carry their own unit. */
const numericMeasureTypes = new Set(["integer", "decimal", "number"]);

/** The relations the v2 score views join, as their entries' `relationTable` names them. */
export const SCORE_V2_RELATIONS = {
  traces: "events_traces",
  observations: "events_observations",
} as const;

// The data model defines all available dimensions, measures, and the timeDimension for a given view.
// Only the v1 SQL-text views (`SqlTextViewDeclaration`) carry `sql` strings; every other view builds its SQL on the query AST: see ./AGENTS.md.
// Make sure to update web/src/features/dashboard/lib/dashboardUiTableToViewMapping.ts if you make changes

export const traceView = {
  name: "traces",
  description:
    "Traces represent a group of observations and typically represent a single request or operation.",
  dimensions: {
    id: {
      sql: "traces.id",
      alias: "id",
      type: "string",
      description: "Unique identifier of the trace.",
    },
    name: {
      sql: "traces.name",
      alias: "name",
      type: "string",
      description:
        "Name assigned to the trace (often the endpoint or operation).",
      // traces.name is a non-nullable String, so a missing name is ''.
      emptyEqualsNull: true,
    },
    tags: {
      sql: "traces.tags",
      alias: "tags",
      type: "string[]",
      description:
        "Tags as a set. Grouping by this keys on the full tag combination, not one series per tag. Use for filtering. To chart a few values side by side, add one series per value filtered by tags or metadata.",
    },
    userId: {
      sql: "traces.user_id",
      alias: "userId",
      type: "string",
      description: "Identifier of the user triggering the trace.",
      emptyEqualsNull: true,
    },
    sessionId: {
      sql: "traces.session_id",
      alias: "sessionId",
      type: "string",
      description: "Identifier of the session triggering the trace.",
      emptyEqualsNull: true,
    },
    release: {
      sql: "traces.release",
      alias: "release",
      type: "string",
      description: "Release version of the trace.",
      emptyEqualsNull: true,
    },
    version: {
      sql: "traces.version",
      alias: "version",
      type: "string",
      description: "Version of the trace.",
      emptyEqualsNull: true,
    },
    environment: {
      sql: "traces.environment",
      alias: "environment",
      type: "string",
      description: "Deployment environment (e.g., production, staging).",
    },
    timestampMonth: {
      sql: "formatDateTime(traces.timestamp, '%Y-%m')",
      alias: "timestampMonth",
      type: "string",
      description: "Month of the trace timestamp in YYYY-MM format.",
    },
  },
  measures: {
    count: {
      sql: "count(*)",
      alias: "count",
      type: "integer",
      description: "Total number of traces.",
      unit: "traces",
    },
    observationsCount: {
      sql: "uniq(observations.id)",
      alias: "observationsCount",
      type: "integer",
      relationTable: "observations",
      description: "Unique observations linked to the trace.",
      unit: "observations",
      defaultAggregation: "sum",
    },
    scoresCount: {
      sql: "uniq(scores.id)",
      alias: "scoresCount",
      type: "integer",
      relationTable: "scores",
      description: "Unique scores attached to the trace.",
      unit: "scores",
      defaultAggregation: "sum",
    },
    uniqueUserIds: {
      sql: "uniq(traces.user_id)",
      alias: "uniqueUserIds",
      type: "integer",
      description: "Count of unique userIds.",
      unit: "users",
    },
    uniqueSessionIds: {
      sql: "uniq(traces.session_id)",
      alias: "uniqueSessionIds",
      type: "integer",
      description: "Count of unique sessionIds.",
      unit: "sessions",
    },
    latency: {
      sql: "date_diff('millisecond', min(observations.start_time), max(observations.end_time))",
      alias: "latency",
      type: "integer",
      relationTable: "observations",
      description:
        "Elapsed time between the first and last observation inside the trace.",
      unit: "milliseconds",
      defaultAggregation: "avg",
    },
    totalTokens: {
      sql: "sumMap(observations.usage_details)['total']",
      alias: "totalTokens",
      type: "integer",
      relationTable: "observations",
      description: "Sum of tokens consumed by all observations in the trace.",
      unit: "tokens",
      defaultAggregation: "sum",
    },
    totalCost: {
      sql: "sum(observations.total_cost)",
      alias: "totalCost",
      type: "decimal",
      relationTable: "observations",
      description: "Total cost accumulated across observations in the trace.",
      unit: "USD",
      defaultAggregation: "sum",
    },
  },
  tableRelations: {
    observations: {
      name: "observations",
      joinConditionSql:
        "ON traces.id = observations.trace_id AND traces.project_id = observations.project_id",
      timeDimension: "start_time",
    },
    scores: {
      name: "scores",
      joinConditionSql:
        "ON traces.id = scores.trace_id AND traces.project_id = scores.project_id",
      timeDimension: "timestamp",
    },
  },
  segments: [],
  timeDimension: "timestamp" as const,
  baseCte: `traces FINAL`,
} satisfies SqlTextViewDeclaration;

export const eventsTracesView = {
  name: "events_traces",
  description:
    "Traces built from events table aggregation - mirrors v1 traces view with 100% API compatibility.",
  dimensions: {
    // This is an internal compatibility declaration for persisted v1 trace
    // widgets. Keep id/userId/sessionId cardinality metadata aligned with v1:
    // enabling V4 must not invalidate existing time-series breakdowns. New
    // traces widgets remain unavailable through the public V4 widget path. Do
    // not add highCardinality here: v1 does not set it for these dimensions.
    id: {
      alias: "id",
      type: "string",
      description: "Unique identifier of the trace.",
      // This is the GROUP BY identity column
    },
    name: {
      alias: "name",
      type: "string",
      description:
        "Name assigned to the trace (often the endpoint or operation).",
      aggregatedPerEntity: true,
    },
    tags: {
      alias: "tags",
      type: "string[]",
      description:
        "Tags as a set. Grouping by this keys on the full tag combination (union of all observations' tags), not one series per tag. Use for filtering. To chart a few values side by side, add one series per value filtered by tags or metadata.",
      aggregatedPerEntity: true,
    },
    userId: {
      alias: "userId",
      type: "string",
      description: "Identifier of the user triggering the trace.",
      aggregatedPerEntity: true,
    },
    sessionId: {
      alias: "sessionId",
      type: "string",
      description: "Identifier of the session triggering the trace.",
      aggregatedPerEntity: true,
    },
    release: {
      alias: "release",
      type: "string",
      description: "Release version of the trace.",
      aggregatedPerEntity: true,
    },
    version: {
      alias: "version",
      type: "string",
      description: "Version of the trace.",
      aggregatedPerEntity: true,
    },
    environment: {
      alias: "environment",
      type: "string",
      description: "Deployment environment (e.g., production, staging).",
      aggregatedPerEntity: true,
    },
    timestampMonth: {
      alias: "timestampMonth",
      type: "string",
      description: "Month of the trace timestamp in YYYY-MM format.",
      aggregatedPerEntity: true,
    },
  },
  measures: {
    count: {
      alias: "count",
      type: "integer",
      description: "Total number of traces.",
      unit: "traces",
    },
    observationsCount: {
      alias: "observationsCount",
      type: "integer",
      description: "Unique observations linked to the trace.",
      unit: "observations",
      defaultAggregation: "sum",
    },
    scoresCount: {
      alias: "scoresCount",
      type: "integer",
      relationTable: "scores",
      description: "Unique scores attached to the trace.",
      unit: "scores",
      defaultAggregation: "sum",
    },
    uniqueUserIds: {
      // Keep this numeric base aligned with v1: persisted widgets may use any
      // numeric aggregation. The count/uniq overrides below preserve distinct
      // identifier semantics over the denormalized events table.
      alias: "uniqueUserIds",
      type: "integer",
      description: "Count of unique userIds.",
      unit: "users",
      aggregationOverrides: {
        // Legacy widgets called this aggregation `count`, but its intended
        // result is distinct users. Remap only the generated query to `uniq`
        // while preserving the persisted aggregation and `count_*` alias.
        count: {
          reads: "latestNonEmpty" as const,
          type: "string",
          queryAggregation: "uniq",
        },
        uniq: {
          reads: "latestNonEmpty" as const,
          type: "string",
        },
      },
    },
    uniqueSessionIds: {
      alias: "uniqueSessionIds",
      type: "integer",
      description: "Count of unique sessionIds.",
      unit: "sessions",
      aggregationOverrides: {
        // See uniqueUserIds: keep the legacy `count` contract while executing
        // the aggregation with distinct-value semantics.
        count: {
          reads: "latestNonEmpty" as const,
          type: "string",
          queryAggregation: "uniq",
        },
        uniq: {
          reads: "latestNonEmpty" as const,
          type: "string",
        },
      },
    },
    latency: {
      alias: "latency",
      type: "integer",
      description:
        "Elapsed time between the first and last observation inside the trace.",
      unit: "milliseconds",
      defaultAggregation: "avg",
    },
    totalTokens: {
      alias: "totalTokens",
      type: "integer",
      description: "Sum of tokens consumed by all observations in the trace.",
      unit: "tokens",
      defaultAggregation: "sum",
    },
    totalCost: {
      alias: "totalCost",
      type: "decimal",
      description: "Total cost accumulated across observations in the trace.",
      unit: "USD",
      defaultAggregation: "sum",
    },
  },
  tableRelations: {
    scores: {
      name: "scores",
      joinConditionSql:
        "ON events_traces.trace_id = scores.trace_id AND events_traces.project_id = scores.project_id",
      timeDimension: "timestamp",
    },
  },
  segments: [],
  timeDimension: "start_time" as const,
  baseCte: `events_core events_traces`,
} satisfies AstViewDeclaration;

const evaluatorDimensions = {
  evaluatorId: {
    alias: "evaluatorId",
    type: "string",
    description:
      "Identifier of the evaluator, falling back to its legacy evaluation rule identifier.",
    highCardinality: true,
    uiHidden: true,
  },
  isEvaluatorTest: {
    alias: "isEvaluatorTest",
    type: "boolean",
    description: "Whether this row belongs to an evaluator test run.",
    uiHidden: true,
  },
};

export const observationsView = {
  name: "observations",
  description:
    "Observations represent individual requests or operations within a trace, such as Spans, Generations, Events, and agent-specific types like Agents and Tools.",
  dimensions: {
    id: {
      sql: "observations.id",
      alias: "id",
      type: "string",
      description: "Unique identifier for the observation.",
    },
    traceId: {
      sql: "observations.trace_id",
      alias: "traceId",
      type: "string",
      description: "Identifier linking the observation to its parent trace.",
    },
    traceName: {
      sql: "traces.name",
      alias: "traceName",
      type: "string",
      relationTable: "traces",
      description: "Name of the parent trace.",
      emptyEqualsNull: true,
    },
    environment: {
      sql: "observations.environment",
      alias: "environment",
      type: "string",
      description: "Deployment environment (e.g., production, staging).",
    },
    parentObservationId: {
      sql: "observations.parent_observation_id",
      alias: "parentObservationId",
      type: "string",
      description:
        "Identifier of the parent observation. Empty for the root span.",
    },
    type: {
      sql: "observations.type",
      alias: "type",
      type: "string",
      description:
        "Type of the observation, e.g. SPAN, GENERATION, EVENT, AGENT, TOOL, CHAIN, RETRIEVER, EVALUATOR, EMBEDDING, or GUARDRAIL.",
    },
    name: {
      sql: "observations.name",
      alias: "name",
      type: "string",
      description: "Name of the observation.",
      // observations.name is a non-nullable String, so a missing name is ''.
      emptyEqualsNull: true,
    },
    level: {
      sql: "observations.level",
      alias: "level",
      type: "string",
      description: "Logging level of the observation.",
    },
    version: {
      sql: "observations.version",
      alias: "version",
      type: "string",
      description: "Version of the observation.",
      emptyEqualsNull: true,
    },
    tags: {
      sql: "traces.tags",
      alias: "tags",
      type: "string[]",
      relationTable: "traces",
      description:
        "Tags as a set. Grouping by this keys on the parent trace's full tag combination, not one series per tag. Use for filtering. To chart a few values side by side, add one series per value filtered by tags or metadata.",
    },
    providedModelName: {
      sql: "observations.provided_model_name",
      alias: "providedModelName",
      type: "string",
      description: "Name of the model used for the observation.",
      emptyEqualsNull: true,
    },
    promptName: {
      sql: "observations.prompt_name",
      alias: "promptName",
      type: "string",
      description: "Name of the prompt used for the observation.",
    },
    promptVersion: {
      sql: "observations.prompt_version",
      alias: "promptVersion",
      type: "number",
      description: "Version of the prompt used for the observation.",
    },
    userId: {
      sql: "traces.user_id",
      alias: "userId",
      type: "string",
      relationTable: "traces",
      description: "Identifier of the user triggering the observation.",
      emptyEqualsNull: true,
    },
    sessionId: {
      sql: "traces.session_id",
      alias: "sessionId",
      type: "string",
      relationTable: "traces",
      description: "Identifier of the session triggering the observation.",
      emptyEqualsNull: true,
    },
    traceRelease: {
      sql: "traces.release",
      alias: "traceRelease",
      type: "string",
      relationTable: "traces",
      description: "Release version of the parent trace.",
      emptyEqualsNull: true,
    },
    traceVersion: {
      sql: "traces.version",
      alias: "traceVersion",
      type: "string",
      relationTable: "traces",
      description: "Version of the parent trace.",
      emptyEqualsNull: true,
    },
    startTimeMonth: {
      sql: "formatDateTime(observations.start_time, '%Y-%m')",
      alias: "startTimeMonth",
      type: "string",
      description: "Month of the observation start_time in YYYY-MM format.",
    },
    toolNames: {
      sql: "mapKeys(observations.tool_definitions)",
      alias: "toolNames",
      type: "arrayString",
      description: "Names of available tools defined for the observation.",
      explodeArray: true,
    },
    calledToolNames: {
      sql: "arrayDistinct(observations.tool_call_names)",
      alias: "calledToolNames",
      type: "arrayString",
      description: "Names of tools that were called by the observation.",
      explodeArray: true,
    },
  },
  measures: {
    count: {
      sql: "@@AGG@@(1)",
      aggs: { agg: "count" },
      alias: "count",
      type: "integer",
      description: "Total number of observations.",
      unit: "observations",
    },
    latency: {
      sql: "date_diff('millisecond', @@AGG1@@(observations.start_time), @@AGG1@@(observations.end_time))",
      aggs: { agg1: "any" },
      alias: "latency",
      type: "integer",
      description:
        "Latency of an individual observation (start time to end time).",
      unit: "milliseconds",
      defaultAggregation: "avg",
    },
    streamingLatency: {
      // Return NULL if `completion_start_time` is NULL to avoid misleading latency values
      sql: "if(isNull(@@AGG1@@(observations.completion_start_time)), CAST(NULL AS Nullable(Int64)), date_diff('millisecond', @@AGG1@@(observations.completion_start_time), @@AGG1@@(observations.end_time)))",
      aggs: { agg1: "any" },
      alias: "streamingLatency",
      type: "integer",
      description:
        "Latency of the generation step (completion start time to end time).",
      unit: "milliseconds",
      defaultAggregation: "avg",
    },
    inputTokens: {
      sql: sumMapValuesWhereKeyContainsSql("@@AGG1@@(usage_details)", "input"),
      aggs: { agg1: "any" },
      alias: "inputTokens",
      type: "integer",
      description: "Sum of input tokens consumed by the observation.",
      unit: "tokens",
      defaultAggregation: "sum",
    },
    outputTokens: {
      sql: sumMapValuesWhereKeyContainsSql("@@AGG1@@(usage_details)", "output"),
      aggs: { agg1: "any" },
      alias: "outputTokens",
      type: "integer",
      description: "Sum of output tokens produced by the observation.",
      unit: "tokens",
      defaultAggregation: "sum",
    },
    totalTokens: {
      sql: "@@AGG1@@(usage_details)['total']",
      aggs: { agg1: "sumMap" },
      alias: "totalTokens",
      type: "integer",
      description: "Sum of tokens consumed by the observation.",
      unit: "tokens",
      defaultAggregation: "sum",
    },
    // Tokens-per-second durations are milliseconds converted to seconds;
    // date_diff('second') counts crossed second boundaries and would drop or
    // distort sub-second generations. A zero or negative duration is NULL.
    inputTokensPerSecond: {
      sql: `${sumMapValuesWhereKeyContainsSql("@@AGG1@@(usage_details)", "input")} / (nullIf(greatest(date_diff('millisecond', @@AGG1@@(observations.start_time), @@AGG1@@(observations.end_time)), 0), 0) / 1000)`,
      aggs: { agg1: "any" },
      alias: "inputTokensPerSecond",
      type: "decimal",
      description:
        "Input tokens per second between observation start time and end time.",
      unit: "tokens/s",
      defaultAggregation: "avg",
    },
    outputTokensPerSecond: {
      sql: `${sumMapValuesWhereKeyContainsSql("@@AGG1@@(usage_details)", "output")} / (nullIf(greatest(date_diff('millisecond', @@AGG1@@(observations.completion_start_time), @@AGG1@@(observations.end_time)), 0), 0) / 1000)`,
      aggs: { agg1: "any" },
      alias: "outputTokensPerSecond",
      type: "decimal",
      description:
        "Average number of output tokens produced per second between completion start time and span end time.",
      unit: "tokens/s",
      defaultAggregation: "avg",
    },
    tokensPerSecond: {
      sql: "@@AGG1@@(usage_details)['total'] / (nullIf(greatest(date_diff('millisecond', @@AGG2@@(observations.start_time), @@AGG2@@(observations.end_time)), 0), 0) / 1000)",
      aggs: { agg1: "sumMap", agg2: "any" },
      alias: "tokensPerSecond",
      type: "decimal",
      description:
        "Total tokens (input + output) per second between observation start time and end time.",
      unit: "tokens/s",
      defaultAggregation: "avg",
    },
    inputCost: {
      sql: sumMapValuesWhereKeyContainsSql("@@AGG1@@(cost_details)", "input"),
      aggs: { agg1: "any" },
      alias: "inputCost",
      type: "decimal",
      description: "Sum of input cost incurred by the observation.",
      unit: "USD",
      defaultAggregation: "sum",
    },
    outputCost: {
      sql: sumMapValuesWhereKeyContainsSql("@@AGG1@@(cost_details)", "output"),
      aggs: { agg1: "any" },
      alias: "outputCost",
      type: "decimal",
      description: "Sum of output cost incurred by the observation.",
      unit: "USD",
      defaultAggregation: "sum",
    },
    totalCost: {
      sql: "@@AGG1@@(total_cost)",
      aggs: { agg1: "sum" },
      alias: "totalCost",
      type: "decimal",
      description: "Total cost incurred by the observation.",
      unit: "USD",
      defaultAggregation: "sum",
    },
    timeToFirstToken: {
      // Return NULL if `completion_start_time` is NULL to represent unknown TTFT
      sql: "if(isNull(@@AGG1@@(observations.completion_start_time)), CAST(NULL AS Nullable(Int64)), date_diff('millisecond', @@AGG1@@(observations.start_time), @@AGG1@@(observations.completion_start_time)))",
      aggs: { agg1: "any" },
      alias: "timeToFirstToken",
      type: "integer",
      description: "Time to first token for the observation.",
      unit: "milliseconds",
      defaultAggregation: "avg",
    },
    countScores: {
      sql: "uniq(scores.id)",
      alias: "countScores",
      type: "integer",
      relationTable: "scores",
      description: "Unique scores attached to the observation.",
      unit: "scores",
      defaultAggregation: "sum",
    },
    toolDefinitions: {
      sql: "nullIf(length(mapKeys(@@AGG1@@(tool_definitions))), 0)",
      aggs: { agg1: "any" },
      alias: "toolDefinitions",
      type: "integer",
      description: "Number of available tools per observation.",
      unit: "tools",
      defaultAggregation: "avg",
    },
    toolCalls: {
      sql: "nullIf(length(@@AGG1@@(tool_calls)), 0)",
      aggs: { agg1: "any" },
      alias: "toolCalls",
      type: "integer",
      description:
        "Number of tool calls made by the observation, including parallel calls. Use the Sum aggregation to get the total number of tool calls.",
      unit: "calls",
      defaultAggregation: "sum",
    },
    toolCallInvocations: {
      sql: "countEqual(@@AGG1@@(observations.tool_call_names), calledToolNames)",
      aggs: { agg1: "any" },
      alias: "toolCallInvocations",
      type: "integer",
      requiresDimension: "calledToolNames",
      description:
        "Number of individual tool-call invocations, counting repeated calls to the same tool within one observation. Automatically grouped by the Called Tool Names dimension. Use the Sum aggregation for totals and rankings.",
      unit: "calls",
      defaultAggregation: "sum",
    },
  },
  tableRelations: {
    traces: {
      name: "traces",
      joinConditionSql:
        "ON observations.trace_id = traces.id AND observations.project_id = traces.project_id",
      timeDimension: "timestamp",
    },
    scores: {
      name: "scores",
      joinConditionSql:
        "ON observations.id = scores.observation_id AND observations.project_id = scores.project_id",
      timeDimension: "timestamp",
    },
  },
  segments: [],
  timeDimension: "start_time" as const,
  baseCte: `observations FINAL`,
} satisfies SqlTextViewDeclaration;

const scoreBaseDimensions = {
  traceName: {
    sql: "traces.name",
    alias: "traceName",
    type: "string",
    relationTable: "traces",
    description: "Name of the parent trace.",
    emptyEqualsNull: true,
  },
  tags: {
    sql: "traces.tags",
    alias: "tags",
    type: "string[]",
    relationTable: "traces",
    description:
      "Tags as a set. Grouping by this keys on the parent trace's full tag combination, not one series per tag. Use for filtering. To chart a few values side by side, add one series per value filtered by tags or metadata.",
  },
  userId: {
    sql: "traces.user_id",
    alias: "userId",
    type: "string",
    relationTable: "traces",
    description: "Identifier of the user triggering the trace.",
    emptyEqualsNull: true,
  },
  sessionId: {
    sql: "traces.session_id",
    alias: "sessionId",
    type: "string",
    relationTable: "traces",
    description: "Identifier of the session triggering the trace.",
    emptyEqualsNull: true,
  },
  traceRelease: {
    sql: "traces.release",
    alias: "traceRelease",
    type: "string",
    relationTable: "traces",
    description: "Release version of the parent trace.",
    emptyEqualsNull: true,
  },
  traceVersion: {
    sql: "traces.version",
    alias: "traceVersion",
    type: "string",
    relationTable: "traces",
    description: "Version of the parent trace.",
    emptyEqualsNull: true,
  },
  observationName: {
    sql: "observations.name",
    alias: "observationName",
    type: "string",
    relationTable: "observations",
    description: "Name of the observation associated with the score.",
    // Same column as observations.name: a missing name is ''.
    emptyEqualsNull: true,
  },
  observationModelName: {
    sql: "observations.provided_model_name",
    alias: "observationModelName",
    type: "string",
    relationTable: "observations",
    description: "Name of the model used for the observation.",
  },
  observationPromptName: {
    sql: "observations.prompt_name",
    alias: "observationPromptName",
    type: "string",
    relationTable: "observations",
    description: "Name of the prompt used for the observation.",
  },
  observationPromptVersion: {
    sql: "observations.prompt_version",
    alias: "observationPromptVersion",
    type: "number",
    relationTable: "observations",
    description: "Version of the prompt used for the observation.",
  },
} satisfies SqlTextDimensionsDeclaration;

// v2 scores dimensions
const scoresV2BaseDimensions = {
  sessionId: {
    alias: "sessionId",
    type: "string",
    description: "Identifier of the session.",
    highCardinality: true,
  },
  // Run-level scores (dataset_run_id on scores table). Used by experiment
  // widgets via entityDimension + filters.
  datasetRunId: {
    alias: "datasetRunId",
    type: "string",
    description: "Identifier of the dataset run (experiment) for the score.",
    highCardinality: true,
    uiHidden: true,
  },
  // Trace attributes aggregated over the trace's spans (events_traces JOIN)
  traceName: {
    alias: "traceName",
    type: "string",
    relationTable: SCORE_V2_RELATIONS.traces,
    description: "Name of the parent trace.",
  },
  userId: {
    alias: "userId",
    type: "string",
    relationTable: SCORE_V2_RELATIONS.traces,
    description: "Identifier of the user.",
    highCardinality: true,
  },
  tags: {
    alias: "tags",
    type: "string[]",
    relationTable: SCORE_V2_RELATIONS.traces,
    description:
      "Tags as a set. Grouping by this keys on the parent trace's full tag combination (union of that trace's observation tags), not one series per tag. Use for filtering. To chart a few values side by side, add one series per value filtered by tags or metadata.",
  },
  traceRelease: {
    alias: "traceRelease",
    type: "string",
    relationTable: SCORE_V2_RELATIONS.traces,
    description: "Release version.",
  },
  traceVersion: {
    alias: "traceVersion",
    type: "string",
    relationTable: SCORE_V2_RELATIONS.traces,
    description: "Version of the parent trace.",
  },
  // Observation fields from events table (accessed via events_observations JOIN)
  observationName: {
    alias: "observationName",
    type: "string",
    relationTable: SCORE_V2_RELATIONS.observations,
    description: "Name of the observation associated with the score.",
  },
  observationModelName: {
    alias: "observationModelName",
    type: "string",
    relationTable: SCORE_V2_RELATIONS.observations,
    description: "Name of the model used for the observation.",
  },
  observationPromptName: {
    alias: "observationPromptName",
    type: "string",
    relationTable: SCORE_V2_RELATIONS.observations,
    description: "Name of the prompt used for the observation.",
  },
  observationPromptVersion: {
    alias: "observationPromptVersion",
    type: "number",
    relationTable: SCORE_V2_RELATIONS.observations,
    description: "Version of the prompt used for the observation.",
  },
  // Experiment fields for observation-attached scores. These stay hidden from
  // the custom dashboard builder for now and are used by internal experiment
  // widgets via entityDimension + filters.
  experimentName: {
    alias: "experimentName",
    type: "string",
    relationTable: SCORE_V2_RELATIONS.observations,
    description: "Name of the experiment associated with the score.",
    highCardinality: true,
    uiHidden: true,
  },
  experimentId: {
    alias: "experimentId",
    type: "string",
    relationTable: SCORE_V2_RELATIONS.observations,
    description: "ID of the experiment associated with the score.",
    highCardinality: true,
    uiHidden: true,
  },
} satisfies DimensionsDeclarationType;

/** The score views' base dimensions by version: v1 joins traces and observations, v2 reads the events-backed relations. */
const scoreBaseDimensionsByVersion = {
  v1: scoreBaseDimensions,
  v2: scoresV2BaseDimensions,
};

/**
 * `entry` by version: v1 with `sql`, the SQL text `buildSqlText` reads, and
 * v2, which compiles through the query AST, without it.
 */
const withSqlTextInV1 = <T extends object>(entry: T, sql: string) => ({
  v1: { ...entry, sql },
  v2: entry,
});

/** The dimensions every score view has, without SQL text; `isV2` marks the id columns high-cardinality. */
const scoreSpecificDimensionMeta = (isV2: boolean) => ({
  id: {
    alias: "id",
    type: "string",
    description: "Unique identifier of the score entry.",
    ...(isV2 && { highCardinality: true }),
  },
  environment: {
    alias: "environment",
    type: "string",
    description: "Deployment environment (e.g., production, staging).",
  },
  name: {
    alias: "name",
    type: "string",
    description: "Name of the score (e.g., accuracy, toxicity).",
  },
  evaluatorId: {
    alias: "evaluatorId",
    type: "string",
    description: "Identifier of the evaluator that produced the score.",
    highCardinality: true,
    uiHidden: true,
    // scores.evaluator_id is a non-nullable String, so a missing id is ''.
    emptyEqualsNull: true,
  },
  ruleId: {
    alias: "ruleId",
    type: "string",
    description:
      "Identifier of the evaluation rule, including legacy job configurations.",
    highCardinality: true,
    uiHidden: true,
  },
  isEvaluatorTest: {
    alias: "isEvaluatorTest",
    type: "boolean",
    description: "Whether this score belongs to an evaluator test run.",
    uiHidden: true,
  },
  source: {
    alias: "source",
    type: "string",
    description: "Origin of the score. Can be API, ANNOTATION, or EVAL.",
  },
  dataType: {
    alias: "dataType",
    type: "string",
    description:
      "Internal data type of the score (NUMERIC, BOOLEAN, CATEGORICAL).",
  },
  traceId: {
    alias: "traceId",
    type: "string",
    description: "Identifier of the parent trace.",
    ...(isV2 && { highCardinality: true }),
  },
  configId: {
    alias: "configId",
    type: "string",
    description: "Identifier of the config associated with the score.",
  },
  timestampMonth: {
    alias: "timestampMonth",
    type: "string",
    description: "Month of the score timestamp in YYYY-MM format.",
  },
  timestampDay: {
    alias: "timestampDay",
    type: "string",
    description: "Day of the score timestamp in YYYY-MM-DD format.",
  },
  observationId: {
    alias: "observationId",
    type: "string",
    description: "Identifier of the observation associated with the score.",
    ...(isV2 && { highCardinality: true }),
  },
});

/** The v1 score-specific dimensions: {@link scoreSpecificDimensionMeta} with each one's SQL text over the view's `tableAlias`. */
const sqlTextScoreSpecificDimensions = (tableAlias: string) => {
  const meta = scoreSpecificDimensionMeta(false);
  return {
    id: { ...meta.id, sql: `${tableAlias}.id` },
    environment: { ...meta.environment, sql: `${tableAlias}.environment` },
    name: { ...meta.name, sql: `${tableAlias}.name` },
    evaluatorId: { ...meta.evaluatorId, sql: `${tableAlias}.evaluator_id` },
    ruleId: { ...meta.ruleId, sql: `${tableAlias}.evaluation_rule_id` },
    isEvaluatorTest: {
      ...meta.isEvaluatorTest,
      sql: `toBool(${tableAlias}.metadata['${EvalExecutionMetadataKey.EVALUATOR_TEST}'] = 'true')`,
    },
    source: { ...meta.source, sql: `${tableAlias}.source` },
    dataType: { ...meta.dataType, sql: `${tableAlias}.data_type` },
    traceId: { ...meta.traceId, sql: `${tableAlias}.trace_id` },
    configId: { ...meta.configId, sql: `${tableAlias}.config_id` },
    timestampMonth: {
      ...meta.timestampMonth,
      sql: `formatDateTime(${tableAlias}.timestamp, '%Y-%m')`,
    },
    timestampDay: {
      ...meta.timestampDay,
      sql: `formatDateTime(${tableAlias}.timestamp, '%Y-%m-%d')`,
    },
    observationId: {
      ...meta.observationId,
      sql: `${tableAlias}.observation_id`,
    },
  } satisfies SqlTextDimensionsDeclaration;
};

/** The dimensions every score view has, by version, for the view over `tableAlias`. */
const scoreSpecificDimensionsByVersion = (tableAlias: string) => ({
  v1: sqlTextScoreSpecificDimensions(tableAlias),
  v2: scoreSpecificDimensionMeta(true),
});

/** The `count` measure of a score view, by version. */
const scoreCountMeasure = (description: string) =>
  withSqlTextInV1(
    {
      aggs: { agg1: "count" },
      alias: "count",
      type: "integer",
      description,
      unit: "scores",
    },
    "@@AGG1@@(1)",
  );

// Shared table relations factory
const createScoreTableRelations = (
  version: "v1" | "v2",
): Record<
  string,
  {
    name: string;
    joinConditionSql: string;
    timeDimension: string;
    useFinal?: boolean;
  }
> => {
  if (version === "v1") {
    return {
      traces: {
        name: "traces",
        joinConditionSql:
          "ON scores.trace_id = traces.id AND scores.project_id = traces.project_id",
        timeDimension: "timestamp",
      },
      observations: {
        name: "observations",
        joinConditionSql:
          "ON scores.observation_id = observations.id AND scores.project_id = observations.project_id",
        timeDimension: "start_time",
      },
    };
  }

  // The score views compile their joins on the query AST (scoresQuery.ts);
  // these strings only describe them.
  return {
    // Trace attributes are spread over spans in v4, so the join reads one
    // aggregated row per trace (see eventsTraceAttributes).
    [SCORE_V2_RELATIONS.traces]: {
      name: "events_core",
      joinConditionSql:
        "ON scores.trace_id = events_traces.id AND scores.project_id = events_traces.project_id",
      timeDimension: "start_time",
      useFinal: false,
    },
    [SCORE_V2_RELATIONS.observations]: {
      name: "events_core",
      joinConditionSql:
        "ON scores.project_id = events_observations.project_id AND scores.trace_id = events_observations.trace_id AND scores.observation_id = events_observations.span_id",
      timeDimension: "start_time",
      useFinal: false,
    },
  };
};

/** The numeric scores view for `version`; `Ver` keeps that version's base dimension names in the returned type. */
function scoresNumericViewBase<Ver extends ViewVersion>(version: Ver) {
  const baseDimensions = scoreBaseDimensionsByVersion[version];
  return {
    name: "scores_numeric",
    description:
      "Scores are flexible objects that are used for evaluations. This view contains numeric and boolean scores.",
    dimensions: {
      ...baseDimensions, // v1 keeps trace-JOIN dimensions
      ...scoreSpecificDimensionsByVersion("scores_numeric")[version],
      value: withSqlTextInV1(
        { alias: "value", type: "number", description: "Value of the score." },
        "scores_numeric.value",
      )[version],
    },
    measures: {
      count: scoreCountMeasure("Total number of scores.")[version],
      value: withSqlTextInV1(
        {
          aggs: { agg1: "any" },
          alias: "value",
          type: "number",
          description: "Value of the score.",
          defaultAggregation: "avg" as const,
        },
        "@@AGG1@@(value)",
      )[version],
    },
    tableRelations: createScoreTableRelations(version),
    segments: [
      {
        column: "data_type",
        // Positive allow-list: only NUMERIC and BOOLEAN count as numeric scores.
        // CATEGORICAL, TEXT, and CORRECTION are excluded.
        operator: "any of" as const,
        value: ["NUMERIC", "BOOLEAN"],
        type: "stringOptions" as const,
      },
    ], // Numeric
    timeDimension: "timestamp" as const,
    baseCte: `scores scores_numeric FINAL`,
  };
}

/** The categorical scores view for `version`; `Ver` keeps that version's base dimension names in the returned type. */
function scoresCategoricalViewBase<Ver extends ViewVersion>(version: Ver) {
  const baseDimensions = scoreBaseDimensionsByVersion[version];
  return {
    name: "scores_categorical",
    description:
      "Scores are flexible objects that are used for evaluations. This view contains categorical scores.",
    dimensions: {
      ...baseDimensions,
      ...scoreSpecificDimensionsByVersion("scores_categorical")[version],
      stringValue: withSqlTextInV1(
        {
          alias: "stringValue",
          type: "string",
          description: "Value of the score.",
          emptyEqualsNull: true,
        },
        "string_value",
      )[version],
    },
    measures: {
      count: scoreCountMeasure("Total number of scores.")[version],
    },
    tableRelations: createScoreTableRelations(version),
    segments: [
      {
        column: "data_type",
        operator: "=" as const,
        value: "CATEGORICAL",
        type: "string" as const,
      },
    ], // Categorical
    timeDimension: "timestamp" as const,
    baseCte: `scores scores_categorical FINAL`,
  };
}

/** The boolean scores view for `version`; `Ver` keeps that version's base dimension names in the returned type. */
function scoresBooleanViewBase<Ver extends ViewVersion>(version: Ver) {
  const baseDimensions = scoreBaseDimensionsByVersion[version];
  return {
    name: "scores_boolean",
    description:
      "Scores are flexible objects that are used for evaluations. This view contains boolean scores.",
    dimensions: {
      ...baseDimensions,
      ...scoreSpecificDimensionsByVersion("scores_boolean")[version],
      booleanValue: withSqlTextInV1(
        {
          alias: "booleanValue",
          type: "boolean",
          description: "Boolean value of the score.",
        },
        "toBool(scores_boolean.value)",
      )[version],
    },
    measures: {
      count: scoreCountMeasure("Total number of scores.")[version],
      value: withSqlTextInV1(
        {
          aggs: { agg1: "any" },
          alias: "value",
          type: "number",
          description:
            "Numeric 0/1 value of the score. Its average is the true-rate.",
          defaultAggregation: "avg" as const,
        },
        "@@AGG1@@(value)",
      )[version],
    },
    tableRelations: createScoreTableRelations(version),
    segments: [
      {
        column: "data_type",
        operator: "=" as const,
        value: "BOOLEAN",
        type: "string" as const,
      },
    ],
    timeDimension: "timestamp" as const,
    baseCte: `scores scores_boolean FINAL`,
  };
}

export const scoresNumericView = scoresNumericViewBase(
  "v1",
) satisfies SqlTextViewDeclaration;

export const scoresBooleanView = scoresBooleanViewBase(
  "v1",
) satisfies SqlTextViewDeclaration;

export const scoresCategoricalView = scoresCategoricalViewBase(
  "v1",
) satisfies SqlTextViewDeclaration;

// v2 Scores Views
export const scoresNumericViewV2 = scoresNumericViewBase(
  "v2",
) satisfies AstViewDeclaration;

export const scoresBooleanViewV2 = scoresBooleanViewBase(
  "v2",
) satisfies AstViewDeclaration;

export const scoresCategoricalViewV2 = scoresCategoricalViewBase(
  "v2",
) satisfies AstViewDeclaration;

/**
 * Count-only view scoped to every listable score type (see
 * `LISTABLE_SCORE_TYPES`), unlike `scores-numeric`/`scores-categorical`
 * which each cover only a subset. Powers `ScoresOutlierStrip`'s "Count"
 * mode; deliberately has no `value` measure, since categorical/text rows
 * carry no real numeric value — "Value" mode stays a separate query against
 * the unchanged `scores-numeric` view instead. `Ver` keeps that version's
 * base dimension names in the returned type.
 */
function scoresListableCountViewBase<Ver extends ViewVersion>(version: Ver) {
  const baseDimensions = scoreBaseDimensionsByVersion[version];
  return {
    name: "scores_listable_count",
    description:
      "Internal-only, count-only view scoping to every listable score type. Powers the scores overview strip's Count mode; not part of the public views enum.",
    dimensions: {
      ...baseDimensions,
      ...scoreSpecificDimensionsByVersion("scores_listable_count")[version],
    },
    measures: {
      count: scoreCountMeasure(
        "Total number of scores across every listable score type.",
      )[version],
    },
    tableRelations: createScoreTableRelations(version),
    segments: [
      {
        column: "data_type",
        operator: "any of" as const,
        value: [...LISTABLE_SCORE_TYPES],
        type: "stringOptions" as const,
      },
    ],
    timeDimension: "timestamp" as const,
    baseCte: `scores scores_listable_count FINAL`,
  };
}

export const scoresListableCountView = scoresListableCountViewBase(
  "v1",
) satisfies SqlTextViewDeclaration;
export const scoresListableCountViewV2 = scoresListableCountViewBase(
  "v2",
) satisfies AstViewDeclaration;

/**
 * Billable units from the append-only `billable_events` ledger, bucketed by
 * ingestion time. Deleting data or retention never lowers them. A unit counts
 * once per time bucket it appears in, estimated with `uniq` over
 * (event type, event id), so a trace whose spans arrive in several buckets
 * counts in each. Billing instead deduplicates each window against the 24
 * hours before it. The ledger is not backfilled, so it holds no usage from
 * before it started filling, and it stays empty in legacy v4 write mode.
 * The same declaration serves v1 and v2, since the ledger does not change
 * with the read path. The query AST builds its SQL from the server-only
 * `billableUnitsRegistry.ts`.
 */
export const billableUnitsView = {
  name: "billable_units",
  hasMetadata: false,
  description:
    "Billable units (traces, observations, scores and topic facet summaries) by ingestion time, from the append-only billing ledger. Deleting data does not lower them.",
  dimensions: {
    unitType: {
      alias: "unitType",
      type: "string",
      description:
        "Kind of billable unit: trace, observation, score or topic_facet_summary.",
    },
    environment: {
      alias: "environment",
      type: "string",
      description: "The environment the unit was ingested into.",
    },
  },
  measures: {
    count: {
      alias: "count",
      type: "string",
      description:
        "Distinct billable units, counted once per time bucket they appear in.",
      unit: "units",
      defaultAggregation: "count",
      // A unit gets a ledger row every time it is ingested, so `count` would
      // count rows. The override runs `count` as `uniq`, which the query
      // builder reads as `queryAggregation`, while the widget keeps its
      // `count` aggregation and `count_count` column.
      aggregationOverrides: {
        count: {
          type: "string",
          queryAggregation: "uniq",
        },
      },
    },
  },
  tableRelations: {},
  segments: [],
  timeDimension: "ingested_at" as const,
  baseCte: "billable_events billable_units",
} satisfies AstViewDeclaration;

/**
 * The columns a billable-units query can filter by: its dimensions and its
 * time dimension, so a `metadata` or `*Name` filter is rejected.
 * `server/billableUnitsRegistry.ts` lowers each.
 */
export const BILLABLE_UNITS_FILTER_COLUMNS = [
  "unitType",
  "environment",
  "ingested_at",
] as const;

// Events-Observations View - queries from events table instead of observations table
export const eventsObservationsView = {
  name: "events_observations",
  description:
    "Observations represent individual requests or operations within a trace, such as Spans, Generations, Events, and agent-specific types like Agents and Tools.",
  dimensions: {
    id: {
      alias: "id",
      type: "string",
      description: "Unique identifier for the observation.",
      highCardinality: true,
      uiHidden: true,
    },
    ...evaluatorDimensions,
    traceId: {
      alias: "traceId",
      type: "string",
      description: "Identifier linking the observation to its parent trace.",
      highCardinality: true,
      uiHidden: true,
    },
    environment: {
      alias: "environment",
      type: "string",
      description: "Deployment environment (e.g., production, staging).",
    },
    parentObservationId: {
      alias: "parentObservationId",
      type: "string",
      description:
        "Identifier of the parent observation. Empty for the root span.",
      highCardinality: true,
      uiHidden: true,
    },
    isRootObservation: {
      alias: "isRootObservation",
      type: "boolean",
      description:
        "Whether the observation is a semantic root, including app roots with an external parent.",
      uiHidden: true,
    },
    type: {
      alias: "type",
      type: "string",
      description:
        "Type of the observation, e.g. SPAN, GENERATION, EVENT, AGENT, TOOL, CHAIN, RETRIEVER, EVALUATOR, EMBEDDING, or GUARDRAIL.",
    },
    name: {
      alias: "name",
      type: "string",
      description: "Name of the observation.",
    },
    level: {
      alias: "level",
      type: "string",
      description: "Logging level of the observation.",
    },
    version: {
      alias: "version",
      type: "string",
      description: "Version of the observation.",
    },
    // Denormalized trace fields from events table
    userId: {
      alias: "userId",
      type: "string",
      description: "Identifier of the user triggering the observation.",
      highCardinality: true,
    },
    sessionId: {
      alias: "sessionId",
      type: "string",
      description: "Identifier of the session triggering the observation.",
      highCardinality: true,
    },
    aiGatewayKeyId: {
      alias: "aiGatewayKeyId",
      type: "string",
      description:
        "Identifier of the AI Gateway API key that produced the observation. Empty for traffic that did not pass through the gateway.",
      highCardinality: true,
      uiHidden: true,
    },
    aiGatewayKeyOwnerUserId: {
      alias: "aiGatewayKeyOwnerUserId",
      type: "string",
      description:
        "Identifier of the user an AI Gateway key is bound to. Empty for service keys and for traffic that did not pass through the gateway.",
      highCardinality: true,
      uiHidden: true,
    },
    aiGatewayGroupId: {
      alias: "aiGatewayGroupId",
      type: "arrayString",
      explodeArray: true,
      description:
        "Identifiers of the organization groups the AI Gateway key owner belonged to at request time.",
      highCardinality: true,
      uiHidden: true,
    },
    aiGatewayMcpServerName: {
      alias: "aiGatewayMcpServerName",
      type: "string",
      description:
        "Name of the AI Gateway MCP server that handled the observation. Empty for non-MCP traffic.",
      highCardinality: true,
      uiHidden: true,
    },
    tags: {
      alias: "tags",
      type: "string[]",
      description:
        "Tags as a set. Grouping by this keys on the observation's full tag combination, not one series per tag. Use for filtering. To chart a few values side by side, add one series per value filtered by tags or metadata.",
    },
    release: {
      alias: "release",
      type: "string",
      description: "Release version.",
    },
    // Backwards-compatible field definitions (for API parity with v1)
    traceName: {
      alias: "traceName",
      type: "string",
      description: "Name of the parent trace (backwards-compatible with v1).",
    },
    traceRelease: {
      alias: "traceRelease",
      type: "string",
      description:
        "Release version of the parent trace (backwards-compatible with v1, maps to denormalized release field).",
    },
    traceVersion: {
      alias: "traceVersion",
      type: "string",
      description:
        "Version of the parent trace (backwards-compatible with v1, maps to denormalized version field).",
    },
    providedModelName: {
      alias: "providedModelName",
      type: "string",
      description: "Name of the model used for the observation.",
    },
    promptName: {
      alias: "promptName",
      type: "string",
      description: "Name of the prompt used for the observation.",
    },
    promptVersion: {
      alias: "promptVersion",
      type: "number",
      description: "Version of the prompt used for the observation.",
    },
    startTimeMonth: {
      alias: "startTimeMonth",
      type: "string",
      description: "Month of the observation start_time in YYYY-MM format.",
    },
    skillNamesAvailable: {
      alias: "skillNamesAvailable",
      type: "arrayString",
      explodeArray: true,
      description: "Names of skills made available.",
    },
    skillsNamesLoaded: {
      alias: "skillsNamesLoaded",
      type: "arrayString",
      explodeArray: true,
      description: "Names of skills with loaded files.",
    },
    skillIdsAvailable: {
      alias: "skillIdsAvailable",
      type: "arrayString",
      explodeArray: true,
      uiHidden: true,
      description: "Langfuse IDs of skill versions made available.",
    },
    skillIdsLoaded: {
      alias: "skillIdsLoaded",
      type: "arrayString",
      explodeArray: true,
      uiHidden: true,
      description: "Langfuse IDs of skill versions with loaded files.",
    },
    loadedFilePaths: {
      alias: "loadedFilePaths",
      type: "arrayString",
      explodeArray: true,
      uiHidden: true,
      description: "Paths of loaded skill files.",
    },
    skillVersionsAvailable: {
      alias: "skillVersionsAvailable",
      type: "arrayString",
      explodeArray: true,
      description:
        "Versions of skills made available, as name@version (the bare name for a skill without a Langfuse version).",
    },
    skillFilesLoaded: {
      alias: "skillFilesLoaded",
      type: "arrayString",
      explodeArray: true,
      description: "Loaded skill files, as skillName/filePath.",
    },
    toolNames: {
      alias: "toolNames",
      type: "arrayString",
      description: "Names of available tools defined for the observation.",
      explodeArray: true,
    },
    calledToolNames: {
      alias: "calledToolNames",
      type: "arrayString",
      description: "Names of tools that were called by the observation.",
      explodeArray: true,
    },
    costType: {
      alias: "costType",
      type: "string",
      description:
        "Cost category key from cost_details map (e.g. 'input', 'output', 'total').",
      pairExpand: {
        valueAlias: "cost_value",
      },
    },
    usageType: {
      alias: "usageType",
      type: "string",
      description:
        "Token usage category key from usage_details map (e.g. 'input', 'output', 'total').",
      pairExpand: {
        valueAlias: "usage_value",
      },
    },
    // Experiment dimensions (v2 only - experiment data only exists in events table)
    experimentName: {
      alias: "experimentName",
      type: "string",
      description: "Name of the experiment this observation belongs to.",
      highCardinality: true,
    },
    experimentDatasetId: {
      alias: "experimentDatasetId",
      type: "string",
      description: "Dataset used in the experiment.",
      highCardinality: true,
    },
    experimentId: {
      alias: "experimentId",
      type: "string",
      description: "ID of the experiment this observation belongs to.",
      highCardinality: true,
      uiHidden: true, // Only available as filter, not as breakdown dimension
    },
  },
  measures: {
    count: {
      aggs: { agg: "count" },
      alias: "count",
      type: "integer",
      description: "Total number of observations.",
      unit: "observations",
    },
    traceId: {
      aggs: { agg: "any" },
      alias: "traceId",
      type: "string",
      description:
        "Trace identifier; apply uniq aggregation to count distinct traces.",
    },
    uniqueUserIds: {
      aggs: { agg: "any" },
      alias: "uniqueUserIds",
      type: "string",
      description:
        "User identifier; apply uniq aggregation to count distinct users.",
      unit: "users",
    },
    uniqueSessionIds: {
      aggs: { agg: "any" },
      alias: "uniqueSessionIds",
      type: "string",
      description:
        "Session identifier; apply uniq aggregation to count distinct sessions.",
      unit: "sessions",
    },
    latency: {
      aggs: { agg1: "any" },
      alias: "latency",
      type: "integer",
      description:
        "Latency of an individual observation (start time to end time).",
      unit: "milliseconds",
      defaultAggregation: "avg",
    },
    streamingLatency: {
      aggs: { agg1: "any" },
      alias: "streamingLatency",
      type: "integer",
      description:
        "Latency of the generation step (completion start time to end time).",
      unit: "milliseconds",
      defaultAggregation: "avg",
    },
    inputTokens: {
      aggs: { agg1: "any" },
      alias: "inputTokens",
      type: "integer",
      description: "Sum of input tokens consumed by the observation.",
      unit: "tokens",
      defaultAggregation: "sum",
    },
    outputTokens: {
      aggs: { agg1: "any" },
      alias: "outputTokens",
      type: "integer",
      description: "Sum of output tokens produced by the observation.",
      unit: "tokens",
      defaultAggregation: "sum",
    },
    totalTokens: {
      aggs: { agg1: "sumMap" },
      alias: "totalTokens",
      type: "integer",
      description: "Sum of tokens consumed by the observation.",
      unit: "tokens",
      defaultAggregation: "sum",
    },
    inputTokensPerSecond: {
      aggs: { agg1: "any" },
      alias: "inputTokensPerSecond",
      type: "decimal",
      description:
        "Input tokens per second between observation start time and end time.",
      unit: "tokens/s",
      defaultAggregation: "avg",
    },
    outputTokensPerSecond: {
      aggs: { agg1: "any" },
      alias: "outputTokensPerSecond",
      type: "decimal",
      description:
        "Average number of output tokens produced per second between completion start time and span end time.",
      unit: "tokens/s",
      defaultAggregation: "avg",
    },
    tokensPerSecond: {
      aggs: { agg1: "sumMap", agg2: "any" },
      alias: "tokensPerSecond",
      type: "decimal",
      description:
        "Total tokens (input + output) per second between observation start time and end time.",
      unit: "tokens/s",
      defaultAggregation: "avg",
    },
    inputCost: {
      aggs: { agg1: "any" },
      alias: "inputCost",
      type: "decimal",
      description: "Sum of input cost incurred by the observation.",
      unit: "USD",
      defaultAggregation: "sum",
    },
    outputCost: {
      aggs: { agg1: "any" },
      alias: "outputCost",
      type: "decimal",
      description: "Sum of output cost incurred by the observation.",
      unit: "USD",
      defaultAggregation: "sum",
    },
    totalCost: {
      aggs: { agg1: "sum" },
      alias: "totalCost",
      type: "decimal",
      description: "Total cost incurred by the observation.",
      unit: "USD",
      defaultAggregation: "sum",
    },
    timeToFirstToken: {
      aggs: { agg1: "any" },
      alias: "timeToFirstToken",
      type: "integer",
      description: "Time to first token for the observation.",
      unit: "milliseconds",
      defaultAggregation: "avg",
    },
    countScores: {
      alias: "countScores",
      type: "integer",
      relationTable: "scores",
      description: "Unique scores attached to the observation.",
      unit: "scores",
      defaultAggregation: "sum",
    },
    toolDefinitions: {
      aggs: { agg1: "any" },
      alias: "toolDefinitions",
      type: "integer",
      description: "Number of available tools per observation.",
      unit: "tools",
      defaultAggregation: "avg",
    },
    toolCalls: {
      aggs: { agg1: "any" },
      alias: "toolCalls",
      type: "integer",
      description:
        "Number of tool calls made by the observation, including parallel calls. Use the Sum aggregation to get the total number of tool calls.",
      unit: "calls",
      defaultAggregation: "sum",
    },
    toolCallInvocations: {
      aggs: { agg1: "any" },
      alias: "toolCallInvocations",
      type: "integer",
      requiresDimension: "calledToolNames",
      description:
        "Number of individual tool-call invocations, counting repeated calls to the same tool within one observation. Automatically grouped by the Called Tool Names dimension. Use the Sum aggregation for totals and rankings.",
      unit: "calls",
      defaultAggregation: "sum",
    },
    costByType: {
      alias: "costByType",
      type: "decimal",
      unit: "USD",
      defaultAggregation: "sum",
      requiresDimension: "costType",
      description:
        "Sum of cost per category. The costType dimension is auto-included to emit the ARRAY JOIN that brings cost_value into scope.",
    },
    usageByType: {
      alias: "usageByType",
      type: "integer",
      unit: "tokens",
      defaultAggregation: "sum",
      requiresDimension: "usageType",
      description:
        "Sum of token usage per category. The usageType dimension is auto-included to emit the ARRAY JOIN that brings usage_value into scope.",
    },
  },
  tableRelations: {
    // No traces relation - userId, sessionId, tags are denormalized on events table
    scores: {
      name: "scores",
      joinConditionSql:
        "ON events_observations.span_id = scores.observation_id AND events_observations.project_id = scores.project_id",
      timeDimension: "timestamp",
    },
  },
  segments: [],
  timeDimension: "start_time" as const,
  baseCte: "events_core events_observations", // No FINAL modifier needed for events_core table
} satisfies AstViewDeclaration;

// Define versioned structure type
// Both v1 and v2 have all views (traces, observations, and score views)
// v1 uses normalized tables (traces, observations), v2 uses events table
type VersionedViewDeclarations = {
  readonly [version in ViewVersion]: {
    readonly [K in z.infer<typeof views>]: ViewDeclarationType;
  };
};

// Versioned view declarations, with their literal field names
const declaredViews = {
  v1: {
    traces: traceView,
    observations: observationsView, // Old: observations table
    "scores-numeric": scoresNumericView,
    "scores-boolean": scoresBooleanView,
    "scores-categorical": scoresCategoricalView,
    "billable-units": billableUnitsView,
  },
  v2: {
    traces: eventsTracesView,
    observations: eventsObservationsView,
    "scores-numeric": scoresNumericViewV2,
    "scores-boolean": scoresBooleanViewV2,
    "scores-categorical": scoresCategoricalViewV2,
    "billable-units": billableUnitsView,
  },
} as const satisfies VersionedViewDeclarations;

/**
 * The view declarations by version, for readers that look a view or field up
 * by a run-time name. `TypedViewDeclarations` keeps their literal names.
 */
export const viewDeclarations: VersionedViewDeclarations = declaredViews;

// The internal view's declaration by version
const internalViewDeclarations = {
  v1: scoresListableCountView,
  v2: scoresListableCountViewV2,
} satisfies Record<ViewVersion, ViewDeclarationType>;

/**
 * Every view a dashboard query can name, the internal
 * `SCORES_LISTABLE_COUNT_VIEW` included, by version and view name, with the
 * literal dimension and measure names of its declaration. `TypedQuery`
 * and its field-name types derive from it.
 */
export type TypedViewDeclarations = {
  [Ver in ViewVersion]: (typeof declaredViews)[Ver] & {
    [SCORES_LISTABLE_COUNT_VIEW]: (typeof internalViewDeclarations)[Ver];
  };
};

export function getViewDeclaration(
  // Widened (not just `z.infer<typeof views>`) so the handful of
  // server-only callers that know about `SCORES_LISTABLE_COUNT_VIEW` can
  // resolve it too, without adding it to the public `views` enum.
  viewName: z.infer<typeof views> | typeof SCORES_LISTABLE_COUNT_VIEW,
  version: ViewVersion = "v1",
): ViewDeclarationType {
  if (viewName === SCORES_LISTABLE_COUNT_VIEW) {
    return internalViewDeclarations[version];
  }

  const versionViews = viewDeclarations[version];

  // TypeScript knows the exact shape of each version now
  if (!(viewName in versionViews)) {
    const supportedViews = Object.keys(versionViews).join(", ");
    throw new InvalidRequestError(
      `View '${viewName}' is not supported in version '${version}'. ` +
        `Supported views for ${version}: ${supportedViews}`,
    );
  }

  return versionViews[viewName as keyof typeof versionViews];
}

/** viewHasMetadata reports whether the view has a keyed `metadata` map to filter on. */
export const viewHasMetadata = (view: ViewDeclarationType): boolean =>
  view.hasMetadata !== false;

/** isNumericMetadataFilter reports whether the filter compares metadata values as numbers. */
export const isNumericMetadataFilter = (filter: {
  column: string;
  type?: string;
}): boolean => filter.column === "metadata" && filter.type === "numberObject";

/**
 * Check whether a widget's selected fields require v2 view declarations.
 * Returns true if any dimension or measure only exists in the v2 declaration
 * for the given view (e.g. pairExpand dimensions, requiresDimension measures),
 * or if a filter compares metadata as a number, which only v2 lowers.
 */
export function requiresV2(params: {
  view: string;
  dimensions: { field: string }[];
  measures: { measure: string }[];
  filters?: { column: string; type?: string }[];
}): boolean {
  const v1View =
    viewDeclarations.v1[params.view as keyof (typeof viewDeclarations)["v1"]];
  const v2View =
    viewDeclarations.v2[params.view as keyof (typeof viewDeclarations)["v2"]];
  if (!v1View || !v2View) return false;

  const v2OnlyDims = Object.keys(v2View.dimensions).filter(
    (k) => !(k in v1View.dimensions),
  );
  const v2OnlyMeasures = Object.keys(v2View.measures).filter(
    (k) => !(k in v1View.measures),
  );

  return (
    params.dimensions.some((d) => v2OnlyDims.includes(d.field)) ||
    params.measures.some((m) => v2OnlyMeasures.includes(m.measure)) ||
    (params.filters ?? []).some(
      (f) => v2OnlyDims.includes(f.column) || isNumericMetadataFilter(f),
    )
  );
}

/**
 * Returns the declared unit for a measure in a given view/version, or undefined
 * if the view or measure is not found. Use this to drive display formatting
 * (e.g. unit === "milliseconds" → convert to seconds before rendering).
 */
function getMeasureUnit(
  viewName: string,
  measureName: string,
  version: ViewVersion = "v1",
): string | undefined {
  const versionViews = viewDeclarations[version];
  const view = versionViews[viewName as keyof typeof versionViews];
  return view?.measures[measureName]?.unit;
}

/**
 * Returns the unit of the value produced by `aggregation(measure)`. Falls back
 * to the measure's declared unit when the aggregation preserves it; returns
 * "integer" for `count` and `uniq` since those discard the source unit and
 * yield a dimensionless count.
 */
export function getResultUnit(
  viewName: string,
  measureName: string,
  aggregation: string | undefined,
  version: ViewVersion = "v1",
): string | undefined {
  if (aggregation === "count" || aggregation === "uniq") return "integer";
  return getMeasureUnit(viewName, measureName, version);
}

/** getMetricUnit returns the declared unit of a v2 metric's value, using the view's row unit for any count. */
export function getMetricUnit(
  view: z.infer<typeof viewsV2>,
  metric: {
    measure: string;
    aggregation: z.infer<typeof metricAggregations>;
  },
): string | undefined {
  const measures = viewDeclarations.v2[view].measures;
  const definition = measures[metric.measure];
  const isNumeric = numericMeasureTypes.has(definition?.type ?? "");
  if (metric.aggregation === "count") return measures.count?.unit;
  if (metric.aggregation === "uniq" && isNumeric) return undefined;
  return definition?.unit;
}

const measureNamesSet = new Set<string>();
for (const versionViews of Object.values(viewDeclarations)) {
  for (const view of Object.values(versionViews)) {
    Object.keys(view.measures).forEach((m) => measureNamesSet.add(m));
  }
}
const measureNames = Array.from(measureNamesSet).sort() as [
  string,
  ...string[],
];
export const measures = z.enum(measureNames);
