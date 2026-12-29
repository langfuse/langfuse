/**
 * The score part of an events query on the query AST, planned once from what
 * the query does with scores ({@link planEventsScores}): its score
 * conditions, its sort and the score columns it projects. Every step below
 * takes that one plan, so the CTEs, joins, WHERE condition, selects and sort
 * cannot disagree about which levels the query reads:
 *
 *     WITH [scores_agg AS (…),] [trace_scores_agg AS (…),] <caller's CTEs>
 *     SELECT <caller's selects>, <score selects>
 *     FROM events AS e
 *     [LEFT JOIN scores_agg AS s
 *       ON [s.trace_id = e.trace_id AND] s.observation_id = e.span_id]
 *     [LEFT JOIN trace_scores_agg AS ts
 *       ON ts.trace_id = e.trace_id AND ts.project_id = e.project_id]
 *     WHERE … AND <score conditions> AND …
 *     ORDER BY <score sort>
 *
 * The caller writes `selectFrom("events as e")`, its own CTEs, selects,
 * conditions and order, and never an `s.` or `ts.` reference: the aggregates
 * are not in its builder's type ({@link joinEventsScores}). The aggregate
 * bodies are in `events-score-aggregates.ts`, the condition lowering in
 * `events-score-predicate.ts`. Not for the v3 score reads (`traces`,
 * `observations`), which keep `planScoreFilterPushdown`.
 */
import {
  type Expression,
  expressionBuilder,
  type Nullable,
  type QueryCreator,
  type SelectQueryBuilder,
} from "kysely";

import type { PredicateCondition } from "../../query-ast/predicate";
import { convertDateToClickhouseDateTime } from "../clickhouse/client";
import type { ClickHouseDatabase } from "../query-ast/schema";
import {
  observationScoresAggregate,
  type ScoreAggregateOptions,
  traceScoresAggregate,
} from "./events-score-aggregates";
import type { Condition } from "./events-predicate";
import {
  lowerEventsScoreCondition,
  type ScoreAggregatesExpressionBuilder,
  type ScoreRelation,
  scoreRelationsOf,
} from "./events-score-predicate";

/** The row of a score aggregate, from its body's return type. */
type AggregateRow<F extends (...args: never[]) => Expression<unknown>> =
  ReturnType<F> extends Expression<infer R> ? R : never;

/**
 * The relations a score expression of this module may read: `e` (the
 * caller's `events as e`) and both aggregates as left-joined (every column
 * nullable), tuples included. A plan reads only the levels it joins; the
 * compiler rejects a reference to one it does not (`Qualifier "s" names no
 * relation, …`).
 */
type EventsScoreDb = {
  e: ClickHouseDatabase["events"];
  s: Nullable<Required<AggregateRow<typeof observationScoresAggregate>>>;
  ts: Nullable<Required<AggregateRow<typeof traceScoresAggregate>>>;
};

/** Builds this module's score expressions, detached from the caller's query. */
const scores = expressionBuilder<EventsScoreDb, "e" | "s" | "ts">();

/** Lowers score conditions over both aggregates, as the plan joins them. */
const scoreConditions: ScoreAggregatesExpressionBuilder = expressionBuilder();

/**
 * The score columns a query may project, by output name, as the batch
 * export reads them: the level (`s` or `ts`) and the aggregate column.
 */
const SCORE_SELECTS = {
  scores_avg: { relation: "s", column: "scores_avg" },
  score_categories: { relation: "s", column: "score_categories" },
  score_categories_tuples: { relation: "s", column: "score_categories_tuples" },
  trace_scores_avg: { relation: "ts", column: "scores_avg" },
  trace_score_categories_tuples: {
    relation: "ts",
    column: "score_categories_tuples",
  },
} as const;

/** A score column a query may project ({@link SCORE_SELECTS}). */
export type EventsScoreSelect = keyof typeof SCORE_SELECTS;

/**
 * The score column a sort by an events table column reads, by its
 * `uiTableId` (`eventsTableUiColumnDefinitions`): the level and the
 * aggregate column. The sort reads the whole array; ClickHouse orders arrays
 * element by element.
 */
