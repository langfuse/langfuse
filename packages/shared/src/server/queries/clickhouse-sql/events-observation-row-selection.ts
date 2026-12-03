import { eventsTableCols } from "../../../eventsTable";
import { InvalidRequestError } from "../../../errors/InvalidRequestError";
import type { OrderByState } from "../../../interfaces/orderBy";
import {
  hasValidTracingSearchTypes,
  TRACING_SEARCH_TYPE_REQUIRED_MESSAGE,
  type TracingSearchType,
} from "../../../interfaces/search";
import {
  fromFilterState,
  type FilterStateCondition,
} from "../../../query-ast/filterStateCodec";
import type {
  PredicateAnd,
  PredicateCondition,
} from "../../../query-ast/predicate";
import {
  eventsPredicateSource,
  resolvePredicateSourceField,
} from "../../../query-ast/sources";
import { findUiColumnMapping } from "../../../tableDefinitions/types";
import type { FilterCondition } from "../../../types";
import { convertDateToClickhouseDateTime } from "../../clickhouse/client";
import { QueryCompileError } from "../../query-ast/errors";
import {
  compileEventsPredicate,
  compileEventsSearch,
  type CompiledEventsCondition,
} from "../../repositories/events-predicate";
import {
  eventsTableUiColumnDefinitions,
  TRACE_SCORES_JOIN_ALIAS,
} from "../../tableMappings/mapEventsTable";
import {
  BooleanObjectFilter,
  CategoryOptionsFilter,
  type Filter,
  FilterList,
  NumberObjectFilter,
} from "./clickhouse-filter";
import { EventsQueryBuilder } from "./event-query-builder";
import {
  createFilterFromFilterState,
  resolveLegacyScoreFilterColumn,
} from "./factory";
import {
  eventsScoresAggregation,
  eventsTracesScoresAggregationFromObservationStart,
} from "./query-fragments";
import {
  planScoreFilterPushdown,
  resolveScoreDataRequirement,
} from "./score-filter-pushdown";
import { clickhouseSearchCondition } from "./search";

const EVENT_SEARCH_COLUMNS = [
  "span_id",
  "name",
  "trace_name",
  "user_id",
  "session_id",
  "trace_id",
] as const;

export const eventSearchCondition = (opts: {
  query?: string;
  searchType?: TracingSearchType[];
}) =>
  clickhouseSearchCondition({
    query: opts.query,
    searchType: opts.searchType,
    tablePrefix: "e",
    searchColumns: EVENT_SEARCH_COLUMNS,
    useEventsTablePath: true,
  });

type EventFilterGroup =
  | "events"
  | "observationScores"
  | "traceScores"
  | "comments";

export type EventsObservationFilterGroups = Record<
  EventFilterGroup,
  FilterCondition[]
>;

export type EventsObservationRowSelectionInput = {
  projectId: string;
  filter: FilterCondition[] | null;
  searchQuery?: string;
  searchType?: TracingSearchType[];
  /** Used to add the required score CTE and keep its source complete. */
  orderBy?: OrderByState;
};

// LFE-10596: in v4 the events table splits scores into observation-scoped
// columns (`s.scores_avg` / `s.score_categories` / `s.score_booleans`, joined
// on span_id) and trace-scoped columns (`ts.*`, joined on trace_id). A
// trace-level score only ever lands in the trace column, so a filter on the
// observation-scoped columns (the customer's saved filter, the sidebar
// "Scores" facets, and the search bar's `scores.` namespace) never matched
// trace-level scores. These helpers make those columns LEVEL-AGNOSTIC: the
// predicate matches if the score is found at observation OR trace level,
// restoring v3 "has it anywhere" semantics. `trace_scores_avg` /
// `trace_score_categories` / `trace_score_booleans` (the search bar's
// `traceScores.`) stay trace-only.
const OBSERVATION_SCORE_FIELDS = {
  "s.scores_avg": `${TRACE_SCORES_JOIN_ALIAS}.scores_avg`,
  "s.score_categories": `${TRACE_SCORES_JOIN_ALIAS}.score_categories`,
  "s.score_booleans": `${TRACE_SCORES_JOIN_ALIAS}.score_booleans`,
} as const;

/** A Filter whose predicate combines its children with a single junction. */
const unionFilter = (filters: Filter[], junction: "AND" | "OR"): Filter => ({
  clickhouseTable: filters[0].clickhouseTable,
  field: filters[0].field,
  operator: filters[0].operator,
  tablePrefix: filters[0].tablePrefix,
  apply() {
    const compiled = filters.map((f) => f.apply());
    return {
      query: `(${compiled.map((c) => `(${c.query})`).join(` ${junction} `)})`,
      params: Object.assign({}, ...compiled.map((c) => c.params)),
    };
  },
});

