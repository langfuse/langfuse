/**
 * Server half of the events predicate source (`eventsPredicateSource` in
 * `src/query-ast/sources.ts` is the semantic half): for each field id, the
 * typed expression a condition compares, the facts its conditions compile
 * from. Which events table a condition reads is the routing pass's verdict
 * on the compiled query, not a fact here. Every column is qualified `e.`, so
 * a same-named SELECT alias cannot capture it. `eventsTableUiColumnDefinitions`
 * renders its column SQL from these expressions; the row-selection goldens
 * (`events.golden.test.ts`) pin that SQL with a filter per column kind, and
 * `events-predicate.golden.test.ts` checks the condition wiring against
 * `FilterList` per field, condition type and operator.
 */
import {
  expressionBuilder,
  type Expression,
  type ExpressionBuilder,
  type SqlBool,
} from "kysely";

import type { AI_GATEWAY_GROUP_METADATA_PREFIX } from "../../features/ai-gateway/constants";
import type { EventsPredicateFieldId } from "../../query-ast/sources";
import { renderClickhouseExpression } from "../query-ast/compile";
import type { ClickHouseDatabase } from "../query-ast/schema";
import { tokenCountFilterClickhouseType } from "../tableMappings/tokenCountFilterType";
import {
  arrayConcat,
  arrayLength,
  arrayMap,
  arraySum,
  concat,
  dateDiff,
  greatest,
  ifElse,
  literal,
  mapExists,
  mapFilter,
  mapKeys,
  mapValue,
  mapValues,
  nullIf,
  positionCaseInsensitive,
  sumMapValuesWhereKeyContains,
  toStringValue,
  tupleElement,
} from "../query-ast/extensions";
import {
  eventsIsRootObservation,
  eventsTraceName,
  secondsSinceStart,
  type EventsExpressionBuilder,
} from "./events-selects";

/** Facts every field compared through one expression carries. */
type ScalarFacts = {
  /** Bind type of a `number` condition's value; `Decimal128(12)` if unset. */
  numberBindType?: string;
  /** `''` and NULL count as one value. */
  emptyEqualsNull?: true;
};

/** Index facts of a string column. */
type StringIndexFacts = {
  /**
   * `events_full` keeps an ngram skip index on `lower(<col>)`, so string and
   * option conditions add a `lower(...)` conjunct it can prune with.
   */
  ngramIndexed?: true;
  /**
   * `events_full` keeps a text index on `lower(<col>)`: `=` adds a token
   * conjunct for it, and `matches` searches it.
   */
  textIndexed?: true;
};

/** A field's value, built with the expression builder `B` of the calling query. */
type Lowered<T, B> = (eb: B) => Expression<T>;

type EventsDb = { e: ClickHouseDatabase["events"] };

/**
 * A field compared through one expression, kinded by its value so each
 * condition type reads the value type it needs: `string` and
 * `nullableString` take string conditions, `array` array conditions, every
 * kind option, number, date, boolean and `null` conditions. Only `string`
 * carries index facts, which read its non-null value. A `null` condition
 * reads `''` as missing on `string` and `emptyEqualsNull` fields, and
 * compares with NULL alone on the others.
 *
 * `B` is the expression builder the value is built with: an events read's
 * `EventsExpressionBuilder` by default, or the builder of another host query
 * (the dashboard score views read `scores` and joined relations). With the
 * default, `(eb) => eb.ref("e.name")` type-checks and
 * `(eb) => eb.ref("scores.name")` does not.
 */
/** Facts for an array lowering that matches prefixed keys directly on a column (e.g. `metadata_names`). */
type ArrayLoweringFacts<B> = {
  /**
   * Prepended to each filter value when comparing against `value`. Inlined
   * into the SQL text with `literal`, so its type names the constants it may hold.
   */
  valuePrefix?: typeof AI_GATEWAY_GROUP_METADATA_PREFIX;
  /** Additional predicate required for a match (e.g. `service_name = 'langfuse-ai-gateway'`). */
  guard?: (eb: B) => Expression<SqlBool>;
};

