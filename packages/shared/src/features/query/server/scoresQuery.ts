/**
 * Dashboard charts over scores: the v2 `scores-numeric`, `scores-boolean`
 * and `scores-categorical` views and the internal listable-count view.
 *
 * - Data: one row per score of the view's data types in the time range. A
 *   chart groups them by score fields (name, source, data type, evaluator)
 *   and by fields of the scored trace or observation, and measures the
 *   score count and value.
 * - Joins: a trace or observation field joins the events of the scored
 *   trace or observation; a filter alone on a trace field narrows the
 *   scores to the matching traces without a join.
 * - Single level: one select aggregates the scores when no join is needed.
 * - Two levels: with a join, an inner select builds one row per score, so
 *   a score that matches several events counts once, and an outer select
 *   aggregates those rows.
 */
import { type InclusiveTimeWindow } from "../../../query-ast/timeWindow";
import type {
  AliasableExpression,
  SelectQueryBuilder,
  Expression,
  SqlBool,
} from "kysely";
import type { PredicateCondition } from "../../../query-ast/predicate";
import type { FieldLowering } from "../../../server/repositories/events-predicate-fields";
import {
  SCORE_V2_RELATIONS,
  scoresNumericViewV2,
  scoresCategoricalViewV2,
  scoresBooleanViewV2,
  scoresListableCountViewV2,
} from "../dataModel";
import type { ViewDeclarationType } from "../types";
import {
  SEGMENT_FILTER,
  scoresExpressionBuilder,
  scoreDimension,
  type ScoresBuilder,
  scoreMeasure,
  scoreFilterLowering,
} from "./scoresRegistry";
import { conditionFromFilter } from "../../../query-ast/filterStateCodec";
import { getClickhouseKysely } from "../../../server/query-ast/dialect";
import type { ClickHouseDatabase } from "../../../server/query-ast/schema";
import { lowerFieldCondition } from "../../../server/repositories/events-predicate";
import {
  eventsTraceAttributes,
  TRACE_ATTRIBUTE_COLUMNS,
} from "./eventsTraceAttributes";
import {
  dedup,
  withoutDedup,
  utcDateTime,
} from "../../../server/query-ast/extensions";
import { SKIP_SCORES_DEDUP_REASON } from "../../../server/clickhouse/queryOptions";
import {
  defineAstView,
  type PlanInput,
  type ViewPlan,
  type ViewSource,
} from "./astViewQuery";
import type { QueryLevel } from "./registryEntry";
import {
  type AppliedDimensionType,
  type AppliedMetricType,
  type FilterColumn,
  atLevel,
  canUseSingleLevelQuery,
} from "./viewQuerySteps";

/**
 * A dashboard filter on a v2 score view: the lowering and condition, the
 * dimension it names (none for `timestamp` and `metadata`), and that
 * dimension's relation (none for a `scores` column).
 */
type ScoresFilter = {
  lowering: FieldLowering<ScoresBuilder>;
  condition: PredicateCondition;
  dimension: string | undefined;
  relation: string | undefined;
};

/** A relation the v2 score views join. */
type ScoreRelation =
  (typeof SCORE_V2_RELATIONS)[keyof typeof SCORE_V2_RELATIONS];

const SCORE_RELATIONS: readonly ScoreRelation[] =
  Object.values(SCORE_V2_RELATIONS);

const SCORE_TRACES = SCORE_V2_RELATIONS.traces;

const SCORE_OBSERVATIONS = SCORE_V2_RELATIONS.observations;

/** The query's level and the relations the source joins, in order. */
type ScoresPlan = ViewPlan & { joined: ScoreRelation[] };

/**
 * What the parts of the v2 score query's FROM and WHERE read: the query's
 * time window, its dashboard filters and the view's segments.
 */
type ScoresSourceScope = {
  window: InclusiveTimeWindow;
  filters: ScoresFilter[];
  segments: ViewDeclarationType["segments"];
};

/**
 * The v2 score views on the query AST: their entries from
 * `scoresRegistry.ts`, their filters lowered by `lowerFieldCondition`.
 *
 * Rows: the scores in the query window and its segments, one inner row per
 * score. Rows flagged deleted are read, as the SQL-text builder does.
 *
 * Relations: those of the output and of the filters, of two:
 * - `events_observations` joins `events as e` on the score's observation,
 *   with `e.start_time` in the query window;
 * - `events_traces` joins the trace attributes (`eventsTraceAttributes`)
 *   of the traces that have a score passing the query's score filters.
 *   When the query only filters on it, it becomes a semi-join instead:
 *   `scores.trace_id in (<ids of matching traces>)`, last in WHERE.
 *
 * Plan: the relations the source joins, in order of first use (entity
 * bucket, dimensions, measures, filters).
 *
 * Level: single-level only without a join, whatever
 * `enableSingleLevelOptimization` says: a join can match several rows per
 * score, so the inner select groups by score to count each score once.
 *
 * Source: `from scores [final]`. The entries read every relation through one
 * builder detached from the query (`scoresExpressionBuilder`), since the
 * query adds its joins conditionally.
 */