/**
 * Rewrites an observation-scoped score filter into a level-agnostic union
 * across the observation (`s.`) and trace (`ts.`) score columns. Filters on any
 * other column (including the trace-only `ts.*` columns) are returned as-is.
 *
 * Junction: numeric operators (`= > < >= <=`), categorical `any of`, and
 * boolean `=` are existence checks -> OR. Categorical `none of` and boolean
 * `<>` are exclusions, which over a union must be `NOT-obs AND NOT-trace`
 * (De Morgan), not `NOT(obs OR trace)`, so they use AND.
 */
export const toLevelAgnosticScoreFilter = (filter: Filter): Filter => {
  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  if (filter instanceof NumberObjectFilter && filter.field === "s.scores_avg") {
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    const traceFilter = new NumberObjectFilter({
      clickhouseTable: filter.clickhouseTable,
      field: OBSERVATION_SCORE_FIELDS["s.scores_avg"],
      key: filter.key,
      operator: filter.operator,
      value: filter.value,
      tablePrefix: filter.tablePrefix,
    });
    return unionFilter([filter, traceFilter], "OR");
  }

  if (
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    filter instanceof CategoryOptionsFilter &&
    filter.field === "s.score_categories"
  ) {
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    const traceFilter = new CategoryOptionsFilter({
      clickhouseTable: filter.clickhouseTable,
      field: OBSERVATION_SCORE_FIELDS["s.score_categories"],
      key: filter.key,
      operator: filter.operator,
      values: filter.values,
      tablePrefix: filter.tablePrefix,
    });
    return unionFilter(
      [filter, traceFilter],
      filter.operator === "none of" ? "AND" : "OR",
    );
  }

  if (
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    filter instanceof BooleanObjectFilter &&
    filter.field === "s.score_booleans"
  ) {
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    const traceFilter = new BooleanObjectFilter({
      clickhouseTable: filter.clickhouseTable,
      field: OBSERVATION_SCORE_FIELDS["s.score_booleans"],
      key: filter.key,
      operator: filter.operator,
      value: filter.value,
      tablePrefix: filter.tablePrefix,
    });
    return unionFilter(
      [filter, traceFilter],
      filter.operator === "<>" ? "AND" : "OR",
    );
  }

  return filter;
};

const classifyFilter = (filter: FilterCondition): EventFilterGroup => {
  const filterColumn = resolveLegacyScoreFilterColumn(
    filter,
    eventsTableUiColumnDefinitions,
  );
  const columnDefinition = findUiColumnMapping(
    eventsTableUiColumnDefinitions,
    filterColumn,
  );

  if (columnDefinition?.clickhouseTableName === "comments") {
    return "comments";
  }

  if (
    columnDefinition?.clickhouseSelect.startsWith(`${TRACE_SCORES_JOIN_ALIAS}.`)
  ) {
    return "traceScores";
  }

  if (columnDefinition?.clickhouseSelect.startsWith("s.")) {
    return "observationScores";
  }

  return "events";
};

/**
 * Every events row selection runs it before compiling the filter groups.
 * Throws:
 * - `QueryCompileError` for a comment filter: callers resolve those to event
 *   IDs first (`applyCommentFilters`), so one left over is a caller bug, and
 *   the user sees an internal error, not this message;
 * - `InvalidRequestError` for a search without a search type.
 */
export const assertEventsRowSelectionLowerable = (
  filterGroups: EventsObservationFilterGroups,
  searchQuery: string | undefined,
  searchType: TracingSearchType[] | undefined,
): void => {
  if (filterGroups.comments.length > 0) {
    throw new QueryCompileError(
      "Event comment filters must be resolved before building the ClickHouse row selection.",
    );
  }
  if (!hasValidTracingSearchTypes({ searchQuery, searchType })) {
    throw new InvalidRequestError(TRACING_SEARCH_TYPE_REQUIRED_MESSAGE);
  }
};

export const groupEventsObservationFilters = (
  filter: FilterCondition[] | null,
): EventsObservationFilterGroups => {
  const filterGroups: EventsObservationFilterGroups = {
    events: [],
    observationScores: [],
    traceScores: [],
    comments: [],
  };

  for (const filterItem of filter ?? []) {
    filterGroups[classifyFilter(filterItem)].push(filterItem);
  }

  return filterGroups;
};

