/**
 * Dashboard charts over observations (spans, generations, events), read
 * from the events table: the v2 `observations` view.
 *
 * - Data: one row per observation in the time range. A chart groups them
 *   by observation and trace fields (name, type, model, level, user,
 *   session, tags) and measures latency, tokens, cost, tool calls and
 *   attached scores.
 * - Array dimensions: tool, skill and file names give one row per name;
 *   cost and usage by type give one row per type, with that type's value.
 * - Single level: one select aggregates the observations when every
 *   measure aggregates them directly, such as a count or the total cost
 *   by model.
 * - Two levels: otherwise an inner select builds one row per observation
 *   (per name or type for an array dimension), and an outer select
 *   aggregates those rows. The score count needs it: the scores join
 *   repeats an observation once per score.
 */
import { expressionBuilder, type AliasableExpression } from "kysely";
import { eventsObservationsView } from "../dataModel";
import type {
  PredicateCondition,
  PredicateSearch,
} from "../../../query-ast/predicate";
import { getClickhouseKysely } from "../../../server/query-ast/dialect";
import {
  arrayJoin,
  arrayJoinElements,
  useFinal,
} from "../../../server/query-ast/extensions";
import { latestEventsInPeriod } from "../../../server/query-ast/eventRelations";
import {
  lowerEventsFieldCondition,
  lowerEventsPredicate,
  lowerEventsSearch,
} from "../../../server/repositories/events-predicate";
import { agentScopePredicate } from "../../../server/repositories/events-agent-scope";
import type { AgentScope } from "../../../query-ast/agentScope";
import type { EventsFieldLowering } from "../../../server/repositories/events-predicate-fields";
import {
  eventsObservationsArrayDimension,
  eventsObservationsDimension,
  eventsObservationsFilterLowering,
  eventsObservationsMeasure,
  eventsObservationsScoresJoin,
  type ObservationsDb,
} from "./eventsObservationsRegistry";
import {
  defineAstView,
  levelIfAllowed,
  type ViewPlan,
  type ViewSource,
} from "./astViewQuery";
import { type QueryLevel } from "./registryEntry";
import {
  type AppliedDimensionType,
  type AppliedMetricType,
  type FilterColumn,
  type TimeWindow,
  atLevel,
  pairExpandDimension,
  dimensionAlias,
} from "./viewQuerySteps";

/** A dashboard filter as the events predicate lowering takes it. */
type ObservationsFilter = {
  lowering: EventsFieldLowering;
  condition: PredicateCondition;
};

/** The query's level and its one pairExpand dimension, which the source ARRAY JOINs. */
type ObservationsPlan = ViewPlan & {
  pairDimension: AppliedDimensionType | undefined;
};

/** The builder the view's entries read, detached from the query. */
const observationsEb = expressionBuilder<ObservationsDb, "e">();

/**
 * The v2 observations view on the query AST: its entries from
 * `eventsObservationsRegistry.ts`, its filters lowered by the events
 * predicate lowering.
 *
 * Rows: the observations in the query window, one inner row per
 * observation, narrowed to `ctx.agentScope` when set. Scoped rows settle the
 * latest native-period revision and omit deletion markers before aggregation;
 * unscoped rows retain the native read contract.
 *
 * Relations: those of the output; `scores` joins for the score measure.
 *
 * Plan: the query's one pairExpand dimension, which the source ARRAY JOINs;
 * two throw `InvalidRequestError`.
 *
 * Level: single-level with `enableSingleLevelOptimization` when
 * `canUseSingleLevelQuery` allows it.
 *
 * Source: reads `events_truncated`, so it selects the `events_core` values
 * as the SQL-text builder (`buildSqlText`) does; a filter that needs
 * untruncated values routes it to `events_full`, where the routing pass cuts
 * the selected truncated columns.
 */
export const eventsObservationsAstView = defineAstView<
  ObservationsDb,
  "e",
  ObservationsFilter,
  ObservationsPlan
>({
  serves: [eventsObservationsView],
  lowerFilter: lowerObservationsFilter,
  plan: (input) => ({
    pairDimension: pairExpandDimension(input.dimensions),
    level: levelIfAllowed(input),
  }),
  source: ({ window, filters, relations, ctx, plan }) =>
    astObservationsSource({
      window,
      filters,
      agentScope: ctx.agentScope,
      search: ctx.search,
      joinsScores: relations.has("scores"),
      skipScoresFinal: ctx.skipScoresFinal,
      pairDimension: plan.pairDimension,
    }),
  dimension: astObservationsDimension,
  measure: astObservationsMeasure,
  bucketValues: () => ({
    time: observationsEb.ref("e.start_time"),
    entity: (field) =>
      eventsObservationsDimension(field).expression(observationsEb),
  }),
  perEntity: { keys: ["e.project_id", "e.span_id"], alias: "per_span" },
});

