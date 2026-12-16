// This structure is maintained to relate the frontend table definitions with the clickhouse table definitions.
// The frontend only sends the column names to the backend. This needs to be changed in the future to send column IDs.
// Each native row is derived from the field's events predicate lowering, so filters, ordering and the
// predicate read one definition per field.

import type {
  UiColumnMapping,
  UiColumnMappings,
} from "../../tableDefinitions/types";
import {
  EVENTS_FIELD_LOWERINGS,
  eventsLoweringSql,
  type EventsScalarFieldId,
} from "../repositories/events-predicate-fields";

/** A column spelling as the UI sends it; `uiTableId` defaults to the field id. */
type EventsColumnSpelling = {
  uiTableName: string;
  uiTableId?: string;
  aliases?: readonly string[];
};

/**
 * UI column name per lowered field. Further spellings are legacy columns with
 * their own id, kept because saved filters and views still send them.
 */
const EVENTS_COLUMN_SPELLINGS = {
  environment: [
    { uiTableName: "Environment" },
    { uiTableName: "Trace Environment", uiTableId: "traceEnvironment" },
  ],
  ingestionApiKey: "API Key",
  ingestionSdkName: "SDK Name",
  ingestionSdkVersion: "SDK Version",
  ingestionSource: "Ingestion Source",
  instrumentationScope: "Instrumentation Scope",
  type: "Type",
  id: "ID",
  name: "Name",
  traceId: "Trace ID",
  startTime: "Start Time",
  endTime: "End Time",
  timeToFirstToken: "Time To First Token (s)",
  latency: "Latency (s)",
  tokensPerSecond: [
    { uiTableName: "Output tokens per second", aliases: ["Tokens per second"] },
  ],
  inputCost: "Input Cost ($)",
  cachedInputCost: "Cached Input Cost ($)",
  outputCost: "Output Cost ($)",
  totalCost: "Total Cost ($)",
  level: [{ uiTableName: "Status", aliases: ["Level"] }],
  statusMessage: "Status Message",
  providedModelName: [
    { uiTableName: "Model", uiTableId: "model" },
    { uiTableName: "Provided Model Name" },
  ],
  modelId: "Model ID",
  inputTokens: "Input Tokens",
  cachedInputTokens: "Cached Input Tokens",
  outputTokens: "Output Tokens",
  totalTokens: [
    { uiTableName: "Total Tokens" },
    { uiTableName: "Tokens", uiTableId: "tokens" },
  ],
  evaluatorId: "Evaluator ID",
  ruleId: "Rule ID",
  version: "Version",
  release: "Release",
  promptName: "Prompt Name",
  promptVersion: "Prompt Version",
  input: "Input",
  output: "Output",
  sessionId: "Session ID",
  traceName: "Trace Name",
  userId: "User ID",
  traceTags: [
    { uiTableName: "Trace Tags" },
    { uiTableName: "Tags", uiTableId: "tags" },
  ],
  hasParentObservation: "Has Parent Observation",
  isRootObservation: "Is Root Observation",
  hasInput: "Has Input",
  hasOutput: "Has Output",
  parentObservationId: "Parent Observation ID",
  experimentDatasetId: "Experiment Dataset ID",
  experimentId: "Experiment ID",
  experimentName: "Experiment Name",
  isExperimentItemRootSpan: "Is Experiment Item Root Span",
  toolDefinitions: "Available Tools",
  toolCalls: "Tool Calls",
  skillsNamesLoaded: "Loaded Skill Names",
  skillsVersionsLoaded: "Loaded Skill Versions",
  skillFilesLoaded: "Loaded Skill Files",
  skillNamesAvailable: "Available Skill Names",
  skillVersionsAvailable: "Available Skill Versions",
  skillNames: "Skill Names",
  skillVersions: "Skill Versions",
  toolNames: "Tool Names",
  calledToolNames: "Called Tool Names",
} satisfies Record<
  EventsScalarFieldId,
  string | readonly EventsColumnSpelling[]
