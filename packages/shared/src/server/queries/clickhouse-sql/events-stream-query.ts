import { InvalidRequestError } from "../../../errors/InvalidRequestError";
import { POSITION_IN_TRACE_EXPORT_MESSAGE } from "../../../features/batchExport/types";
import type { TracingSearchType } from "../../../interfaces/search";
import {
  conditionFromFilter,
  fromFilterState,
} from "../../../query-ast/filterStateCodec";
import type {
  PredicateAnd,
  PredicateSearch,
} from "../../../query-ast/predicate";
import {
  AliasNode,
  FromNode,
  IdentifierNode,
  SelectQueryNode,
  TableNode,
  type KyselyPlugin,
  type OperationNode,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type QueryId,
  type RootOperationNode,
} from "kysely";
import type { FilterCondition } from "../../../types";
import { compileClickhouseQuery } from "../../query-ast/compile";
import { getClickhouseKysely } from "../../query-ast/dialect";
import { limitBy, toStartOfMinute } from "../../query-ast/extensions";
import { ClickHouseOperationNodeTransformer } from "../../query-ast/transformer";
import { eventsFieldSetKeys } from "../../repositories/events-field-sets";
import {
  lowerEventsPredicate,
  lowerEventsSearch,
} from "../../repositories/events-predicate";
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
  startTimeLowerBoundOf,
  withoutPositionInTrace,
} from "../../repositories/events-row-selection";
import { shouldSkipScoresDedup } from "../../clickhouse/queryOptions";
import {
  type EventsScorePlan,
  eventsScoreSelects,
  joinEventsScores,
  planEventsScores,
  whereEventsScores,
  withEventsScoreAggregates,
} from "../../repositories/events-score-selection";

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

/** The score columns the export projects, after `input` and `output`. */
const BLOB_EXPORT_SCORE_SELECTS = [
  "scores_avg",
  "score_categories",
  "score_categories_tuples",
  "trace_scores_avg",
  "trace_score_categories_tuples",
] as const;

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
export const buildEventsBlobExportStreamQuery = (
  input: EventsStreamQueryInput,
): EventsBlobExportStreamQuery => {
  const { rows, startTimeFrom } = planEventsBlobExportRows(input);
  const { sql, params } = compileClickhouseQuery(rows, input.projectId);
  return { query: sql, params, startTimeFrom };
};

/**
 * The uncompiled rows query of {@link buildEventsBlobExportStreamQuery} and
 * its `startTimeFrom`, for a caller that selects from it before compiling.
 * The rows query carries {@link ExportRelationNamesPlugin}, so its relations
 * get their `__lf_` names however it is nested. Every relation the caller
 * adds (the rows subquery's alias included) is named with the `__lf_` prefix
 * and listed in `EVENTS_BATCH_EXPORT_RELATION_NAMES`; the "names exactly the
 * listed relations" test checks it. Throws as
 * {@link buildEventsBlobExportStreamQuery} does.
 */
export function planEventsBlobExportRows({
  projectId,
  cutoffCreatedAt,
  filter,
  searchQuery,
  searchType,
  rowLimit,
}: EventsStreamQueryInput) {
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
  const startTimeBounds = startTimeBoundsOf(predicate);
  const rows = blobExportRowsQuery({
    predicate,
    search,
    scores: planEventsScores({
      conditions: scoreConditionsOf(filterGroups),
      sort: undefined,
      selects: BLOB_EXPORT_SCORE_SELECTS,
      observationJoin: "onTraceAndObservation",
      startTimeFrom: startTimeLowerBoundOf(startTimeBounds),
      skipDedup: shouldSkipScoresDedup(projectId),
    }),
    rowLimit,
  }).withPlugin(new ExportRelationNamesPlugin());
  return { rows, startTimeFrom: startTimeFromOf(startTimeBounds) };
}

/** The rows query of {@link planEventsBlobExportRows}, as it returns it. */
export type EventsBlobExportRows = ReturnType<
  typeof planEventsBlobExportRows
>["rows"];

/**
 * The export's name for each relation the shared events and score code
 * writes (`events-score-selection.ts`, `events-score-aggregates.ts`). Score
 * names become output aliases of the formatted export, which drops those
 * equal to a relation name (`EVENTS_BATCH_EXPORT_RELATION_NAMES`), so no
 * score column can shadow one.
 */
const EXPORT_RELATION_NAMES: ReadonlyMap<string, string> = new Map([
  ["e", "__lf_e"],
  ["s", "__lf_s"],
  ["ts", "__lf_ts"],
  ["scores_agg", "__lf_scores_agg"],
  ["trace_scores_agg", "__lf_trace_scores_agg"],
  ["tmp", "__lf_tmp"],
]);