export const SCORE_SORT_COLUMNS: ReadonlyMap<string, ScoreColumn> = new Map<
  string,
  ScoreColumn
>([
  ["scores", { relation: "s", column: "scores_avg" }],
  ["scores_avg", { relation: "s", column: "scores_avg" }],
  ["score_categories", { relation: "s", column: "score_categories" }],
  ["score_booleans", { relation: "s", column: "score_booleans" }],
  ["trace_scores_avg", { relation: "ts", column: "scores_avg" }],
  ["trace_score_categories", { relation: "ts", column: "score_categories" }],
  ["trace_score_booleans", { relation: "ts", column: "score_booleans" }],
]);

/** A level and the aggregate column read on it. */
export type ScoreColumn = {
  relation: ScoreRelation;
  column: keyof EventsScoreDb["s"] & keyof EventsScoreDb["ts"];
};

/**
 * What an events query does with scores; {@link planEventsScores} derives
 * everything else from it.
 */
export type EventsScorePlanInput<S extends EventsScoreSelect> = {
  /**
   * The score conditions: observation-score fields read both levels,
   * `trace_` fields the trace level.
   */
  conditions: ReadonlyArray<PredicateCondition>;
  /**
   * The score column the query sorts by ({@link SCORE_SORT_COLUMNS}), or
   * undefined when it sorts by no score.
   */
  sort: ScoreColumn | undefined;
  /** The score columns the query projects, in order. */
  selects: ReadonlyArray<S>;
  /**
   * The keys `s` joins on when it is joined: `onObservation` on
   * `s.observation_id = e.span_id`, `onTraceAndObservation` also on
   * `s.trace_id = e.trace_id`. The events list uses `onObservation`, the
   * batch export `onTraceAndObservation`.
   */
  observationJoin: "onObservation" | "onTraceAndObservation";
  /**
   * The events' lower `startTime` bound, or null for none. The plan formats
   * it as `DateTime64(3)` text; each aggregate reads scores from its own
   * lookback before it.
   */
  startTimeFrom: Date | null;
  /** Read `scores` without FINAL; pass `shouldSkipScoresDedup(projectId)`. */
  skipDedup: boolean;
};

/**
 * The score part of one query, built by {@link planEventsScores} and read by
 * every step of this module:
 *
 * - `observationScores`: how `s` joins, or `none`; `traceScores`: whether
 *   `ts` joins. A level joins when a condition, the sort or a select reads it.
 * - `observationAggregate` / `traceAggregate`: each aggregate's options;
 *   `tupleEncoding` exactly when a select reads that level's tuples, and
 *   `scoreNames` (the same on both) only when scores filter and nothing else.
 * - `conditions`, `sort` and `selects`: what the query emits.
 */
export type EventsScorePlan<S extends EventsScoreSelect = EventsScoreSelect> =
  Readonly<{
    observationScores: "none" | EventsScorePlanInput<S>["observationJoin"];
    traceScores: boolean;
    observationAggregate: ScoreAggregateOptions;
    traceAggregate: ScoreAggregateOptions;
    conditions: ReadonlyArray<PredicateCondition>;
    sort: ScoreColumn | undefined;
    selects: ReadonlyArray<S>;
  }>;

/**
 * The score names the aggregates may narrow their reads to, from
 * `conditions`, all or nothing:
 *
 * - each keyed name once, in first-seen order, when every condition names
 *   its score by key;
 * - `undefined`, so the aggregates read every score, when the query needs
 *   them `complete` (it sorts by or selects scores), has no condition, or a
 *   condition names no score (a `null` condition matches by the whole array).
 */
const scoreNamePushdownOf = (
  conditions: ReadonlyArray<PredicateCondition>,
  complete: boolean,
): string[] | undefined => {
  const names = conditions.map((condition) =>
    "key" in condition.field ? condition.field.key : undefined,
  );
  if (
    complete ||
    names.length === 0 ||
    !names.every((name): name is string => name !== undefined)
  ) {
    return undefined;
  }
  return [...new Set(names)];
};