>;

/**
 * One column mapping per spelling of a field, with SQL, number bind type and
 * empty-equals-null taken from the field's lowering.
 */
const eventsFieldColumns = (
  fieldId: EventsScalarFieldId,
  spellings: string | readonly EventsColumnSpelling[],
): UiColumnMapping[] => {
  const lowering = EVENTS_FIELD_LOWERINGS[fieldId];
  return (
    typeof spellings === "string" ? [{ uiTableName: spellings }] : spellings
  ).map((spelling) => ({
    uiTableName: spelling.uiTableName,
    uiTableId: spelling.uiTableId ?? fieldId,
    eventsFieldId: fieldId,
    ...(spelling.aliases ? { aliases: spelling.aliases } : {}),
    clickhouseTableName: "events_proto",
    clickhouseSelect: eventsLoweringSql(lowering),
    ...("numberBindType" in lowering
      ? { clickhouseTypeOverwrite: lowering.numberBindType }
      : {}),
    ...("emptyEqualsNull" in lowering
      ? { emptyEqualsNull: lowering.emptyEqualsNull }
      : {}),
  }));
};

export const eventsTableNativeUiColumnDefinitions: UiColumnMappings = [
  ...Object.entries(EVENTS_COLUMN_SPELLINGS).flatMap(([fieldId, spellings]) =>
    // `Object.entries` keys are `string`; passing one is TS2345.
    eventsFieldColumns(fieldId as EventsScalarFieldId, spellings),
  ),
  {
    uiTableName: "Metadata",
    uiTableId: "metadata",
    clickhouseTableName: "events_proto",
    clickhouseSelect: "metadata",
    queryPrefix: "e",
  },
];

/** Alias of the trace score aggregate join in the events row selection. */
export const TRACE_SCORES_JOIN_ALIAS = "ts";

export const eventsTableUiColumnDefinitions: UiColumnMappings = [
  ...eventsTableNativeUiColumnDefinitions,
  // Scores column duplicated to allow renaming column name. Will be removed once session storage cache is outdated
  // Column names are cached in user sessions - changing them breaks existing filters
  {
    uiTableName: "Scores",
    uiTableId: "scores",
    clickhouseTableName: "scores",
    clickhouseSelect: "s.scores_avg",
  },
  {
    uiTableName: "Scores (numeric)",
    uiTableId: "scores_avg",
    clickhouseTableName: "scores",
    clickhouseSelect: "s.scores_avg",
  },
  {
    uiTableName: "Scores (categorical)",
    uiTableId: "score_categories",
    clickhouseTableName: "scores",
    clickhouseSelect: "s.score_categories",
  },
  {
    uiTableName: "Scores (boolean)",
    uiTableId: "score_booleans",
    clickhouseTableName: "scores",
    clickhouseSelect: "s.score_booleans",
  },
  {
    uiTableName: "Trace Scores (numeric)",
    uiTableId: "trace_scores_avg",
    clickhouseTableName: "scores",
    clickhouseSelect: `${TRACE_SCORES_JOIN_ALIAS}.scores_avg`,
  },
  {
    uiTableName: "Trace Scores (categorical)",
    uiTableId: "trace_score_categories",
    clickhouseTableName: "scores",
    clickhouseSelect: `${TRACE_SCORES_JOIN_ALIAS}.score_categories`,
  },
  {
    uiTableName: "Trace Scores (boolean)",
    uiTableId: "trace_score_booleans",
    clickhouseTableName: "scores",
    clickhouseSelect: `${TRACE_SCORES_JOIN_ALIAS}.score_booleans`,
  },
  {
    uiTableName: "Comment Count",
    uiTableId: "commentCount",
    clickhouseTableName: "comments",
    clickhouseSelect: "", // handled by comment filter helpers
  },
  {
    uiTableName: "Comment Content",
    uiTableId: "commentContent",
    clickhouseTableName: "comments",
    clickhouseSelect: "", // handled by comment filter helpers
  },
];
