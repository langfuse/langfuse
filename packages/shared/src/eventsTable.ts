import type { UiColumnDefinition } from "./tableDefinitions/types";

/**
 * Maps the wire form of the events trace name (`eventsTraceNameOrEmpty`:
 * '' == no trace name) back to the null every JS-facing surface uses -
 * tRPC/UI, the public API, the eval stream, analytics integrations, and batch
 * export.
 *
 * Blob storage export deliberately does NOT use this: its published contract
 * types `trace_name` as a plain string
 * (https://langfuse.com/docs/api-and-data-platform/features/export-to-blob-storage#export-field-reference),
 * and its raw JSONL / Parquet paths never pass through JS, so normalizing only
 * the enriched path would make the three export formats disagree.
 */
export const normalizeEventsTraceName = (
  traceName: string | null | undefined,
): string | null => traceName || null;

export const isRootObservation = ({
  parentObservationId,
  isAppRoot,
}: {
  parentObservationId: string | null | undefined;
  isAppRoot: boolean | null | undefined;
}): boolean => !parentObservationId || isAppRoot === true;

const isCachedInputMetric = (key: string): boolean => {
  const normalizedKey = key.toLowerCase();
  return (
    normalizedKey.includes("cached") || normalizedKey.includes("cache_read")
  );
};

const findCachedInputMetric = (
  details?: Record<string, number> | null,
): number | undefined => {
  const values = Object.entries(details ?? {})
    .filter(([key]) => isCachedInputMetric(key))
    .map(([, value]) => Number(value));

  return values.length > 0
    ? values.reduce((sum, value) => sum + value, 0)
    : undefined;
};

export const getCachedInputMetric = (
  details?: Record<string, number> | null,
): number | undefined => findCachedInputMetric(details);

export const getCachedInputCost = (
  details?: Record<string, number> | null,
): number | undefined => findCachedInputMetric(details);

type MutableDeep<T> = T extends readonly (infer U)[]
  ? MutableDeep<U>[]
  : T extends object
    ? { -readonly [K in keyof T]: MutableDeep<T[K]> }
    : T;

