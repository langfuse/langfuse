import { InvalidRequestError } from "../../../errors/InvalidRequestError";
import { POSITION_IN_TRACE_EXPORT_MESSAGE } from "../../../features/batchExport/types";
import type { TracingSearchType } from "../../../interfaces/search";
import {
  conditionFromFilter,
  fromFilterState,
} from "../../../query-ast/filterStateCodec";
import type {
  PredicateAnd,
  PredicateCondition,
  PredicateSearch,
} from "../../../query-ast/predicate";
import type { FilterCondition } from "../../../types";
import { compileClickhouseQuery } from "../../query-ast/compile";
import { getClickhouseKysely } from "../../query-ast/dialect";
import { limitBy, toStartOfMinute } from "../../query-ast/extensions";
import { eventsFieldSetKeys } from "../../repositories/events-field-sets";
import {
  lowerEventsPredicate,
  lowerEventsSearch,
} from "../../repositories/events-predicate";
import { lowerEventsScoreCondition } from "../../repositories/events-score-predicate";
import { eventsRowFieldSelects } from "../../repositories/events-selects";
import { eventsTableUiColumnDefinitions } from "../../tableMappings/mapEventsTable";
import type { EventsQueryBuilder } from "./event-query-builder";
import { buildEventsObservationRowSelection } from "./events-observation-row-selection";
import {
  assertEventsRowSelectionLowerable,
  type EventsObservationFilterGroups,
  groupEventsObservationFilters,
  resolveLegacyScoreFilterColumn,
  startTimeBoundsOf,
  startTimeFromOf,
  withoutPositionInTrace,
} from "../../repositories/events-row-selection";
import { shouldSkipScoresDedup } from "../../clickhouse/queryOptions";
import {
  observationScoresAggregate,
  traceScoresAggregate,
} from "../../repositories/events-score-aggregates";

export type EventsStreamQueryInput = {
  projectId: string;
  cutoffCreatedAt?: Date;
  filter: FilterCondition[] | null;
  searchQuery?: string;
  searchType?: TracingSearchType[];
  rowLimit: number;
};

export type EventsStreamQuery = {
  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  queryBuilder: EventsQueryBuilder;
};

/** The compiled blob-export read, and its lower `startTime` bound as text. */
type EventsBlobExportStreamQuery = {
  query: string;
  params: Record<string, unknown>;
  startTimeFrom: string | null;
};

/** `filterConditions` and, when set, the cutoff as `startTime <`. */
const withCutoff = (
  filterConditions: FilterCondition[],
  cutoffCreatedAt: Date | undefined,
): FilterCondition[] =>
  cutoffCreatedAt
    ? [
        ...filterConditions,
        {
          column: "startTime",
          operator: "<",
          value: cutoffCreatedAt,
          type: "datetime",
        },
      ]
    : filterConditions;

/**
 * Throws `InvalidRequestError` when `filter` holds a `positionInTrace` leaf:
 * the export reads rows without the trace window that leaf needs, so
 * applying the rest would export more rows than the filter selects.
 */
const assertNoPositionInTrace = (filter: FilterCondition[]): void => {
  if (filter.some((leaf) => leaf.type === "positionInTrace")) {
    throw new InvalidRequestError(POSITION_IN_TRACE_EXPORT_MESSAGE);
  }
};

/**
 * Builds the common event selection used by streaming consumers.
 *
 * The returned builder is intentionally unprojected so each consumer can
 * select its own row shape. Callers must add a field set or raw selection
 * before building the query.
 *
 * Score filters are applied by the shared row-selection planner. Comment
 * filters must be resolved to event IDs before reaching this builder.
 */
export const buildEventsStreamQuery = ({
  projectId,
  cutoffCreatedAt,
  filter,
  searchQuery,
  searchType,
  rowLimit,
}: EventsStreamQueryInput): EventsStreamQuery => {
  const { queryBuilder } = buildEventsObservationRowSelection({
    projectId,
    filter: withCutoff(withoutPositionInTrace(filter), cutoffCreatedAt),
    searchQuery,
    searchType,
  });

  queryBuilder
    .whereRaw("e.is_deleted = 0")
    .orderByDefault()
    .limitBy("e.span_id", "e.project_id")
    .limit(rowLimit);

  return { queryBuilder };
};

/**
 * The batch export read of events: every observation matching `filter`, the
 * cutoff and the search, with the export field set, metadata, full I/O and
 * both score aggregates, newest first and at most `rowLimit` rows.
 *
 * Input: `filter` as stored on the export; comment filters must already be
 * resolved to event IDs.
 *
 * Output: the compiled query and `startTimeFrom`, the filters' lower
 * `startTime` bound as ClickHouse text (or null), which bounds both score
 * scans here and the caller's distinct-score-names read.
 *
 * Behavior: observation-score filters match a score at observation or trace
 * level (`events-score-predicate.ts`). Both score aggregates are always
 * joined and read every score name, since the export projects them all.
 *
 * Errors: `InvalidRequestError` for a `positionInTrace` filter, a search
 * without a search type, or a score filter of the wrong type or operator;
 * `QueryCompileError` for an unresolved comment filter or a filter the
 * events predicate cannot lower.
 */
