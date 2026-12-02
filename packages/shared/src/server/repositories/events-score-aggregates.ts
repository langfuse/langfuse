/**
 * The score aggregates an events query joins, as CTE bodies: one row per
 * observation (`observationScoresAggregate`) or per trace
 * (`traceScoresAggregate`) with that level's scores grouped into arrays, and
 * the boolean-score entry encoding those arrays and the score filters share.
 * The v3 and experiment score aggregates have other tuple shapes and stay
 * raw SQL (`query-fragments.ts`).
 */
import type { Expression, ExpressionBuilder, QueryCreator } from "kysely";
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
  useFinal,
} from "../query-ast/extensions";
import type { ClickHouseDatabase } from "../query-ast/schema";
import {
  OBSERVATIONS_TO_TRACE_INTERVAL_DAYS,
  SCORE_TO_TRACE_OBSERVATIONS_INTERVAL_HOURS,
} from "./constants";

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
 * The score arrays of one score aggregate, as `buildScoresAggregationCTE`
 * (query-fragments.ts) builds them with its tuple encoding. One array each:
 *
 * - `scores_avg`: numeric and boolean scores, `(name, avg_value, data_type,
 *   string_value)`.
 * - `score_categories`: categorical and text scores, `'<name>:<value>'`.
 * - `score_booleans`: boolean scores, `'<name>:true|false'`, deduplicated.
 * - `score_categories_tuples`: categorical and text scores, `(name, value,
 *   data_type)`, safe to parse when a name contains a colon.
 *
 * Renders as:
 *
 *     groupArrayIf(tuple(name, avg_value, data_type, string_value),
 *       (data_type IN ('NUMERIC', 'BOOLEAN'))) AS scores_avg,
 *     groupArrayIf(concat(name, ':', string_value),
 *       ((data_type IN ('CATEGORICAL', 'TEXT')) AND notEmpty(string_value)))
 *       AS score_categories,
 *     groupUniqArrayIf(concat(name, ':', lowerUTF8(string_value)),
 *       ((data_type = 'BOOLEAN') AND notEmpty(string_value))) AS score_booleans,
 *     groupArrayIf(tuple(name, string_value, data_type),
 *       ((data_type IN ('CATEGORICAL', 'TEXT')) AND notEmpty(string_value)))
 *       AS score_categories_tuples
 */
const scoreArraySelects = (eb: ScoreRowsBuilder) => {
  const categorical = eb.and([
    eb("data_type", "in", [literal("CATEGORICAL"), literal("TEXT")]),
    notEmpty(eb.ref("string_value")),
  ]);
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
      concat(eb.ref("name"), literal(":"), eb.ref("string_value")),
      categorical,
    ).as("score_categories"),
    // Encoded like `encodeBooleanScoreEntry`, which the score filters match
    // with `has`; `scoreBooleansAggregation` (query-fragments.ts) is the
    // raw-SQL copy. BOOLEAN scores also stay in `scores_avg`, for numeric
    // filters.
    groupUniqArrayIf(
      concat(eb.ref("name"), literal(":"), lowerUTF8(eb.ref("string_value"))),
      eb.and([
        eb("data_type", "=", literal("BOOLEAN")),
        notEmpty(eb.ref("string_value")),
      ]),
    ).as("score_booleans"),
    groupArrayIf(
      tuple(eb.ref("name"), eb.ref("string_value"), eb.ref("data_type")),
      categorical,
    ).as("score_categories_tuples"),
  ];
};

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
 * The observation score aggregate `scores_agg`: one row per
 * (`observation_id`, `trace_id`) with {@link scoreArraySelects}, over scores
 * from an hour before `startTimeFrom` on, FINAL unless `skipDedup`.
 */
export function observationScoresAggregate(
  qb: QueryCreator<ClickHouseDatabase>,
  startTimeFrom: string | null,
  skipDedup: boolean,
) {
  return qb
    .selectFrom((eb) =>
      eb
        .selectFrom("scores")
        .$if(!skipDedup, useFinal(["scores"]))
        .select([
          "observation_id",
          "trace_id",
          "comment",
          "name",
          "data_type",
          "string_value",
        ])
        .select((inner) => inner.fn.avg("value").as("avg_value"))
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
    .groupBy(["observation_id", "trace_id"]);
}

/**
 * The trace score aggregate `trace_scores_agg`: one row per (`project_id`,
 * `trace_id`) of the scores without an observation, with their ids and
 * {@link scoreArraySelects}, over scores from two days and an hour before
 * `startTimeFrom` on (trace-to-observation skew, then the score lookback),
 * FINAL unless `skipDedup`.
 */
export function traceScoresAggregate(
  qb: QueryCreator<ClickHouseDatabase>,
  startTimeFrom: string | null,
  skipDedup: boolean,
) {
  return qb
    .selectFrom((eb) =>
      eb
        .selectFrom("scores")
        .$if(!skipDedup, useFinal(["scores"]))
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