/**
 * The row conditions of the events (non-score) filters and the free-text
 * search, each compiled through the events predicate (`undefined` without
 * one), and what they imply for the host query.
 */
export type EventsRowConditions = {
  events?: CompiledEventsCondition;
  search?: CompiledEventsCondition;
  requiresEventsFull: boolean;
  /** The `startTime` bounds of the events filters ({@link startTimeBoundsOf}). */
  startTime: StartTimeBounds;
};

/** `startTime` bounds in epoch ms; a missing side is unbounded. */
export type StartTimeBounds = { from?: number; to?: number };

/** The conditions of `predicate`, a conjunction `fromFilterState` built. */
const predicateConditions = (predicate: PredicateAnd): PredicateCondition[] =>
  predicate.children.filter(
    (child): child is PredicateCondition => child.kind === "condition",
  );

/**
 * The tightest `startTime` bounds among the top-level conditions of
 * `predicate`: the latest `>` / `>=` value and the earliest `<` / `<=`
 * value. Every row matches all of them, so they are sound bounds for the score
 * CTEs and the scan windows.
 */
export const startTimeBoundsOf = (predicate: PredicateAnd): StartTimeBounds => {
  let from: number | undefined;
  let to: number | undefined;
  for (const condition of predicateConditions(predicate)) {
    if (condition.type !== "datetime") continue;
    if (
      resolvePredicateSourceField(eventsPredicateSource, condition.field.id)
        ?.id !== "startTime"
    ) {
      continue;
    }
    const value = new Date(condition.value).getTime();
    if (condition.op === ">" || condition.op === ">=") {
      from = Math.max(from ?? value, value);
    } else {
      to = Math.min(to ?? value, value);
    }
  }
  return { from, to };
};

/** The lower bound of `bounds` as ClickHouse text, if any. */
export const startTimeFromOf = (bounds: StartTimeBounds): string | null =>
  bounds.from === undefined
    ? null
    : convertDateToClickhouseDateTime(new Date(bounds.from));

/** `condition` as a WHERE clause of the raw-SQL builders; none without one. */
export const rowConditionClause = (
  condition: CompiledEventsCondition | undefined,
) => ({
  query: condition?.sql ?? "",
  params: condition?.params,
});

/**
 * `filter` without its `positionInTrace` leaves. They select events by their
 * place in the trace, not by a row condition, so callers of the row-selection
 * planner strip them first and handle them on their own, or drop them.
 */
export const withoutPositionInTrace = (
  filter: FilterCondition[] | null,
): FilterCondition[] =>
  (filter ?? []).filter((leaf) => leaf.type !== "positionInTrace");

/**
 * {@link EventsRowConditions} for the events filters and the search. Both read
 * soft-deleted rows like the rest of the host query; the streams filter
 * `is_deleted` themselves. Throws `QueryCompileError` for a
 * `positionInTrace` leaf the caller did not strip
 * ({@link withoutPositionInTrace}).
 */
export const compileEventsRowConditions = ({
  projectId,
  filter,
  searchQuery,
  searchType,
}: {
  projectId: string;
  filter: FilterStateCondition[];
  searchQuery?: string;
  searchType?: TracingSearchType[];
}): EventsRowConditions => {
  const { predicate, search } = fromFilterState({
    filter,
    searchQuery,
    searchType,
  });
  const events =
    predicate.children.length > 0
      ? compileEventsPredicate(predicate, projectId)
      : undefined;
  const compiledSearch = search
    ? compileEventsSearch(search, projectId)
    : undefined;
  return {
    events,
    search: compiledSearch,
    requiresEventsFull: Boolean(
      events?.requiresEventsFull || compiledSearch?.requiresEventsFull,
    ),
    startTime: startTimeBoundsOf(predicate),
  };
};

/**
 * The score level `orderBy` sorts by: `trace` for a column read from the
 * trace score aggregate (`ts.`), `observation` for any other score column
 * (`s.`), `undefined` when it does not sort by a score.
 */
const scoreOrderLevelOf = (
  orderBy: OrderByState | undefined,
): "observation" | "trace" | undefined => {
  const orderByColumn = findUiColumnMapping(
    eventsTableUiColumnDefinitions,
    orderBy?.column,
  );
  if (orderByColumn?.clickhouseTableName !== "scores") return undefined;
  return orderByColumn.clickhouseSelect.startsWith(
    `${TRACE_SCORES_JOIN_ALIAS}.`,
  )
    ? "trace"
    : "observation";
};

