/**
 * The score aggregates an events query joins, as CTE bodies, with that
 * level's scores grouped into arrays:
 *
 * - `observationScoresAggregate`: one row per observation;
 * - `traceScoresAggregate`: one row per trace.
 *
 * It owns the row types and the entry encodings, which the score filters
 * (`events-score-predicate.ts`) bind through. Callers write the `.with(…)`
 * and the joins, whose keys differ per query. Not for the v3 and experiment
 * score aggregates: other tuple shapes, raw SQL (`query-fragments.ts`).
 */
import {
  type Expression,
  type ExpressionBuilder,
  type QueryCreator,
} from "kysely";
import {
  concat,
  groupArrayIf,
  groupUniqArray,
  groupUniqArrayIf,
  interval,
  type IntervalValue,
  literal,
  lowerUTF8,
  minusInterval,
  notEmpty,
  tuple,
  typedValue,
  dedup,
  withoutDedup,
} from "../query-ast/extensions";
import { SKIP_SCORES_DEDUP_REASON } from "../clickhouse/queryOptions";
import type { ClickHouseDatabase } from "../query-ast/schema";
import {
  OBSERVATIONS_TO_TRACE_INTERVAL_DAYS,
  SCORE_TO_TRACE_OBSERVATIONS_INTERVAL_HOURS,
} from "./constants";

declare const scoreEntryEncoding: unique symbol;

/**
 * A `score_booleans` element, `'<name>:true|false'`. Only
 * {@link scoreBooleanEntry} (SQL) and {@link scoreBooleanEntryParam} (bind)
 * produce one, so a plain `concat(…)` in the producer does not type-check,
 * nor does a plain `typedValue<string>(…)` in a filter's `has`, `hasAny` or
 * `hasAll` with the branded column as the first argument. With the column
 * second (`hasAny(list, column)`) a plain list still compiles, and
 * `typedValue<ScoreBooleanEntry>` outside this module can still forge one.
 */
export type ScoreBooleanEntry = string & {
  readonly [scoreEntryEncoding]: "boolean";
};

/**
 * A `score_categories` element, `'<name>:<value>'`, produced by
 * {@link scoreCategoryEntry} (SQL) and {@link scoreCategoryEntriesParam}
 * (bind) only; see {@link ScoreBooleanEntry}.
 */
export type ScoreCategoryEntry = string & {
  readonly [scoreEntryEncoding]: "category";
};

/**
 * The score arrays both aggregate levels emit ({@link scoreArraySelects}):
 *
 * - `scores_avg` and `score_categories_tuples` are positional: `name`,
 *   `data_type` and `string_value` are all strings, so the types catch a
 *   swapped `avg_value` but not a swap among those three;
 * - `score_categories_tuples` is optional: an aggregate emits it only with
 *   `tupleEncoding` ({@link ScoreAggregateOptions}).
 */
export type ScoreArrays = {
  scores_avg: [
    name: string,
    avgValue: number,
    dataType: string,
    stringValue: string | null,
  ][];
  score_categories: ScoreCategoryEntry[];
  score_booleans: ScoreBooleanEntry[];
  score_categories_tuples?: [
    name: string,
    stringValue: string | null,
    dataType: string,
  ][];
};

/**
 * A `scores_agg` row ({@link observationScoresAggregate}): the arrays of one
 * observation's scores, keyed by `trace_id` and `observation_id`.
 */
type ObservationScoreAggregateRow = ScoreArrays & {
  trace_id: string | null;
  observation_id: string | null;
};

/**
 * A `trace_scores_agg` row ({@link traceScoresAggregate}): the arrays of one
 * trace's scores without an observation, keyed by `project_id` and
 * `trace_id`, with the ids of those scores.
 */
type TraceScoreAggregateRow = ScoreArrays & {
  trace_id: string | null;
  project_id: string;
  score_ids: string[];
};