/**
 * A dashboard filter on `column`, lowered by the events predicate lowering.
 * No filter joins a relation: `eventsObservationsFilterLowering` compares
 * `e` columns only.
 */
function lowerObservationsFilter(
  column: FilterColumn,
  condition: PredicateCondition,
): ObservationsFilter {
  return { lowering: eventsObservationsFilterLowering(column), condition };
}

/**
 * The FROM, JOINs, ARRAY JOIN and WHERE of the v2 observations query:
 * `from events_truncated as e [inner join scores [final] on …] [array join …] where
 * [<agent scope> and] <filters> and e.start_time between <from> and <to>
 * [and scores.timestamp between <from> and <to>]`. The agent scope sits in
 * the source, so both aggregation plans and the single-level query read it.
 */
function astObservationsSource({
  window: { from, to },
  filters,
  agentScope,
  search,
  joinsScores,
  skipScoresFinal,
  pairDimension,
}: {
  window: TimeWindow;
  filters: ObservationsFilter[];
  agentScope?: AgentScope;
  search?: PredicateSearch;
  joinsScores: boolean;
  skipScoresFinal: boolean;
  pairDimension: AppliedDimensionType | undefined;
}): ViewSource<ObservationsDb, "e"> {
  const db = getClickhouseKysely();
  // Scoped rows settle the latest native-period revision before agent and user predicates.
  let events = agentScope
    ? db
        .selectFrom(latestEventsInPeriod(from, to).as("e"))
        .where("e.is_deleted", "=", 0)
    : db.selectFrom("events_truncated as e");
  if (agentScope) {
    events = events.where((eb) =>
      lowerEventsPredicate(eb, agentScopePredicate(agentScope)),
    );
  }
  if (search) events = events.where((eb) => lowerEventsSearch(eb, search));
  const eventsEb = expressionBuilder(events);
  for (const { lowering, condition } of filters) {
    for (const conjunct of lowerEventsFieldCondition(
      eventsEb,
      lowering,
      condition,
    )) {
      events = events.where(conjunct);
    }
  }
  events = events
    .where("e.start_time", ">=", from)
    .where("e.start_time", "<=", to);

  // … inner join scores [final] on <join> … and scores.timestamp between <from> and <to>
  // The builder stays typed over `e` alone; the one measure that reads
  // `scores` builds it from a builder typed with the join
  // (`astObservationsMeasure`).
  const joined = events.$if(joinsScores, (qb) => {
    const withScores = qb
      .innerJoin("scores", (join) =>
        join.on((eb) =>
          eventsObservationsScoresJoin(eb, {
            liveScoresOnly: skipScoresFinal,
          }),
        ),
      )
      .where("scores.timestamp", ">=", from)
      .where("scores.timestamp", "<=", to);
    return skipScoresFinal
      ? withScores
      : withScores.$call(useFinal(["scores"]));
  });

  if (!pairDimension) return joined;
  // … array join <keys> as <alias>, <values> as <valueAlias> …
  const { expression, pairExpand } = eventsObservationsArrayDimension(
    pairDimension.name,
    "pairExpand",
  );
  return joined.$call(
    arrayJoin((eb) => ({
      [dimensionAlias(pairDimension)]: expression(eb),
      [pairExpand.valueAlias]: pairExpand.values(eb),
    })),
  );
}

/**
 * A dimension of the single-level select or the inner select of a
 * two-level one. An exploded dimension, a grouping key of that select, is
 * its bare `arrayJoin(…)`. Other dimensions are `any(…)` in the inner
 * select, whose rows are one per observation.
 */
function astObservationsDimension(
  dimension: AppliedDimensionType,
  level: QueryLevel,
): AliasableExpression<unknown> {
  if (dimension.explodeArray) {
    const { expression } = eventsObservationsArrayDimension(
      dimension.name,
      "explode",
    );
    return arrayJoinElements(expression(observationsEb));
  }
  const value = eventsObservationsDimension(dimension.name).expression(
    observationsEb,
  );
  return atLevel(value, level);
}

/**
 * A measure's value at `level`. A measure that reads a dimension's ARRAY
 * JOIN alias is `any(…)` in the inner select, which groups by observation
 * and not by that alias; the outer select aggregates it.
 */
function astObservationsMeasure(
  metric: AppliedMetricType,
  level: QueryLevel,
): AliasableExpression<unknown> {
  const entry = eventsObservationsMeasure(metric.measureName);
  if ("aggs" in entry) return entry.expression(observationsEb, level);
  if ("relationTable" in entry) {
    // Typed with the scores join, which the query adds for this measure.
    return entry.expression(
      expressionBuilder<ObservationsDb, "e" | "scores">(),
    );
  }
  const value = entry.expression(observationsEb);
  return atLevel(value, level);
}