// Column definitions for the ClickHouse events table
// Used for filtering, sorting, and mapping UI columns to ClickHouse columns
const eventsTableColsDefinition = [
  {
    name: "ID",
    id: "id",
    type: "stringOptions",
    options: [], // to be added at runtime
  },
  {
    name: "Trace ID",
    id: "traceId",
    type: "string",
  },
  {
    name: "Start Time",
    id: "startTime",
    type: "datetime",
  },
  {
    name: "End Time",
    id: "endTime",
    type: "datetime",
    nullable: true,
  },
  {
    name: "Name",
    id: "name",
    type: "stringOptions",
    options: [], // to be added at runtime
    nullable: true,
  },
  {
    name: "Type",
    id: "type",
    type: "stringOptions",
    options: [],
  },
  {
    name: "Environment",
    id: "environment",
    type: "stringOptions",
    options: [], // to be added at runtime
    nullable: true,
  },
  {
    name: "API Key",
    id: "ingestionApiKey",
    type: "stringOptions",
    options: [], // to be added at runtime
  },
  {
    name: "SDK Name",
    id: "ingestionSdkName",
    type: "stringOptions",
    options: [], // to be added at runtime
  },
  {
    name: "SDK Version",
    id: "ingestionSdkVersion",
    type: "stringOptions",
    options: [], // to be added at runtime
  },
  {
    name: "Ingestion Source",
    id: "ingestionSource",
    type: "stringOptions",
    options: [], // to be added at runtime
  },
  {
    name: "Version",
    id: "version",
    type: "string",
    nullable: true,
  },
  {
    name: "Release",
    id: "release",
    type: "string",
    nullable: true,
  },
  {
    name: "User ID",
    id: "userId",
    type: "string",
    nullable: true,
  },
  {
    name: "Session ID",
    id: "sessionId",
    type: "string",
    nullable: true,
  },
  {
    name: "Trace Name",
    id: "traceName",
    type: "stringOptions",
    options: [], // to be added at runtime
    nullable: true,
  },
  {
    name: "Status",
    id: "level",
    type: "stringOptions",
    options: [],
    aliases: ["Level"],
  },
  {
    name: "Status Message",
    id: "statusMessage",
    type: "string",
    nullable: true,
  },
  {
    name: "Prompt Name",
    id: "promptName",
    type: "stringOptions",
    options: [], // to be added at runtime
    nullable: true,
  },
  {
    name: "Prompt Version",
    id: "promptVersion",
    type: "number",
    step: 1,
    nullable: true,
  },
  {
    name: "Model ID",
    id: "modelId",
    type: "stringOptions",
    options: [], // to be added at runtime
    nullable: true,
  },
  {
    name: "Provided Model Name",
    id: "providedModelName",
    type: "stringOptions",
    options: [], // to be added at runtime
    nullable: true,
  },
  {
    name: "Cost ($)",
    id: "totalCost",
    type: "number",
    nullable: true,
  },
  {
    name: "Input Tokens",
    id: "inputTokens",
    type: "number",
    step: 1,
    nullable: true,
  },
  {
    name: "Cached Input Tokens",
    id: "cachedInputTokens",
    type: "number",
    step: 1,
    nullable: true,
  },
  {
    name: "Output Tokens",
    id: "outputTokens",
    type: "number",
    step: 1,
    nullable: true,
  },
  {
    name: "Total Tokens",
    id: "totalTokens",
    type: "number",
    step: 1,
    nullable: true,
  },
  {
    name: "Input Cost ($)",
    id: "inputCost",
    type: "number",
    nullable: true,
  },
  {
    name: "Cached Input Cost ($)",
    id: "cachedInputCost",
    type: "number",
    nullable: true,
  },
  {
    name: "Output Cost ($)",
    id: "outputCost",
    type: "number",
    nullable: true,
  },
  {
    name: "Latency (s)",
    id: "latency",
    type: "number",
    nullable: true,
  },
  {
    name: "Time To First Token (s)",
    id: "timeToFirstToken",
    type: "number",
    nullable: true,
  },
  {
    name: "Output tokens per second",
    id: "tokensPerSecond",
    type: "number",
    nullable: true,
    aliases: ["Tokens per second"],
  },
  {
    name: "Input",
    id: "input",
    type: "string",
    nullable: true,
  },
  {
    name: "Output",
    id: "output",
    type: "string",
    nullable: true,
  },
  {
    name: "Metadata",
    id: "metadata",
    type: "stringObject",
  },
  {
    name: "Evaluator ID",
    id: "evaluatorId",
    type: "stringOptions",
    options: [],
  },
  {
    name: "Rule ID",
    id: "ruleId",
    type: "stringOptions",
    options: [],
  },
  {
    name: "Trace Tags",
    id: "traceTags",
    type: "arrayOptions",
    options: [], // to be added at runtime
  },
  {
    name: "Scores (numeric)",
    id: "scores_avg",
    type: "numberObject",
  },
  {
    name: "Scores (categorical)",
    id: "score_categories",
    type: "categoryOptions",
    options: [], // to be added at runtime
    nullable: true,
  },
  {
    name: "Scores (boolean)",
    id: "score_booleans",
    type: "booleanObject",
    nullable: true,
  },
  {
    name: "Trace Scores (numeric)",
    id: "trace_scores_avg",
    type: "numberObject",
  },
  {
    name: "Trace Scores (categorical)",
    id: "trace_score_categories",
    type: "categoryOptions",
    options: [], // to be added at runtime
    nullable: true,
  },
  {
    name: "Trace Scores (boolean)",
    id: "trace_score_booleans",
    type: "booleanObject",
    nullable: true,
  },
  {
    name: "Comment Count",
    id: "commentCount",
    type: "number",
    step: 1,
  },
  {
    name: "Comment Content",
    id: "commentContent",
    type: "string",
  },
  {
    name: "Topics",
    id: "topics",
    type: "categoryOptions",
    options: [], // to be added at runtime
  },
  {
    name: "Has Parent Observation",
    id: "hasParentObservation",
    type: "boolean",
  },
  {
    name: "Is Root Observation",
    id: "isRootObservation",
    type: "boolean",
  },
  {
    name: "Has Input",
    id: "hasInput",
    type: "boolean",
  },
  {
    name: "Has Output",
    id: "hasOutput",
    type: "boolean",
  },
  {
    name: "Experiment Dataset ID",
    id: "experimentDatasetId",
    type: "stringOptions",
    options: [], // to be added at runtime
    nullable: true,
  },
  {
    name: "Experiment ID",
    id: "experimentId",
    type: "stringOptions",
    options: [], // to be added at runtime
    nullable: true,
  },
  {
    name: "Experiment Name",
    id: "experimentName",
    type: "stringOptions",
    options: [], // to be added at runtime
    nullable: true,
  },
  {
    name: "Loaded Skill Names",
    id: "skillsNamesLoaded",
    type: "arrayOptions",
    options: [],
  },
  {
    name: "Loaded Skill Versions",
    id: "skillsVersionsLoaded",
    type: "arrayOptions",
    options: [],
  },
  {
    name: "Available Skill Names",
    id: "skillNamesAvailable",
    type: "arrayOptions",
    options: [],
  },
  {
    name: "Available Skill Versions",
    id: "skillVersionsAvailable",
    type: "arrayOptions",
    options: [],
  },
  {
    name: "Available Tool Names",
    id: "toolNames",
    type: "arrayOptions",
    options: [],
    nullable: true,
  },
  {
    name: "Called Tool Names",
    id: "calledToolNames",
    type: "arrayOptions",
    options: [],
    nullable: true,
  },
  {
    name: "Available Tools",
    id: "toolDefinitions",
    type: "number",
    step: 1,
    nullable: true,
  },
  {
    name: "Tool Calls",
    id: "toolCalls",
    type: "number",
    step: 1,
    nullable: true,
  },
  {
    name: "Is Experiment Item Root Span",
    id: "isExperimentItemRootSpan",
    type: "boolean",
  },
] as const satisfies readonly UiColumnDefinition[];