/**
 * Which scores a score aggregate reads and which arrays it emits:
 *
 * - `startTimeFrom`: the events' lower `startTime` bound as ClickHouse
 *   `DateTime64(3)` text, or null to read every score; the aggregate
 *   subtracts its own lookback.
 * - `skipDedup`: read `scores` without FINAL (`shouldSkipScoresDedup`).
 * - `tupleEncoding`: also emit `score_categories_tuples`, for a consumer
 *   that parses categorical scores whose names may hold a colon (the batch
 *   export); filters read `score_categories` and need no tuples.
 * - `scoreNames`: read only scores with one of these names, the pushdown
 *   of a query that uses scores for filtering only (the events score
 *   selection derives it); undefined reads every name.
 */
export type ScoreAggregateOptions = {
  startTimeFrom: string | null;
  skipDedup: boolean;
  tupleEncoding: boolean;
  scoreNames?: ReadonlyArray<string>;
};

/** The per-score rows a score aggregate groups, as its subquery `tmp`. */
type ScoreRowsBuilder = ExpressionBuilder<
  {
    tmp: {
      name: string;
      data_type: string;
      string_value: string | null;
      avg_value: number;
    };
  },
  "tmp"
>;

/**
 * `concat(name, ':', value)` as a {@link ScoreCategoryEntry}. NULL for a
 * NULL `value`; the aggregate only reads it where `notEmpty(string_value)`,
 * so its entries are never NULL.
 */
const scoreCategoryEntry = (
  name: Expression<string>,
  value: Expression<string | null>,
) => concat(name, literal(":"), value).$castTo<ScoreCategoryEntry>();

/**
 * `concat(name, ':', lowerUTF8(value))` as a {@link ScoreBooleanEntry}, the
 * SQL side of {@link encodeBooleanScoreEntry}; NULL handling as
 * {@link scoreCategoryEntry}.
 */
const scoreBooleanEntry = (
  name: Expression<string>,
  value: Expression<string | null>,
) => concat(name, literal(":"), lowerUTF8(value)).$castTo<ScoreBooleanEntry>();

/**
 * Whether a score row is a categorical or text score with a value: the rows
 * `score_categories` and `score_categories_tuples` collect.
 */
const isCategoricalScore = (eb: ScoreRowsBuilder) =>
  eb.and([
    eb("data_type", "in", [literal("CATEGORICAL"), literal("TEXT")]),
    notEmpty(eb.ref("string_value")),
  ]);

/**
 * The score arrays every score aggregate emits, as
 * `buildScoresAggregationCTE` (query-fragments.ts) builds them. One array
 * each:
 *
 * - `scores_avg`: numeric and boolean scores, `(name, avg_value, data_type,
 *   string_value)`.
 * - `score_categories`: categorical and text scores, `'<name>:<value>'`.
 * - `score_booleans`: boolean scores, `'<name>:true|false'`, deduplicated.
 *
 * Renders as:
 *
 *     groupArrayIf(tuple(name, avg_value, data_type, string_value),
 *       (data_type IN ('NUMERIC', 'BOOLEAN'))) AS scores_avg,
 *     groupArrayIf(concat(name, ':', string_value),
 *       ((data_type IN ('CATEGORICAL', 'TEXT')) AND notEmpty(string_value)))
 *       AS score_categories,
 *     groupUniqArrayIf(concat(name, ':', lowerUTF8(string_value)),
 *       ((data_type = 'BOOLEAN') AND notEmpty(string_value))) AS score_booleans
 */
const scoreArraySelects = (eb: ScoreRowsBuilder) => {
  const categorical = isCategoricalScore(eb);
  return [
    groupArrayIf(
      tuple(
        eb.ref("name"),
        eb.ref("avg_value"),
        eb.ref("data_type"),
        eb.ref("string_value"),
      ),
      eb("data_type", "in", [literal("NUMERIC"), literal("BOOLEAN")]),
    ).as("scores_avg"),
    groupArrayIf(
      scoreCategoryEntry(eb.ref("name"), eb.ref("string_value")),
      categorical,
    ).as("score_categories"),
    // Raw-SQL reads build the same array with `scoreBooleansAggregation`
    // (query-fragments.ts). BOOLEAN scores also stay in `scores_avg`, for
    // numeric filters.
    groupUniqArrayIf(
      scoreBooleanEntry(eb.ref("name"), eb.ref("string_value")),
      eb.and([
        eb("data_type", "=", literal("BOOLEAN")),
        notEmpty(eb.ref("string_value")),
      ]),
    ).as("score_booleans"),
  ];
};