export type ScalarFieldLowering<B = EventsExpressionBuilder> =
  | (ScalarFacts &
      StringIndexFacts & { kind: "string"; value: Lowered<string, B> })
  | KindedLowering<"nullableString", B>
  | (KindedLowering<"array", B> & ArrayLoweringFacts<B>)
  | KindedLowering<"scalar", B>;

/** Value type of each kind without index facts. */
type ValueOfKind = {
  nullableString: string | null;
  // Elements may be NULL: tuple fields of `Array(Tuple(…))` columns can be
  // `Nullable(String)`.
  array: Array<string | null>;
  scalar: unknown;
};

/**
 * A lowering of kind `K` whose value, built with builder `B`, has
 * {@link ValueOfKind}`[K]`: `KindedLowering<"array", B>` takes an
 * `Array(String)` value, not a scalar one.
 */
type KindedLowering<K extends keyof ValueOfKind, B> = ScalarFacts & {
  kind: K;
  value: Lowered<ValueOfKind[K], B>;
};

/** The keyed metadata field, stored as `e.metadata_names` / `e.metadata_values`. */
type MetadataFieldLowering = { kind: "metadata" };

/**
 * What a field lowers to in a host query that reads events as `e`: a
 * value, or the metadata arrays. Hosts that declare their own lowerings (the
 * dashboard events views) take this type.
 */
export type EventsFieldLowering = ScalarFieldLowering | MetadataFieldLowering;

/** Builds the per-event condition of a trace-level field over events as `shared_ev`. */
type TraceEventsExpressionBuilder = ExpressionBuilder<
  { shared_ev: ClickHouseDatabase["events"] },
  "shared_ev"
>;

/**
 * A trace-level boolean field: an event matches `= true` when its trace has
 * an event that satisfies `event`, and `= false` when it has none. `event`
 * supplies only that condition; the subquery and its `start_time` bound are
 * the lowering's.
 */
export type TraceMembershipFieldLowering = {
  kind: "traceMembership";
  event: (eb: TraceEventsExpressionBuilder) => Expression<SqlBool>;
};

/** A lowering of {@link EVENTS_FIELD_LOWERINGS}. */
export type EventsPredicateFieldLowering =
  | EventsFieldLowering
  | TraceMembershipFieldLowering;

/**
 * A keyed metadata field stored as one `Map(String, String)` column, e.g.
 * `scores.metadata`; `map` builds the column with the host builder `B`.
 */
type MapMetadataFieldLowering<B> = {
  kind: "mapMetadata";
  map: Lowered<Record<string, string>, B>;
};

/**
 * What `lowerFieldCondition` takes from any host query: a value lowering, or
 * a metadata map. Events reads keep their metadata arrays apart
 * ({@link EventsFieldLowering}).
 */
export type FieldLowering<B> =
  | ScalarFieldLowering<B>
  | MapMetadataFieldLowering<B>;

const TOKEN_COUNT_BIND_TYPE = tokenCountFilterClickhouseType;
// Seconds: Decimal64(12) overflows past ~40 minutes.
const SECONDS_BIND_TYPE = "Decimal64(3)";

const text = (
  value: Lowered<string, EventsExpressionBuilder>,
  opts: ScalarFacts & StringIndexFacts = {},
): ScalarFieldLowering => ({ kind: "string", value, ...opts });

const lowering =
  <K extends keyof ValueOfKind>(kind: K) =>
  (
    value: Lowered<ValueOfKind[K], EventsExpressionBuilder>,
    opts: ScalarFacts = {},
  ): KindedLowering<K, EventsExpressionBuilder> => ({ kind, value, ...opts });

const nullableText = lowering("nullableString");
const array = lowering("array");
const scalar = lowering("scalar");

/** `if(mapExists((k, v) -> (k = 'total'), map), map['total'], NULL)` */
const totalOf = (
  eb: EventsExpressionBuilder,
  map: Expression<Record<string, number>>,
) =>
  ifElse(
    mapExists((key) => eb.parens(key, "=", literal("total")), map),
    mapValue(map, literal("total")),
    literal(null),
  );

