/**
 * Dashboard charts over traces, each built from its events: the v2
 * `traces` view.
 *
 * - Data: one row per trace with an event in the time range; on a range up
 *   to a configured length, only the traces whose root event starts in it.
 *   A chart groups them by trace fields (name, user, session, tags,
 *   release, environment) and measures trace, observation and score
 *   counts, latency, tokens and cost.
 * - Two levels: almost every query. An inner select folds each trace's
 *   events into one row (its name, user and tags, its cost summed over its
 *   observations), and an outer select aggregates those trace rows.
 * - Single level: only a query with no measure that groups by trace id at
 *   most, which needs no per-trace fold.
 */
import { type InclusiveTimeWindow } from "../../../query-ast/timeWindow";
import {
  expressionBuilder,
  type AliasableExpression,
  type Expression,
  type SqlBool,
} from "kysely";
import { eventsTracesView } from "../dataModel";
import type { PredicateCondition } from "../../../query-ast/predicate";
import { getClickhouseKysely } from "../../../server/query-ast/dialect";
import { QueryCompileError } from "../../../server/query-ast/errors";
import {
  anyIf,
  ifNull,
  literal,
  toNullable,
  dedup,
  withoutDedup,
  column,
  within,
} from "../../../server/query-ast/extensions";
import { SKIP_SCORES_DEDUP_REASON } from "../../../server/clickhouse/queryOptions";
import { lowerEventsFieldCondition } from "../../../server/repositories/events-predicate";
import {
  eventsIsRootObservation,
  type EventsExpressionBuilder,
} from "../../../server/repositories/events-selects";
import {
  eventsTracesDimension,
  eventsTracesFilterLowering,
  eventsTracesMeasure,
  eventsTracesScoresJoin,
  type TracesBuilder,
  type TracesDb,
} from "./eventsTracesRegistry";
import { defineAstView, levelIfAllowed, type ViewSource } from "./astViewQuery";
import type { QueryLevel } from "./registryEntry";
import {
  type AppliedDimensionType,
  type AppliedMetricType,
  type TimeBucketOf,
  type FilterColumn,
  HOUR_MS,
  atLevel,
} from "./viewQuerySteps";

/**
 * A dashboard filter, lowered to its WHERE conjuncts. `pruning` tells the
 * filters on a dimension with `prunedBy` columns (`name`) apart: their
 * conjuncts follow the time windows, the others precede them.
 */
type TracesFilter = { pruning: boolean; conjuncts: Expression<SqlBool>[] };

/** The builder the view's entries read, detached from the query. */
const tracesEb = expressionBuilder<TracesDb, "e">();

/**
 * The v2 traces view on the query AST: its entries from
 * `eventsTracesRegistry.ts`, its filters lowered by the events predicate
 * lowering. Each trace is aggregated from its events.
 *
 * Rows: the traces with an event in the query window, one inner row per
 * trace; on a window of at most `rootEventConditionMaxWindowHours` (0: every
 * window), only the traces whose root event starts in it
 * ({@link rootEventCondition}).
 *
 * Relations: those of the output; `scores` joins for the score measure.
 *
 * Plan: none.
 *
 * Level: single-level only with `enableSingleLevelOptimization`, no measure
 * and at most the `id` dimension (`canUseSingleLevelQuery`: every measure
 * aggregates per trace, every other dimension declares a per-trace
 * aggregation).
 *
 * Source: with `skipScoresFinal` (the project never updates its scores,
 * `shouldSkipScoresDedup`), the `scores` join reads `scores` without `FINAL`
 * and drops deleted scores in its ON clause instead.
 */
export const eventsTracesAstView = defineAstView<TracesDb, "e", TracesFilter>({
  serves: [eventsTracesView],
  lowerFilter: lowerTracesFilter,
  plan: (input) => ({ level: levelIfAllowed(input) }),
  source: ({ window, filters, relations, ctx }) => {
    const windowHours = (window.to.getTime() - window.from.getTime()) / HOUR_MS;
    return astTracesSource({
      window,
      filters,
      joinsScores: relations.has("scores"),
      skipScoresFinal: ctx.skipScoresFinal,
      // The condition scans the window a second time; on a long window the
      // traces it drops, whose root event starts before the window, are few.
      restrictToRootEvents:
        ctx.rootEventConditionMaxWindowHours === 0 ||
        windowHours <= ctx.rootEventConditionMaxWindowHours,
    });
  },
  dimension: astTracesDimension,
  measure: astTracesMeasure,
  bucketValues: () => ({
    time: tracesEb.ref("e.start_time"),
    entity: (field) => eventsTracesDimension(field).expression(tracesEb),
    perEntityTime: (bucketOf) => rootEventTimeBucket(tracesEb, bucketOf),
  }),
  perEntity: { keys: ["e.project_id", "e.trace_id"], alias: "per_trace" },
});

/**
 * A dashboard filter on `column` as WHERE conjuncts over `e`. No filter
 * joins a relation: every filter lowering compares `e` columns. The trace
 * name is an expression no skip index covers, so a `name` filter first
 * applies the same condition to its `prunedBy` columns, ORed, for their
 * indexes to skip granules; its own condition then decides which events
 * match.
 */