/**
 * The plan of a query's score part ({@link EventsScorePlan}). Throws
 * `QueryCompileError` for a condition on a field that is not a score field.
 */
export function planEventsScores<S extends EventsScoreSelect = never>({
  conditions,
  sort,
  selects,
  observationJoin,
  startTimeFrom,
  skipDedup,
}: EventsScorePlanInput<S>): EventsScorePlan<S> {
  const selected = selects.map((name) => SCORE_SELECTS[name]);
  const reads = new Set<ScoreRelation>([
    ...conditions.flatMap(scoreRelationsOf),
    ...(sort === undefined ? [] : [sort.relation]),
    ...selected.map(({ relation }) => relation),
  ]);
  const scoreNames = scoreNamePushdownOf(
    conditions,
    sort !== undefined || selected.length > 0,
  );
  const aggregateOf = (relation: ScoreRelation): ScoreAggregateOptions => ({
    startTimeFrom:
      startTimeFrom === null
        ? null
        : convertDateToClickhouseDateTime(startTimeFrom),
    skipDedup,
    tupleEncoding: selected.some(
      (select) =>
        select.relation === relation &&
        select.column === "score_categories_tuples",
    ),
    scoreNames,
  });
  return {
    observationScores: reads.has("s") ? observationJoin : "none",
    traceScores: reads.has("ts"),
    observationAggregate: aggregateOf("s"),
    traceAggregate: aggregateOf("ts"),
    conditions,
    sort,
    selects,
  };
}

/** `db` with the observation score CTE `scores_agg`. */
const withObservationScores = (
  db: QueryCreator<ClickHouseDatabase>,
  options: ScoreAggregateOptions,
) => db.with("scores_agg", (qb) => observationScoresAggregate(qb, options));

/** `db` with both score CTEs, `scores_agg` and `trace_scores_agg`. */
const withBothScores = (
  db: QueryCreator<ClickHouseDatabase>,
  options: ScoreAggregateOptions,
) =>
  withObservationScores(db, options).with("trace_scores_agg", (qb) =>
    traceScoresAggregate(qb, options),
  );

/**
 * A query creator typed with both score CTEs; the plan may have added one or
 * neither ({@link withEventsScoreAggregates}).
 */
type EventsScoreCreator = ReturnType<typeof withBothScores>;

/** The CTEs of {@link EventsScoreCreator}, with `e`: what the joins read. */
type EventsScoreJoinable = Pick<
  EventsScoreCreator extends QueryCreator<infer DB> ? DB : never,
  "scores_agg" | "trace_scores_agg"
> & { e: ClickHouseDatabase["events"] };

/**
 * `db` with the score CTEs `plan` joins: `scores_agg`, then
 * `trace_scores_agg`, each only if joined. The caller may add its own CTEs
 * after them, then writes `selectFrom("events as e")` and
 * {@link joinEventsScores}.
 */
export function withEventsScoreAggregates(
  db: QueryCreator<ClickHouseDatabase>,
  plan: EventsScorePlan,
): EventsScoreCreator {
  const withObservation: ReturnType<typeof withObservationScores> =
    plan.observationScores === "none"
      ? db
      : withObservationScores(db, plan.observationAggregate);
  return plan.traceScores
    ? withObservation.with("trace_scores_agg", (qb) =>
        traceScoresAggregate(qb, plan.traceAggregate),
      )
    : withObservation;
}

/**
 * `qb` (over `events as e`, with the CTEs of {@link withEventsScoreAggregates}
 * and whatever CTEs and joins the caller added) left-joined to the
 * aggregates `plan` joins, in the plan's join keys.
 *
 * - `DB`: the caller's database; it must hold both score CTEs and `e`
 *   ({@link EventsScoreJoinable}), so `getClickhouseKysely().selectFrom(…)`
 *   without {@link withEventsScoreAggregates} is a type error. A later CTE
 *   (`qualifying_obs`) or an earlier join stays in it.
 * - The return type is `qb`'s: the joins happen under `$if`, so `s` and `ts`
 *   are not in the caller's `TB`, and a caller reference to them is a type
 *   error. The score selects, conditions and sort come from this module.
 */