/**
 * A usage or cost key that counts LLM prompt-cache reads
 * (`input_cached_tokens`, `cache_read_input_tokens`), as
 * `cachedInputMetricSql` in `eventsTable.ts` matches it:
 * `positionCaseInsensitive(k, 'cached') > 0 OR … 'cache_read' …`, in parens.
 */
const isCachedInputKey = (
  eb: EventsExpressionBuilder,
  key: Expression<string>,
): Expression<SqlBool> =>
  eb.or([
    eb(positionCaseInsensitive(key, literal("cached")), ">", literal(0)),
    eb(positionCaseInsensitive(key, literal("cache_read")), ">", literal(0)),
  ]);

/**
 * The sum of `map`'s cached-input entries, NULL when it has none:
 * `if(mapExists((k, v) -> <cached k>, map), arraySum(mapValues(mapFilter(x -> <cached x.1>, map))), NULL)`.
 */
const cachedInputOf = (
  eb: EventsExpressionBuilder,
  map: Expression<Record<string, number>>,
) =>
  ifElse(
    mapExists((key) => isCachedInputKey(eb, key), map),
    arraySum(
      mapValues(
        mapFilter(
          (entry) => isCachedInputKey(eb, tupleElement(entry, "1")),
          map,
        ),
      ),
    ),
    literal(null),
  );

/** `arrayMap(skill -> concat(skill.skillName, '@', toString(skill.skillVersion)), skills)` */
const skillVersions = (skills: Expression<unknown[]>) =>
  arrayMap(
    (skill) =>
      concat(
        tupleElement(skill, "skillName"),
        literal("@"),
        toStringValue(tupleElement(skill, "skillVersion")),
      ),
    [skills],
    { params: ["skill"] },
  );

/** `e.<skills>.skillName` */
const skillNames = (
  eb: EventsExpressionBuilder,
  skills: "e.skills_resource_loaded" | "e.skills_available",
) => tupleElement<string[]>(eb.ref(skills), "skillName");

/**
 * Fields of `eventsPredicateSource` without a lowering: score, comment and
 * topic conditions need a join, aggregation or subquery the host query owns,
 * which a WHERE-only condition cannot express. An id the source lacks fails
 * `tsc`.
 */
const EVENTS_FIELD_IDS_WITHOUT_LOWERING = [
  "scores_avg",
  "score_categories",
  "score_booleans",
  "trace_scores_avg",
  "trace_score_categories",
  "trace_score_booleans",
  "commentCount",
  "commentContent",
  "topics",
] as const satisfies readonly EventsPredicateFieldId[];

type EventsFieldIdWithoutLowering =
  (typeof EVENTS_FIELD_IDS_WITHOUT_LOWERING)[number];

/** A field of `eventsPredicateSource` that {@link EVENTS_FIELD_LOWERINGS} lowers. */
type EventsLoweredFieldId = Exclude<
  EventsPredicateFieldId,
  EventsFieldIdWithoutLowering
>;

/**
 * A lowered field compared through one expression: all but `metadata` and
 * the trace-level `traceIsPublic`.
 */
export type EventsScalarFieldId = Exclude<
  EventsLoweredFieldId,
  "metadata" | "traceIsPublic"
>;

/**
 * Lowering per field id of `eventsPredicateSource`. A source field missing
 * here, or a key the source lacks, fails `tsc`; a field the predicate cannot
 * lower goes in {@link EVENTS_FIELD_IDS_WITHOUT_LOWERING}.
 */
