import { filterOperators, FTS_MATCH_OPERATOR } from "../interfaces/filters";
import type { TracingSearchType } from "../interfaces/search";
import type { ColumnDefinition } from "../tableDefinitions/types";
import type { ConditionType, PredicateOperator } from "./predicate";

/**
 * Semantic half of the source registry: what a predicate over a source may
 * reference. The SQL lowering per field lives server-side.
 */

/** The column type a field shares with the table definitions, e.g. `stringObject` for metadata. */
export type PredicateSourceFieldType = ColumnDefinition["type"];

/** One filterable field of a source, as conditions reference it by `id`. */
export type PredicateSourceField = {
  /** Canonical spelling, written to `field.id` of a condition. */
  id: string;
  /** Display name in filter UIs; also accepted as a spelling. */
  label: string;
  /** Legacy column spellings that still resolve to this field. */
  aliases: readonly string[];
  type: PredicateSourceFieldType;
  /** Condition variants accepted on this field, each with its operators. */
  operators: Partial<Record<ConditionType, readonly PredicateOperator[]>>;
  /** A row can match several values, e.g. one per comment. */
  multiValued?: boolean;
};

/**
 * A queryable table (e.g. `events`) as predicates see it: which fields a
 * condition may name and which columns free-text search covers. A predicate
 * is validated and analyzed against one source.
 */
export type PredicateSource = {
  /** e.g. `events`. */
  id: string;
  /** A condition naming a field outside this list is not analyzed. */
  fields: readonly PredicateSourceField[];
  /** Physical columns matched by free-text search, per scope. */
  searchScopes: Record<TracingSearchType, readonly string[]>;
};

// Condition types a field of each column type accepts. Option-like columns
// also take `stringOptions`, so "any of" works on every one of them.
const CONDITION_TYPES_BY_FIELD_TYPE: Record<
  PredicateSourceFieldType,
  readonly ConditionType[]
> = {
  string: ["string", "stringOptions"],
  stringOptions: ["string", "stringOptions"],
  arrayOptions: ["arrayOptions", "stringOptions"],
  categoryOptions: ["categoryOptions", "stringOptions"],
  datetime: ["datetime"],
  number: ["number"],
  boolean: ["boolean"],
  stringObject: ["stringObject"],
  numberObject: ["numberObject"],
  booleanObject: ["booleanObject"],
  null: [],
  positionInTrace: [],
};

/** A source field; its literal `id` type feeds `EventsPredicateFieldId`. */
const field = <Id extends string>(
  id: Id,
  label: string,
  type: PredicateSourceFieldType,
  opts: {
    aliases?: readonly string[];
    matches?: boolean;
    multiValued?: boolean;
    /** Also accepts numeric comparisons on a key (`numberObject`). */
    numericKeys?: boolean;
  } = {},
): PredicateSourceField & { id: Id } => ({
  id,
  label,
  aliases: opts.aliases ?? [],
  type,
  ...(opts.multiValued ? { multiValued: true } : {}),
  operators: Object.fromEntries(
    [
      ...CONDITION_TYPES_BY_FIELD_TYPE[type],
      ...(opts.numericKeys ? (["numberObject"] as const) : []),
    ].map((conditionType) => [
      conditionType,
      opts.matches &&
      (conditionType === "string" || conditionType === "stringObject")
        ? [...filterOperators[conditionType], FTS_MATCH_OPERATOR]
        : filterOperators[conditionType],
    ]),
  ),
});