/**
 * The score filters of `filterGroups` (observation scores, then trace
 * scores) as a level-agnostic WHERE filter and the raw score rows pushdown
 * for the score CTEs.
 *
 * Legacy route: unlike {@link compileEventsRowConditions}, the score filters
 * still render as `FilterList` text, because the level-agnostic rewrite and
 * the score-CTE pushdown have no query-AST counterpart yet. This function
 * moves onto the AST once they do.
 */
const compileScoreRowConditions = ({
  filterGroups,
  ordersByScore,
}: {
  filterGroups: EventsObservationFilterGroups;
  ordersByScore: boolean;
}) => {
  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  const rawScoreFilters = createFilterFromFilterState(
    [...filterGroups.observationScores, ...filterGroups.traceScores],
    eventsTableUiColumnDefinitions,
    eventsTableCols,
  );
  return {
    // Observation-scoped score filters are rewritten into a level-agnostic
    // union across the obs (`s.`) and trace (`ts.`) score columns, for
    // every caller of this planner (events list, stream).
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    scoreFilter: new FilterList(
      rawScoreFilters.map(toLevelAgnosticScoreFilter),
    ),
    scoreRowsFilter: planScoreFilterPushdown({
      // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
      filters: new FilterList(rawScoreFilters),
      scoreDataRequirement: resolveScoreDataRequirement({
        ordersByScoreData: ordersByScore,
      }),
    }),
  };
};

/**
 * The events query that selects the observation rows matching `filter`, the
 * search and `orderBy`: it sorts the filters into groups, compiles the events
 * filters and the search through the events predicate, and adds the
 * observation and trace score CTEs and joins only when a score filter or a
 * score sort needs them. Throws
 * `InvalidRequestError` for a search without a search type, and
 * `QueryCompileError` for an unresolved comment filter or a leftover
 * `positionInTrace` filter.
 */
export const buildEventsObservationRowSelection = ({
  projectId,
  filter,
  searchQuery,
  searchType,
  orderBy,
}: EventsObservationRowSelectionInput): {
  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  queryBuilder: EventsQueryBuilder;
  filterGroups: EventsObservationFilterGroups;
  rowConditions: EventsRowConditions;
} => {
  const filterGroups = groupEventsObservationFilters(filter);
  assertEventsRowSelectionLowerable(filterGroups, searchQuery, searchType);

  const rowConditions = compileEventsRowConditions({
    projectId,
    filter: filterGroups.events,
    searchQuery,
    searchType,
  });
  const scoreOrderLevel = scoreOrderLevelOf(orderBy);
  const ordersByObservationScore = scoreOrderLevel === "observation";
  const ordersByTraceScore = scoreOrderLevel === "trace";
  const { scoreFilter, scoreRowsFilter } = compileScoreRowConditions({
    filterGroups,
    ordersByScore: scoreOrderLevel !== undefined,
  });
  const startTimeFrom = startTimeFromOf(rowConditions.startTime);
  const hasObservationScoreFilter = filterGroups.observationScores.length > 0;
  const needsObservationScores =
    hasObservationScoreFilter || ordersByObservationScore;
  // Observation score filters are level-agnostic and therefore need both
  // observation and trace aggregates.
  const needsTraceScores =
    filterGroups.traceScores.length > 0 ||
    hasObservationScoreFilter ||
    ordersByTraceScore;
  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  const queryBuilder = new EventsQueryBuilder({ projectId });

  if (needsObservationScores) {
    queryBuilder
      .withCTE(
        "scores_agg",
        eventsScoresAggregation({
          projectId,
          startTimeFrom,
          scoreRowsFilter,
        }),
      )
      .leftJoin("scores_agg AS s", "ON s.observation_id = e.span_id");
  }

  if (needsTraceScores) {
    queryBuilder
      .withCTE(
        "trace_scores_agg",
        eventsTracesScoresAggregationFromObservationStart({
          projectId,
          startTimeFrom,
          hasScoreAggregationFilters: true,
          scoreRowsFilter,
        }),
      )
      .leftJoin(
        `trace_scores_agg AS ${TRACE_SCORES_JOIN_ALIAS}`,
        `ON ${TRACE_SCORES_JOIN_ALIAS}.trace_id = e.trace_id AND ${TRACE_SCORES_JOIN_ALIAS}.project_id = e.project_id`,
      );
  }

  queryBuilder
    .when(rowConditions.requiresEventsFull, (builder) =>
      builder.forceFullTable(),
    )
    .where(rowConditionClause(rowConditions.events))
    .where(scoreFilter.apply())
    .where(rowConditionClause(rowConditions.search));

  return { queryBuilder, filterGroups, rowConditions };
};