// TODO: Remove MutableDeep once consumers accept readonly column definitions.
export const eventsTableCols =
  eventsTableColsDefinition as unknown as MutableDeep<
    typeof eventsTableColsDefinition
  > &
    UiColumnDefinition[];

type EventsTableColumnId = (typeof eventsTableColsDefinition)[number]["id"];

export type NumericEventsTableColumnId = Extract<
  (typeof eventsTableColsDefinition)[number],
  { type: "number" }
>["id"];

export const isNumericEventsTableColumnId = (
  column: EventsTableColumnId,
): column is NumericEventsTableColumnId =>
  eventsTableColsDefinition.some(
    (col) => col.id === column && col.type === "number",
  );

// Subset of columns that are allowed to be used as filters in the MCP observations API
// listObservations has explicit fromStartTime and toStartTime arguments to bound database scans.
// A startTime condition in its filter array would replace both bounds, bypassing the 14-day limit.
const OBSERVATION_MCP_ALLOWED_EVENTS_TABLE_FILTER_COLUMN_IDS = [
  "id",
  "traceId",
  "endTime",
  "name",
  "type",
  "environment",
  "version",
  "userId",
  "sessionId",
  "traceName",
  "level",
  "statusMessage",
  "promptName",
  "promptVersion",
  "modelId",
  "providedModelName",
  "totalCost",
  "inputTokens",
  "outputTokens",
  "totalTokens",
  "inputCost",
  "outputCost",
  "latency",
  "timeToFirstToken",
  "input",
  "output",
  "metadata",
  "traceTags",
  "isRootObservation",
  "hasParentObservation",
] as const satisfies readonly EventsTableColumnId[];

export type ObservationMcpAllowedEventsTableFilterColumn =
  (typeof OBSERVATION_MCP_ALLOWED_EVENTS_TABLE_FILTER_COLUMN_IDS)[number];

export const OBSERVATION_MCP_ALLOWED_EVENTS_TABLE_FILTER_COLUMNS: ReadonlySet<EventsTableColumnId> =
  new Set(OBSERVATION_MCP_ALLOWED_EVENTS_TABLE_FILTER_COLUMN_IDS);