export const EVENTS_FIELD_LOWERINGS = {
  id: text((eb) => eb.ref("e.span_id")),
  traceId: text((eb) => eb.ref("e.trace_id")),
  startTime: scalar((eb) => eb.ref("e.start_time")),
  endTime: scalar((eb) => eb.ref("e.end_time")),
  name: text((eb) => eb.ref("e.name"), { ngramIndexed: true }),
  type: text((eb) => eb.ref("e.type")),
  environment: text((eb) => eb.ref("e.environment")),
  ingestionApiKey: text((eb) => eb.ref("e.ingestion_api_key")),
  ingestionSdkName: text((eb) => eb.ref("e.ingestion_sdk_name")),
  ingestionSdkVersion: text((eb) => eb.ref("e.ingestion_sdk_version")),
  ingestionSource: text((eb) => eb.ref("e.source")),
  version: text((eb) => eb.ref("e.version")),
  release: text((eb) => eb.ref("e.release"), { emptyEqualsNull: true }),
  userId: text((eb) => eb.ref("e.user_id"), { ngramIndexed: true }),
  sessionId: text((eb) => eb.ref("e.session_id"), { ngramIndexed: true }),
  traceName: nullableText((eb) => eventsTraceName(eb)),
  level: text((eb) => eb.ref("e.level")),
  statusMessage: text((eb) => eb.ref("e.status_message")),
  promptName: text((eb) => eb.ref("e.prompt_name")),
  promptVersion: scalar((eb) => eb.ref("e.prompt_version")),
  modelId: text((eb) => eb.ref("e.model_id")),
  providedModelName: text((eb) => eb.ref("e.provided_model_name")),
  totalCost: scalar((eb) => totalOf(eb, eb.ref("e.cost_details"))),
  inputTokens: scalar(
    (eb) =>
      sumMapValuesWhereKeyContains(eb.ref("e.usage_details"), literal("input")),
    { numberBindType: TOKEN_COUNT_BIND_TYPE },
  ),
  cachedInputTokens: scalar(
    (eb) => cachedInputOf(eb, eb.ref("e.usage_details")),
    { numberBindType: TOKEN_COUNT_BIND_TYPE },
  ),
  outputTokens: scalar(
    (eb) =>
      sumMapValuesWhereKeyContains(
        eb.ref("e.usage_details"),
        literal("output"),
      ),
    { numberBindType: TOKEN_COUNT_BIND_TYPE },
  ),
  totalTokens: scalar((eb) => totalOf(eb, eb.ref("e.usage_details")), {
    numberBindType: TOKEN_COUNT_BIND_TYPE,
  }),
  inputCost: scalar((eb) =>
    sumMapValuesWhereKeyContains(eb.ref("e.cost_details"), literal("input")),
  ),
  cachedInputCost: scalar((eb) => cachedInputOf(eb, eb.ref("e.cost_details"))),
  outputCost: scalar((eb) =>
    sumMapValuesWhereKeyContains(eb.ref("e.cost_details"), literal("output")),
  ),
  latency: scalar((eb) => secondsSinceStart(eb, "e.end_time"), {
    numberBindType: SECONDS_BIND_TYPE,
  }),
  timeToFirstToken: scalar(
    (eb) => secondsSinceStart(eb, "e.completion_start_time"),
    { numberBindType: SECONDS_BIND_TYPE },
  ),
  // Output tokens per second; NULL when the duration is zero or negative.
  tokensPerSecond: scalar((eb) =>
    eb.parens(
      sumMapValuesWhereKeyContains(
        eb.ref("e.usage_details"),
        literal("output"),
      ),
      "/",
      eb.parens(
        nullIf(
          greatest(
            dateDiff(
              "millisecond",
              eb.ref("e.start_time"),
              eb.ref("e.end_time"),
            ),
            literal(0),
          ),
          literal(0),
        ),
        "/",
        literal(1000),
      ),
    ),
  ),
  input: text((eb) => eb.ref("e.input"), { textIndexed: true }),
  output: text((eb) => eb.ref("e.output"), { textIndexed: true }),
  metadata: { kind: "metadata" },
  evaluatorId: text((eb) => eb.ref("e.evaluator_id")),
  ruleId: text((eb) => eb.ref("e.evaluation_rule_id")),
  traceTags: array((eb) => eb.ref("e.tags")),
  hasParentObservation: scalar((eb) =>
    eb("e.parent_span_id", "!=", literal("")),
  ),
  isRootObservation: scalar((eb) => eventsIsRootObservation(eb)),
  // `!= ''` reads the same on the truncated copy, so routing keeps these on
  // events_core.
  hasInput: scalar((eb) => eb("e.input", "!=", literal(""))),
  hasOutput: scalar((eb) => eb("e.output", "!=", literal(""))),
  experimentDatasetId: text((eb) => eb.ref("e.experiment_dataset_id")),
  experimentId: text((eb) => eb.ref("e.experiment_id"), {
    emptyEqualsNull: true,
  }),
  experimentName: text((eb) => eb.ref("e.experiment_name")),
  skillsNamesLoaded: array((eb) => skillNames(eb, "e.skills_resource_loaded")),
  skillsVersionsLoaded: array((eb) =>
    skillVersions(eb.ref("e.skills_resource_loaded")),
  ),
  skillNamesAvailable: array((eb) => skillNames(eb, "e.skills_available")),
  skillVersionsAvailable: array((eb) =>
    skillVersions(eb.ref("e.skills_available")),
  ),
  skillNames: array((eb) =>
    arrayConcat(
      skillNames(eb, "e.skills_resource_loaded"),
      skillNames(eb, "e.skills_available"),
    ),
  ),
  skillVersions: array((eb) =>
    arrayConcat(
      skillVersions(eb.ref("e.skills_resource_loaded")),
      skillVersions(eb.ref("e.skills_available")),
    ),
  ),
  // Paired with the skill version id, so a match stays within one loaded
  // resource.
  skillFilesLoaded: array((eb) =>
    arrayMap(
      (skill) =>
        concat(
          tupleElement(skill, "langfuseSkillId"),
          literal("/"),
          tupleElement(skill, "filePath"),
        ),
      [eb.ref("e.skills_resource_loaded")],
      { params: ["skill"] },
    ),
  ),
  parentObservationId: text((eb) => eb.ref("e.parent_span_id"), {
    emptyEqualsNull: true,
  }),
  toolNames: array((eb) => mapKeys(eb.ref("e.tool_definitions"))),
  calledToolNames: array((eb) => eb.ref("e.tool_call_names")),
  toolDefinitions: scalar((eb) =>
    arrayLength(mapKeys(eb.ref("e.tool_definitions"))),
  ),
  toolCalls: scalar((eb) => arrayLength(eb.ref("e.tool_calls"))),
  isExperimentItemRootSpan: scalar((eb) =>
    eb("e.experiment_item_root_span_id", "=", eb.ref("e.span_id")),
  ),
  // A trace is shared via a public link when any of its events is public.
  traceIsPublic: {
    kind: "traceMembership",
    event: (eb) => eb("shared_ev.public", "=", literal(true)),
  },
} satisfies Record<EventsScalarFieldId, ScalarFieldLowering> & {
  metadata: MetadataFieldLowering;
  traceIsPublic: TraceMembershipFieldLowering;
};

/**
 * Lowering of field `id`, or `undefined` for an id without one: score,
 * comment, topic and unknown ids, `Object.prototype` names included. For
 * untyped ids; with an {@link EventsScalarFieldId}, index
 * {@link EVENTS_FIELD_LOWERINGS} directly.
 */
export function eventsFieldLowering(
  id: string,
): EventsPredicateFieldLowering | undefined {
  return Object.hasOwn(EVENTS_FIELD_LOWERINGS, id)
    ? // `Object.hasOwn` doesn't narrow `id`; a `string` index is TS7053.
      EVENTS_FIELD_LOWERINGS[id as EventsLoweredFieldId]
    : undefined;
}

/**
 * SQL text of a lowering's expression, for the raw-SQL column mappings:
 * `e.span_id` for the `id` field.
 */
export function eventsLoweringSql(lowering: ScalarFieldLowering): string {
  return renderClickhouseExpression(
    lowering.value(expressionBuilder<EventsDb, "e">()),
  );
}