export const scoresAstView = defineAstView<
  ClickHouseDatabase,
  "scores",
  ScoresFilter,
  ScoresPlan
>({
  serves: [
    scoresNumericViewV2,
    scoresCategoricalViewV2,
    scoresBooleanViewV2,
    scoresListableCountViewV2,
  ],
  lowerFilter: lowerScoresFilter,
  plan: planScoresJoins,
  source: ({ window, filters, plan, ctx, view, dimensions, bucket }) =>
    astScoresSource({
      window,
      filters,
      joined: plan.joined,
      skipScoresFinal: ctx.skipScoresFinal,
      segments: view.segments,
      traceDimensions: [
        ...dimensions.map((d) => d.name),
        ...(bucket.type === "entity" ? [bucket.field] : []),
      ],
    }),
  dimension: astScoresDimension,
  measure: astScoresMeasure,
  bucketValues: () => {
    const eb = scoresExpressionBuilder();
    return {
      time: eb.ref("scores.timestamp"),
      entity: (field) => scoreDimension(field).expression(eb),
    };
  },
  perEntity: { keys: ["scores.project_id", "scores.id"], alias: "per_score" },
});

/**
 * A dashboard filter on `column`, with the dimension it names and that
 * dimension's relation.
 */
function lowerScoresFilter(
  column: FilterColumn,
  condition: PredicateCondition,
  view: ViewDeclarationType,
): ScoresFilter {
  const dimension = column.kind === "dimension" ? column.name : undefined;
  return {
    lowering: scoreFilterLowering(column),
    condition,
    dimension,
    relation: dimension ? view.dimensions[dimension].relationTable : undefined,
  };
}

/**
 * The relations the source joins, and the level. They are the output's
 * relations, then the filters'; the trace relation is semi-joined instead
 * when only filters read it. Single-level only without a join.
 */
function planScoresJoins({
  dimensions,
  metrics,
  relations: outputRelations,
  filterRelations,
}: PlanInput<ScoresFilter>): ScoresPlan {
  const relations = new Set([...outputRelations, ...filterRelations]);
  const semiJoinsTraces =
    relations.has(SCORE_TRACES) && !outputRelations.has(SCORE_TRACES);
  const joined = [...relations]
    .filter((relation) => !(semiJoinsTraces && relation === SCORE_TRACES))
    .flatMap((relation) => SCORE_RELATIONS.filter((r) => r === relation));
  return {
    level:
      joined.length === 0 && canUseSingleLevelQuery(dimensions, metrics)
        ? "single"
        : "two",
    joined,
  };
}

/**
 * The FROM, JOINs and WHERE of the v2 score query: {@link scoresJoins}
 * `where` {@link scoresWhere} `[final]`. `traceDimensions` are the output
 * dimensions, whose trace attributes the trace join selects.
 */
function astScoresSource({
  window,
  filters,
  joined,
  skipScoresFinal,
  segments,
  traceDimensions,
}: {
  window: InclusiveTimeWindow;
  filters: ScoresFilter[];
  joined: ScoreRelation[];
  skipScoresFinal: boolean;
  segments: ViewDeclarationType["segments"];
  traceDimensions: string[];
}): ViewSource<ClickHouseDatabase, "scores"> {
  const scope: ScoresSourceScope = { window, filters, segments };
  const filtered = whereAll(
    scoresJoins(scope, joined, traceDimensions),
    scoresWhere(scope, joined),
  );
  return filtered.$call(
    skipScoresFinal
      ? withoutDedup(["scores"], SKIP_SCORES_DEDUP_REASON)
      : dedup(["scores"], "final"),
  );
}

/**
 * `from scores [inner join <relation> on …]…`, one join per relation in
 * `joined`, in order. The trace join selects the trace columns of
 * `traceDimensions` and of the trace filters.
 */
function scoresJoins(
  scope: ScoresSourceScope,
  joined: ScoreRelation[],
  traceDimensions: string[],
): ViewSource<ClickHouseDatabase, "scores"> {
  const db = getClickhouseKysely();
  let source = db.selectFrom("scores");
  for (const relation of joined) {
    source = source
      // … inner join events as e on <score's observation>
      .$if(relation === SCORE_OBSERVATIONS, (qb) =>
        qb.innerJoin("events as e", (join) =>
          join
            .onRef("scores.project_id", "=", "e.project_id")
            .onRef("scores.trace_id", "=", "e.trace_id")
            .onRef("scores.observation_id", "=", "e.span_id"),
        ),
      )
      // … inner join (select * from (<trace attributes>) as events_traces_all
      // where events_traces_all.id in (<scored trace ids>)) as events_traces on …
      .$if(relation === SCORE_TRACES, (qb) =>
        qb.innerJoin(
          db
            .selectFrom(
              traceAttributesFor(scope.window, [
                ...traceDimensions,
                ...traceFilterDimensions(scope.filters),
              ]).as("events_traces_all"),
            )
            .selectAll()
            .where("events_traces_all.id", "in", scoredTraceIds(scope))
            .as("events_traces"),
          (join) =>
            join
              .onRef("scores.trace_id", "=", "events_traces.id")
              .onRef("scores.project_id", "=", "events_traces.project_id"),
        ),
      );
  }
  return source;
}