/**
 * `score_categories_tuples`, the aggregate's array with `tupleEncoding`
 * (`includeTupleEncoding` in query-fragments.ts): categorical and text scores
 * as `(name, value, data_type)`, safe to parse when a name contains a colon.
 * Renders as:
 *
 *     groupArrayIf(tuple(name, string_value, data_type),
 *       ((data_type IN ('CATEGORICAL', 'TEXT')) AND notEmpty(string_value)))
 *       AS score_categories_tuples
 */
const scoreCategoryTuplesSelect = (eb: ScoreRowsBuilder) =>
  groupArrayIf(
    tuple(eb.ref("name"), eb.ref("string_value"), eb.ref("data_type")),
    isCategoricalScore(eb),
  ).as("score_categories_tuples");

/** The builder of a select over the `scores` table alone, unaliased. */
type ScoresTableBuilder = ExpressionBuilder<ClickHouseDatabase, "scores">;

/**
 * `timestamp >= <startTimeFrom> - <lookback…>` over `scores`, from
 * `scoreTimestampLowerBound` (query-fragments.ts): `startTimeFrom` binds as
 * the legacy `DateTime64(3)` text, and the lookback stays SQL arithmetic.
 */
const scoreTimestampLowerBoundCondition = (
  eb: ScoresTableBuilder,
  startTimeFrom: string,
  lookback: ReadonlyArray<Expression<IntervalValue>>,
) =>
  eb(
    "timestamp",
    ">=",
    lookback.reduce<Expression<Date>>(
      minusInterval,
      typedValue<Date>(startTimeFrom, "DateTime64(3)"),
    ),
  );

/**
 * `name IN ({…:Array(String)})` over `scores`, the score-name pushdown the
 * legacy aggregates take as `scoreRowsFilter` (`planScoreFilterPushdown`).
 */
const scoreNameCondition = (
  eb: ScoresTableBuilder,
  scoreNames: ReadonlyArray<string>,
) =>
  eb(
    "name",
    "in",
    eb.parens(typedValue<string>([...scoreNames], "Array(String)")),
  );

/**
 * The observation score aggregate `scores_agg`, checked against
 * {@link ObservationScoreAggregateRow} by its return type:
 *
 * - one row per (`observation_id`, `trace_id`);
 * - {@link scoreArraySelects}, plus `score_categories_tuples` with
 *   `tupleEncoding`;
 * - over scores from an hour before `startTimeFrom` on, of `scoreNames` only
 *   if set, FINAL unless `skipDedup`.
 */
export function observationScoresAggregate(
  qb: QueryCreator<ClickHouseDatabase>,
  {
    startTimeFrom,
    skipDedup,
    tupleEncoding,
    scoreNames,
  }: ScoreAggregateOptions,
): Expression<ObservationScoreAggregateRow> {
  return qb
    .selectFrom((eb) =>
      eb
        .selectFrom("scores")
        .$call(
          skipDedup
            ? withoutDedup(["scores"], SKIP_SCORES_DEDUP_REASON)
            : dedup(["scores"], "final"),
        )
        .select([
          "observation_id",
          "trace_id",
          "comment",
          "name",
          "data_type",
          "string_value",
        ])
        .select((inner) => inner.fn.avg("value").as("avg_value"))
        .$if(scoreNames !== undefined, (inner) =>
          inner.where((web) => scoreNameCondition(web, scoreNames!)),
        )
        .$if(startTimeFrom !== null, (inner) =>
          inner.where((web) =>
            scoreTimestampLowerBoundCondition(web, startTimeFrom!, [
              interval(SCORE_TO_TRACE_OBSERVATIONS_INTERVAL_HOURS, "hour"),
            ]),
          ),
        )
        .groupBy([
          "observation_id",
          "trace_id",
          "comment",
          "name",
          "data_type",
          "string_value",
        ])
        .orderBy("trace_id")
        .as("tmp"),
    )
    .select(["trace_id", "observation_id"])
    .select(scoreArraySelects)
    .$if(tupleEncoding, (outer) => outer.select(scoreCategoryTuplesSelect))
    .groupBy(["observation_id", "trace_id"]);
}