export const buildEventsBlobExportStreamQuery = ({
  projectId,
  cutoffCreatedAt,
  filter,
  searchQuery,
  searchType,
  rowLimit,
}: EventsStreamQueryInput): EventsBlobExportStreamQuery => {
  const filterConditions = filter ?? [];
  assertNoPositionInTrace(filterConditions);
  const filterGroups = groupEventsObservationFilters(
    withCutoff(filterConditions, cutoffCreatedAt),
  );
  assertEventsRowSelectionLowerable(filterGroups, searchQuery, searchType);
  const { predicate, search } = fromFilterState({
    filter: filterGroups.events,
    searchQuery,
    searchType,
  });
  const startTimeFrom = startTimeFromOf(startTimeBoundsOf(predicate));
  const query = blobExportRowsQuery({
    predicate,
    search,
    scoreConditions: scoreConditionsOf(filterGroups),
    startTimeFrom,
    skipScoresDedup: shouldSkipScoresDedup(projectId),
    rowLimit,
  });
  const { sql, params } = compileClickhouseQuery(query, projectId);
  return { query: sql, params, startTimeFrom };
};

/**
 * The export rows, uncompiled: events with both score aggregates joined,
 * filtered by `predicate`, `scoreConditions` and `search`, newest first, one
 * row per span, at most `rowLimit`.
 */
function blobExportRowsQuery({
  predicate,
  search,
  scoreConditions,
  startTimeFrom,
  skipScoresDedup,
  rowLimit,
}: {
  predicate: PredicateAnd;
  search: PredicateSearch | undefined;
  scoreConditions: PredicateCondition[];
  startTimeFrom: string | null;
  skipScoresDedup: boolean;
  rowLimit: number;
}) {
  return (
    getClickhouseKysely()
      .with("scores_agg", (qb) =>
        observationScoresAggregate(qb, {
          startTimeFrom,
          skipDedup: skipScoresDedup,
        }),
      )
      .with("trace_scores_agg", (qb) =>
        traceScoresAggregate(qb, {
          startTimeFrom,
          skipDedup: skipScoresDedup,
        }),
      )
      .selectFrom("events as e")
      // On the trace too, unlike the planner's join on `s.observation_id` alone.
      .leftJoin("scores_agg as s", (join) =>
        join
          .onRef("s.trace_id", "=", "e.trace_id")
          .onRef("s.observation_id", "=", "e.span_id"),
      )
      .leftJoin("trace_scores_agg as ts", (join) =>
        join
          .onRef("ts.trace_id", "=", "e.trace_id")
          .onRef("ts.project_id", "=", "e.project_id"),
      )
      .select(eventsRowFieldSelects(eventsFieldSetKeys("export", "metadata")))
      .select([
        "e.input as input",
        "e.output as output",
        "s.scores_avg as scores_avg",
        "s.score_categories as score_categories",
        "s.score_categories_tuples as score_categories_tuples",
        "ts.scores_avg as trace_scores_avg",
        "ts.score_categories_tuples as trace_score_categories_tuples",
      ])
      .$if(predicate.children.length > 0, (qb) =>
        qb.where((eb) => lowerEventsPredicate(eb, predicate)),
      )
      .$if(scoreConditions.length > 0, (qb) =>
        qb.where((eb) =>
          eb.and(
            scoreConditions.map((condition) =>
              lowerEventsScoreCondition(eb, condition, ["s", "ts"]),
            ),
          ),
        ),
      )
      .$if(search !== undefined, (qb) =>
        qb.where((eb) => lowerEventsSearch(eb, search!)),
      )
      .orderBy("e.project_id", "desc")
      .orderBy((eb) => toStartOfMinute(eb.ref("e.start_time")), "desc")
      .orderBy("e.start_time", "desc")
      .$call(
        limitBy({
          count: 1,
          columns: (eb) => [eb.ref("e.span_id"), eb.ref("e.project_id")],
        }),
      )
      .limit(rowLimit)
  );
}

/**
 * The score filters as predicate conditions, observation scores before trace
 * scores; the legacy `scores` column resolves to the typed score field of
 * its filter type.
 */
function scoreConditionsOf(filterGroups: EventsObservationFilterGroups) {
  return [...filterGroups.observationScores, ...filterGroups.traceScores].map(
    (scoreFilter) =>
      conditionFromFilter({
        ...scoreFilter,
        column: resolveLegacyScoreFilterColumn(
          scoreFilter,
          eventsTableUiColumnDefinitions,
        ),
      }),
  );
}