export const eventsPredicateSource = {
  id: "events",
  fields: [
    field("id", "ID", "stringOptions"),
    field("traceId", "Trace ID", "string"),
    field("startTime", "Start Time", "datetime"),
    field("endTime", "End Time", "datetime"),
    field("name", "Name", "stringOptions"),
    field("type", "Type", "stringOptions"),
    field("environment", "Environment", "stringOptions", {
      aliases: ["traceEnvironment", "Trace Environment"],
    }),
    field("ingestionApiKey", "API Key", "stringOptions"),
    field("ingestionSdkName", "SDK Name", "stringOptions"),
    field("ingestionSdkVersion", "SDK Version", "stringOptions"),
    field("ingestionSource", "Ingestion Source", "stringOptions"),
    field("version", "Version", "string"),
    field("release", "Release", "string"),
    field("userId", "User ID", "string"),
    field("sessionId", "Session ID", "string"),
    field("traceName", "Trace Name", "stringOptions"),
    field("level", "Status", "stringOptions", { aliases: ["Level"] }),
    field("statusMessage", "Status Message", "string"),
    field("promptName", "Prompt Name", "stringOptions"),
    field("promptVersion", "Prompt Version", "number"),
    field("modelId", "Model ID", "stringOptions"),
    field("providedModelName", "Provided Model Name", "stringOptions", {
      aliases: ["model", "Model"],
    }),
    field("totalCost", "Cost ($)", "number", {
      aliases: ["Total Cost ($)"],
    }),
    field("inputTokens", "Input Tokens", "number"),
    field("cachedInputTokens", "Cached Input Tokens", "number"),
    field("outputTokens", "Output Tokens", "number"),
    field("totalTokens", "Total Tokens", "number", {
      aliases: ["tokens", "Tokens"],
    }),
    field("inputCost", "Input Cost ($)", "number"),
    field("cachedInputCost", "Cached Input Cost ($)", "number"),
    field("outputCost", "Output Cost ($)", "number"),
    field("latency", "Latency (s)", "number"),
    field("timeToFirstToken", "Time To First Token (s)", "number"),
    field("tokensPerSecond", "Output tokens per second", "number", {
      aliases: ["Tokens per second"],
    }),
    field("input", "Input", "string", { matches: true }),
    field("output", "Output", "string", { matches: true }),
    field("metadata", "Metadata", "stringObject", {
      matches: true,
      numericKeys: true,
    }),
    field("evaluatorId", "Evaluator ID", "stringOptions"),
    field("ruleId", "Rule ID", "stringOptions"),
    field("traceTags", "Trace Tags", "arrayOptions", {
      aliases: ["tags", "Tags"],
    }),
    field("scores_avg", "Scores (numeric)", "numberObject"),
    field("score_categories", "Scores (categorical)", "categoryOptions"),
    field("score_booleans", "Scores (boolean)", "booleanObject"),
    field("trace_scores_avg", "Trace Scores (numeric)", "numberObject"),
    field(
      "trace_score_categories",
      "Trace Scores (categorical)",
      "categoryOptions",
    ),
    field("trace_score_booleans", "Trace Scores (boolean)", "booleanObject"),
    field("commentCount", "Comment Count", "number"),
    field("commentContent", "Comment Content", "string", {
      multiValued: true,
    }),
    // No events lowering: topic filters become trace id subqueries in the host query.
    field("topics", "Topics", "categoryOptions"),
    field("hasParentObservation", "Has Parent Observation", "boolean"),
    field("isRootObservation", "Is Root Observation", "boolean"),
    field("hasInput", "Has Input", "boolean"),
    field("hasOutput", "Has Output", "boolean"),
    field("experimentDatasetId", "Experiment Dataset ID", "stringOptions"),
    field("experimentId", "Experiment ID", "stringOptions"),
    field("experimentName", "Experiment Name", "stringOptions"),
    field("skillsNamesLoaded", "Loaded Skill Names", "arrayOptions"),
    field("skillsVersionsLoaded", "Loaded Skill Versions", "arrayOptions"),
    field("skillNamesAvailable", "Available Skill Names", "arrayOptions"),
    field("skillVersionsAvailable", "Available Skill Versions", "arrayOptions"),
    field("toolNames", "Available Tool Names", "arrayOptions", {
      aliases: ["Tool Names"],
    }),
    field("calledToolNames", "Called Tool Names", "arrayOptions"),
    field("toolDefinitions", "Available Tools", "number"),
    field("toolCalls", "Tool Calls", "number"),
    field(
      "isExperimentItemRootSpan",
      "Is Experiment Item Root Span",
      "boolean",
    ),
    // No filter UI offers these; app code sends them (eval remapping, the
    // skill pages).
    field("parentObservationId", "Parent Observation ID", "string"),
    field("skillFilesLoaded", "Loaded Skill Files", "arrayOptions"),
    field("skillNames", "Skill Names", "arrayOptions"),
    field("skillVersions", "Skill Versions", "arrayOptions"),
    // Public API only: true when any event of the trace is public. No filter
    // UI offers it, since it lifts the API's data access window.
    field("traceIsPublic", "Trace Is Public", "boolean"),
  ],
  searchScopes: {
    id: ["span_id", "name", "trace_name", "user_id", "session_id", "trace_id"],
    content: ["input", "output"],
    input: ["input"],
    output: ["output"],
  },
} satisfies PredicateSource;

/** Id of a field of {@link eventsPredicateSource}, e.g. `traceName`. */
export type EventsPredicateFieldId =
  (typeof eventsPredicateSource)["fields"][number]["id"];

/** Resolves a column spelling (id, label, or legacy alias) to its field. */
export const resolvePredicateSourceField = (
  source: PredicateSource,
  column: string,
): PredicateSourceField | undefined =>
  source.fields.find((f) => f.id === column) ??
  source.fields.find((f) => f.label === column || f.aliases.includes(column));