/**
 * The trace score aggregate `trace_scores_agg`, checked against
 * {@link TraceScoreAggregateRow} by its return type:
 *
 * - one row per (`project_id`, `trace_id`) of the scores without an
 *   observation;
 * - their ids and {@link scoreArraySelects}, plus `score_categories_tuples`
 *   with `tupleEncoding`;
 * - over scores from two days and an hour before `startTimeFrom` on
 *   (trace-to-observation skew, then the score lookback), of `scoreNames`
 *   only if set, FINAL unless `skipDedup`.
 */
export function traceScoresAggregate(
  qb: QueryCreator<ClickHouseDatabase>,
  {
    startTimeFrom,
    skipDedup,
    tupleEncoding,
    scoreNames,
  }: ScoreAggregateOptions,
): Expression<TraceScoreAggregateRow> {
  return qb
    .selectFrom((eb) =>
      eb
        .selectFrom("scores")
        .$call(
          skipDedup
            ? withoutDedup(["scores"], SKIP_SCORES_DEDUP_REASON)
            : dedup(["scores"], "final"),
        )
        .select([
          "project_id",
          "trace_id",
          "id",
          "name",
          "data_type",
          "string_value",
        ])
        .select((inner) => inner.fn.avg("value").as("avg_value"))
        .where("observation_id", "is", null)
        .$if(scoreNames !== undefined, (inner) =>
          inner.where((web) => scoreNameCondition(web, scoreNames!)),
        )
        .$if(startTimeFrom !== null, (inner) =>
          inner.where((web) =>
            scoreTimestampLowerBoundCondition(web, startTimeFrom!, [
              interval(OBSERVATIONS_TO_TRACE_INTERVAL_DAYS, "day"),
              interval(SCORE_TO_TRACE_OBSERVATIONS_INTERVAL_HOURS, "hour"),
            ]),
          ),
        )
        .groupBy([
          "project_id",
          "trace_id",
          "id",
          "name",
          "data_type",
          "string_value",
        ])
        .as("tmp"),
    )
    .select((eb) => [
      "trace_id",
      "project_id",
      groupUniqArray(eb.ref("id")).as("score_ids"),
    ])
    .select(scoreArraySelects)
    .$if(tupleEncoding, (outer) => outer.select(scoreCategoryTuplesSelect))
    .groupBy(["project_id", "trace_id"]);
}

/**
 * Encodes one boolean-score entry the way the `score_booleans` aggregate
 * stores it (`concat(name, ':', lowerUTF8(string_value))`). The SQL filters
 * and `InMemoryFilterService` build lookup targets through it, so the filter
 * paths and the producer cannot drift apart.
 */
export const encodeBooleanScoreEntry = (key: string, value: boolean): string =>
  `${key}:${value ? "true" : "false"}`;

/**
 * The `score_booleans` entry of score `key` with `value`, bound as a
 * `String`: what a filter passes to `has(score_booleans, …)`.
 */
export const scoreBooleanEntryParam = (
  key: string,
  value: boolean,
): Expression<ScoreBooleanEntry> =>
  typedValue<ScoreBooleanEntry>(encodeBooleanScoreEntry(key, value), "String");

/**
 * The `score_categories` entries of score `key` with each of `values`, bound
 * as one `Array(String)`: what a filter passes to
 * `hasAny(score_categories, …)`.
 */
export const scoreCategoryEntriesParam = (
  key: string,
  values: ReadonlyArray<string>,
): Expression<ScoreCategoryEntry[]> =>
  typedValue<ScoreCategoryEntry[]>(
    values.map((value) => `${key}:${value}`),
    "Array(String)",
  );