function lowerTracesFilter(
  column: FilterColumn,
  condition: PredicateCondition,
): TracesFilter {
  const eb = expressionBuilder<TracesDb, "e">();
  const { filter: lowering, prunedBy } = eventsTracesFilterLowering(column);
  const own = lowerEventsFieldCondition(eb, lowering, condition);
  if (!prunedBy) return { pruning: false, conjuncts: own };
  const pruned = eb.or(
    prunedBy.map((column) =>
      eb.and(lowerEventsFieldCondition(eb, column, condition)),
    ),
  );
  return { pruning: true, conjuncts: [pruned, ...own] };
}

/**
 * The events a v2 traces query aggregates: those in the window that pass the
 * filters, joined with their scores when a measure counts them. `name`
 * filters come after the time windows, the other filters before them.
 */
function astTracesSource({
  window,
  filters,
  joinsScores,
  skipScoresFinal,
  restrictToRootEvents,
}: {
  window: InclusiveTimeWindow;
  filters: TracesFilter[];
  joinsScores: boolean;
  skipScoresFinal: boolean;
  restrictToRootEvents: boolean;
}): ViewSource<TracesDb, "e"> {
  let events = getClickhouseKysely().selectFrom("events as e");
  for (const { conjuncts } of filters.filter((f) => !f.pruning)) {
    for (const conjunct of conjuncts) events = events.where(conjunct);
  }
  events = events.$call(
    within(column("e.start_time"), window, { bind: "utc" }),
  );

  let joined = events.$if(joinsScores, (qb) => {
    const withScores = qb
      .innerJoin("scores", (join) =>
        join.on((eb) =>
          eventsTracesScoresJoin(eb, { liveScoresOnly: skipScoresFinal }),
        ),
      )
      .$call(within(column("scores.timestamp"), window, { bind: "utc" }));
    return withScores.$call(
      skipScoresFinal
        ? withoutDedup(["scores"], SKIP_SCORES_DEDUP_REASON)
        : dedup(["scores"], "final"),
    );
  });
  for (const { conjuncts } of filters.filter((f) => f.pruning)) {
    for (const conjunct of conjuncts) joined = joined.where(conjunct);
  }
  return restrictToRootEvents
    ? joined.where((eb) => rootEventCondition(eb, window))
    : joined;
}

/**
 * Keeps the traces whose root event starts in the window, since a trace's
 * time is its root event's start (the timestamp of the v1 `traceView`):
 * drops a trace that has events in the window but whose root event starts
 * outside it or is missing. A window
 * without any root event (a project whose events never set
 * `parent_span_id`) keeps every trace.
 */
function rootEventCondition(
  eb: EventsExpressionBuilder,
  window: InclusiveTimeWindow,
): Expression<SqlBool> {
  return eb.or([
    eb("e.trace_id", "in", rootEventTraceIds(window)),
    eb.not(eb.exists(rootEventTraceIds(window).limit(literal(1)))),
  ]);
}

/**
 * The traces whose root event starts in the window. A new tree per call,
 * since the condition reads it twice. It reads no truncated column, so it
 * stays on `events_core` when a metadata filter routes the outer read to
 * `events_full`.
 */
function rootEventTraceIds(window: InclusiveTimeWindow) {
  return getClickhouseKysely()
    .selectFrom("events as e")
    .select("e.trace_id")
    .where((eb) => eventsIsRootObservation(eb))
    .$call(within(column("e.start_time"), window, { bind: "utc" }));
}

/**
 * A dimension of the single-level select or the inner select of a
 * two-level one. In the inner select, whose rows are one per trace, it is
 * its per-trace value, or `any(<row value>)` for the group key `id`.
 */
function astTracesDimension(
  dimension: AppliedDimensionType,
  level: QueryLevel,
): AliasableExpression<unknown> {
  const entry = eventsTracesDimension(dimension.name);
  if (level === "single") return entry.expression(tracesEb);
  if (entry.perTrace) return entry.perTrace(tracesEb);
  return atLevel(entry.expression(tracesEb), "two");
}

/**
 * A measure in the inner select of a two-level query, already one value per
 * trace. The `scores` measure reads a builder typed with the `scores`
 * join, which the query adds for it. Throws at level `single`: a
 * single-level query has no measure, since every measure is a per-trace
 * aggregate (`canUseSingleLevelQuery`).
 */
function astTracesMeasure(
  metric: AppliedMetricType,
  level: QueryLevel,
): AliasableExpression<unknown> {
  if (level === "single") {
    throw new QueryCompileError(
      `Measure "${metric.measureName}" aggregates per trace, so it needs a two-level query.`,
    );
  }
  const entry = eventsTracesMeasure(metric.measureName, metric.aggregation);
  if ("relationTable" in entry) {
    return entry.expression(expressionBuilder<TracesDb, "e" | "scores">());
  }
  return entry.expression(tracesEb);
}

/**
 * A trace's time bucket in a two-level query: the bucket its root event
 * starts in, so a trace whose events cross a bucket boundary lands where it
 * started. A trace without a root event in the window takes its earliest
 * event's bucket.
 */
function rootEventTimeBucket(eb: TracesBuilder, bucketOf: TimeBucketOf) {
  return ifNull(
    anyIf(
      toNullable(bucketOf(eb.ref("e.start_time"))),
      eventsIsRootObservation(eb),
    ),
    eb.fn.min(bucketOf(eb.ref("e.start_time"))),
  );
}