/**
 * The WHERE conjuncts of the v2 score query: `<filters> and <window> and
 * <segment> [and e.start_time between <from> and <to>] [and <trace
 * semi-join>]`. Trace filters move into the {@link traceSemiJoin} when
 * `joined` lacks the trace relation, and the observation window applies when
 * it has the observation relation.
 */
function scoresWhere(scope: ScoresSourceScope, joined: ScoreRelation[]) {
  const eb = scoresExpressionBuilder();
  const semiJoinsTraces =
    !joined.includes(SCORE_TRACES) && scope.filters.some(isTraceFilter);
  return [
    ...lowerScoreFilters(
      scope.filters.filter((f) => !(semiJoinsTraces && isTraceFilter(f))),
    ),
    ...scoreWindowAndSegment(scope),
    ...(joined.includes(SCORE_OBSERVATIONS)
      ? [
          eb("e.start_time", ">=", utcDateTime(scope.window.from)),
          eb("e.start_time", "<=", utcDateTime(scope.window.to)),
        ]
      : []),
    ...(semiJoinsTraces ? [traceSemiJoin(scope)] : []),
  ];
}

/**
 * `scores.trace_id in (select events_traces.id from (<trace attributes>) as
 * events_traces where <trace filters> and events_traces.id in (<scored trace
 * ids>))`
 */
function traceSemiJoin(scope: ScoresSourceScope) {
  const eb = scoresExpressionBuilder();
  return eb(
    "scores.trace_id",
    "in",
    whereAll(
      getClickhouseKysely()
        .selectFrom(
          traceAttributesFor(
            scope.window,
            traceFilterDimensions(scope.filters),
          ).as("events_traces"),
        )
        .select("events_traces.id"),
      [
        ...lowerScoreFilters(scope.filters.filter(isTraceFilter)),
        eb("events_traces.id", "in", scoredTraceIds(scope)),
      ],
    ),
  );
}

/**
 * `select scores.trace_id from scores where <score filters> and <window> and
 * <segment>`, without FINAL: it only narrows trace ids.
 */
function scoredTraceIds(scope: ScoresSourceScope) {
  return whereAll(
    getClickhouseKysely()
      .selectFrom("scores")
      .select("scores.trace_id")
      .$call(
        withoutDedup(
          ["scores"],
          "narrows trace ids only; the outer scores read states its own dedup",
        ),
      ),
    [
      ...lowerScoreFilters(
        scope.filters.filter((f) => f.relation === undefined),
      ),
      ...scoreWindowAndSegment(scope),
    ],
  );
}

/** The trace attributes subquery with the columns `dimensions` read. */
function traceAttributesFor(window: InclusiveTimeWindow, dimensions: string[]) {
  return eventsTraceAttributes(
    window,
    TRACE_ATTRIBUTE_COLUMNS.filter((column) =>
      dimensions.some((d) => scoreDimension(d).traceColumn === column),
    ),
  );
}

/** The dimensions the trace filters in `filters` name. */
function traceFilterDimensions(filters: ScoresFilter[]) {
  return filters.flatMap((f) =>
    isTraceFilter(f) && f.dimension ? [f.dimension] : [],
  );
}

function isTraceFilter(filter: ScoresFilter) {
  return filter.relation === SCORE_TRACES;
}

/** Each of `filters` as its WHERE conjuncts, in order. */
function lowerScoreFilters(filters: ScoresFilter[]) {
  const eb = scoresExpressionBuilder();
  return filters.flatMap((f) =>
    lowerFieldCondition(eb, f.lowering, f.condition),
  );
}

/** `scores.timestamp between <from> and <to> and <segment>` */
function scoreWindowAndSegment({ window, segments }: ScoresSourceScope) {
  const eb = scoresExpressionBuilder();
  return [
    eb("scores.timestamp", ">=", utcDateTime(window.from)),
    eb("scores.timestamp", "<=", utcDateTime(window.to)),
    ...segments.flatMap((segment) =>
      lowerFieldCondition(eb, SEGMENT_FILTER, conditionFromFilter(segment)),
    ),
  ];
}

/** `query` with each of `conditions` ANDed to its WHERE, in order. */
function whereAll<DB, TB extends keyof DB, O>(
  query: SelectQueryBuilder<DB, TB, O>,
  conditions: ReadonlyArray<Expression<SqlBool>>,
): SelectQueryBuilder<DB, TB, O> {
  let filtered = query;
  for (const condition of conditions) filtered = filtered.where(condition);
  return filtered;
}

/**
 * A dimension of the single-level select or the inner select of a
 * two-level one, read through the detached builder.
 */
function astScoresDimension(
  dimension: AppliedDimensionType,
  level: QueryLevel,
): AliasableExpression<unknown> {
  return atLevel(
    scoreDimension(dimension.name).expression(scoresExpressionBuilder()),
    level,
  );
}

/** A measure's value at `level`, read through the detached builder. */
function astScoresMeasure(metric: AppliedMetricType, level: QueryLevel) {
  return scoreMeasure(scoresExpressionBuilder(), metric.measureName, level);
}