export function joinEventsScores<
  DB extends EventsScoreJoinable,
  TB extends keyof DB,
  O,
>(
  qb: SelectQueryBuilder<DB, TB, O>,
  plan: EventsScorePlan,
): SelectQueryBuilder<DB, TB, O> {
  const observationJoin = plan.observationScores;
  return qb
    .$if(observationJoin !== "none", (query) =>
      query.leftJoin("scores_agg as s", (join) =>
        observationJoin === "onTraceAndObservation"
          ? join
              .on(scores("s.trace_id", "=", scores.ref("e.trace_id")))
              .on(scores("s.observation_id", "=", scores.ref("e.span_id")))
          : join.on(scores("s.observation_id", "=", scores.ref("e.span_id"))),
      ),
    )
    .$if(plan.traceScores, (query) =>
      query.leftJoin("trace_scores_agg as ts", (join) =>
        join
          .on(scores("ts.trace_id", "=", scores.ref("e.trace_id")))
          .on(scores("ts.project_id", "=", scores.ref("e.project_id"))),
      ),
    );
}

/** The aggregates `plan` joins, as `lowerEventsScoreCondition` takes them. */
const joinedOf = (plan: EventsScorePlan): ScoreRelation[] => [
  ...(plan.observationScores === "none" ? [] : ["s" as const]),
  ...(plan.traceScores ? ["ts" as const] : []),
];

/**
 * The score conditions of `plan` as one condition, in order:
 * `(<c1>) AND (<c2>) …`. Throws what `lowerEventsScoreCondition` throws for
 * a condition the field rejects.
 */
const eventsScoreFilter = (plan: EventsScorePlan): Condition => {
  const joined = joinedOf(plan);
  return scoreConditions.and(
    plan.conditions.map((condition) =>
      lowerEventsScoreCondition(scoreConditions, condition, joined),
    ),
  );
};

/**
 * `qb` filtered by the score conditions of `plan`; unchanged when it has
 * none. For `.$call`, after {@link joinEventsScores} with the same plan.
 */
export function whereEventsScores<DB, TB extends keyof DB, O>(
  qb: SelectQueryBuilder<DB, TB, O>,
  plan: EventsScorePlan,
): SelectQueryBuilder<DB, TB, O> {
  return plan.conditions.length > 0 ? qb.where(eventsScoreFilter(plan)) : qb;
}

/**
 * The score selects of `plan`, in its order, each as
 * `<level>.<column> AS <name>`, for `.select(…)`. Row shapes
 * (`ScoreArrays` in `events-score-aggregates.ts`):
 *
 * - `scores_avg`, `trace_scores_avg`: `[name, avgValue, dataType,
 *   stringValue][]`;
 * - `score_categories`: `'<name>:<value>'` strings;
 * - `score_categories_tuples`, `trace_score_categories_tuples`:
 *   `[name, stringValue, dataType][]`, for names that may hold a colon.
 */
export const eventsScoreSelects = <S extends EventsScoreSelect>(
  plan: EventsScorePlan<S>,
) => {
  const all = {
    scores_avg: scores.ref("s.scores_avg").as("scores_avg"),
    score_categories: scores.ref("s.score_categories").as("score_categories"),
    score_categories_tuples: scores
      .ref("s.score_categories_tuples")
      .as("score_categories_tuples"),
    trace_scores_avg: scores.ref("ts.scores_avg").as("trace_scores_avg"),
    trace_score_categories_tuples: scores
      .ref("ts.score_categories_tuples")
      .as("trace_score_categories_tuples"),
  } satisfies { [K in EventsScoreSelect]: unknown };
  return plan.selects.map((name) => all[name]);
};

/**
 * The score column `plan` sorts by, `s.<column>` or `ts.<column>`, for
 * `.orderBy(…, direction)`; undefined without a score sort.
 */
export const eventsScoreSortExpression = (
  plan: EventsScorePlan,
): Expression<unknown> | undefined =>
  plan.sort === undefined
    ? undefined
    : scores.ref(`${plan.sort.relation}.${plan.sort.column}`);