/** The alias the export gives the `scores` table, which the aggregates read unaliased. */
const EXPORT_SCORES_ALIAS = "__lf_scores";

/**
 * Renames the relations of the shared events and score code to their
 * {@link EXPORT_RELATION_NAMES} before the compiler passes run, which then
 * scope, route and type the renamed tree:
 *
 *     with scores_agg as (select … from (select … from scores final) as tmp …)
 *     select … from events as e left join scores_agg as s on s.… = e.…
 *     →  with __lf_scores_agg as (select … from (select … from scores as
 *          __lf_scores final) as __lf_tmp …)
 *        select … from events as __lf_e left join __lf_scores_agg as __lf_s
 *          on __lf_s.… = __lf_e.…
 *
 * The shared code writes the plain names, which the events list keeps; only
 * the export renames them. Renamed: a table or FROM subquery aliased by one
 * of the names, a CTE of one of the names and every table reference to it,
 * every reference qualified by one (`e.col`, `e.*`), and the bare `scores`
 * table, which gets the alias {@link EXPORT_SCORES_ALIAS}. A select output
 * named like one is no relation and stays.
 */
class ExportRelationNamesPlugin implements KyselyPlugin {
  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    return new ExportRelationNamesTransformer().transformNode(args.node);
  }

  async transformResult(args: PluginTransformResultArgs) {
    return args.result;
  }
}

/** `node` renamed to its export name, if it has one. */
const renamedIdentifier = (node: IdentifierNode): IdentifierNode => {
  const renamed = EXPORT_RELATION_NAMES.get(node.name);
  return renamed === undefined ? node : IdentifierNode.create(renamed);
};

/** The bare `scores` table, as `scores AS __lf_scores`. */
const aliasedScoresTable = (node: OperationNode): OperationNode =>
  TableNode.is(node) && node.table.identifier.name === "scores"
    ? AliasNode.create(node, IdentifierNode.create(EXPORT_SCORES_ALIAS))
    : node;

class ExportRelationNamesTransformer extends ClickHouseOperationNodeTransformer {
  // A CTE name, a table reference to a CTE and a reference qualifier.
  protected override transformTable(
    node: TableNode,
    queryId?: QueryId,
  ): TableNode {
    const transformed = super.transformTable(node, queryId);
    const identifier = renamedIdentifier(transformed.table.identifier);
    return identifier === transformed.table.identifier
      ? transformed
      : { ...transformed, table: { ...transformed.table, identifier } };
  }

  // The alias of a table or a FROM subquery, not of a select output.
  protected override transformAlias(
    node: AliasNode,
    queryId?: QueryId,
  ): AliasNode {
    const transformed = super.transformAlias(node, queryId);
    const isRelation =
      TableNode.is(transformed.node) || SelectQueryNode.is(transformed.node);
    return isRelation && IdentifierNode.is(transformed.alias)
      ? AliasNode.create(transformed.node, renamedIdentifier(transformed.alias))
      : transformed;
  }

  protected override transformFrom(
    node: FromNode,
    queryId?: QueryId,
  ): FromNode {
    const transformed = super.transformFrom(node, queryId);
    return FromNode.create(transformed.froms.map(aliasedScoresTable));
  }
}

/**
 * The export rows, uncompiled: events with the score aggregates `scores`
 * joins, filtered by `predicate`, the score conditions and `search`, newest
 * first, one row per span, at most `rowLimit`.
 */
function blobExportRowsQuery({
  predicate,
  search,
  scores,
  rowLimit,
}: {
  predicate: PredicateAnd;
  search: PredicateSearch | undefined;
  scores: EventsScorePlan<(typeof BLOB_EXPORT_SCORE_SELECTS)[number]>;
  rowLimit: number;
}) {
  return withEventsScoreAggregates(getClickhouseKysely(), scores)
    .selectFrom("events as e")
    .$call((qb) => joinEventsScores(qb, scores))
    .select((eb) =>
      eventsRowFieldSelects(eventsFieldSetKeys("export", "metadata"))(eb),
    )
    .select(["e.input as input", "e.output as output"])
    .select(eventsScoreSelects(scores))
    .$if(predicate.children.length > 0, (qb) =>
      qb.where((eb) => lowerEventsPredicate(eb, predicate)),
    )
    .$call((qb) => whereEventsScores(qb, scores))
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
    .limit(rowLimit);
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
