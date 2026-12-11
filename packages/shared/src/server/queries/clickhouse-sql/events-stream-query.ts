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
import {
  AliasNode,
  IdentifierNode,
  TableNode,
  type KyselyPlugin,
  type OperationNode,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type QueryId,
  type ReferenceNode,
  type RootOperationNode,
} from "kysely";
import type { FilterCondition } from "../../../types";
import {
  compileClickhouseQuery,
  type ClickhouseCompilable,
  type ClickhouseCompileOptions,
  type CompiledClickhouseQuery,
} from "../../query-ast/compile";
import { getClickhouseKysely } from "../../query-ast/dialect";
import { limitBy, toStartOfMinute } from "../../query-ast/extensions";
import { ClickHouseOperationNodeTransformer } from "../../query-ast/transformer";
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
export const buildEventsBlobExportStreamQuery = (
  input: EventsStreamQueryInput,
): EventsBlobExportStreamQuery => {
  const { rows, startTimeFrom } = planEventsBlobExportRows(input);
  const { sql, params } = compileEventsBlobExport(rows, input.projectId);
  return { query: sql, params, startTimeFrom };
};

/**
 * The uncompiled rows query of {@link buildEventsBlobExportStreamQuery} and
 * its `startTimeFrom`, for a caller that selects from it before compiling
 * through {@link compileEventsBlobExport}. Throws as that function does.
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
  const startTimeFrom = startTimeFromOf(startTimeBoundsOf(predicate));
  const rows = blobExportRowsQuery({
    predicate,
    search,
    scoreConditions: scoreConditionsOf(filterGroups),
    startTimeFrom,
    skipScoresDedup: shouldSkipScoresDedup(projectId),
    rowLimit,
  });
  return { rows, startTimeFrom };
}

/** The rows query of {@link planEventsBlobExportRows}, as it returns it. */
export type EventsBlobExportRows = ReturnType<
  typeof planEventsBlobExportRows
>["rows"];

/**
 * Compiles an export query that reads {@link EventsBlobExportRows}, with the
 * relation `e` renamed by {@link ExportEventsRelationPlugin}. Every relation
 * the export query adds (the rows subquery's alias included) is named with
 * the `__lf_` prefix and listed in `EVENTS_BATCH_EXPORT_RELATION_NAMES`; the
 * "names exactly the listed relations" test checks it.
 */
export function compileEventsBlobExport(
  query: ClickhouseCompilable,
  projectId: string,
  options?: ClickhouseCompileOptions,
): CompiledClickhouseQuery {
  return compileClickhouseQuery(
    query.withPlugin(new ExportEventsRelationPlugin()),
    projectId,
    undefined,
    options,
  );
}

/**
 * The events relation's name in the export. Score names become output
 * aliases of the formatted export, which drops those equal to a relation
 * name (`EVENTS_BATCH_EXPORT_RELATION_NAMES`), so no score column can
 * shadow it.
 */
const EXPORT_EVENTS_RELATION = "__lf_e";

/**
 * Renames the relation `e` to {@link EXPORT_EVENTS_RELATION} before the
 * compiler passes run, which then scope, route and type the renamed tree:
 *
 *     from events as e where e.name = …
 *     →  from events as __lf_e where __lf_e.name = …
 *
 * The shared events selects and predicates write `e.…`; only the export
 * renames it. Renamed: a table aliased `e` and every reference qualified by
 * `e` (`e.col`, `e.*`). A select output named `e` is no relation and stays.
 */
class ExportEventsRelationPlugin implements KyselyPlugin {
  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    return new ExportEventsRelationTransformer().transformNode(args.node);
  }

  async transformResult(args: PluginTransformResultArgs) {
    return args.result;
  }
}

/** `e`, the alias the shared events selects and predicates qualify by. */
const isEventsRelation = (node: OperationNode): boolean =>
  IdentifierNode.is(node) && node.name === "e";

class ExportEventsRelationTransformer extends ClickHouseOperationNodeTransformer {
  protected override transformAlias(
    node: AliasNode,
    queryId?: QueryId,
  ): AliasNode {
    const transformed = super.transformAlias(node, queryId);
    return TableNode.is(transformed.node) && isEventsRelation(transformed.alias)
      ? AliasNode.create(
          transformed.node,
          IdentifierNode.create(EXPORT_EVENTS_RELATION),
        )
      : transformed;
  }

  protected override transformReference(
    node: ReferenceNode,
    queryId?: QueryId,
  ): ReferenceNode {
    const transformed = super.transformReference(node, queryId);
    const table = transformed.table;
    return table && isEventsRelation(table.table.identifier)
      ? {
          ...transformed,
          table: {
            ...table,
            table: {
              ...table.table,
              identifier: IdentifierNode.create(EXPORT_EVENTS_RELATION),
            },
          },
        }
      : transformed;
  }
}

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
      .with("__lf_scores_agg", (qb) =>
        observationScoresAggregate(qb, {
          startTimeFrom,
          skipDedup: skipScoresDedup,
        }),
      )
      .with("__lf_trace_scores_agg", (qb) =>
        traceScoresAggregate(qb, {
          startTimeFrom,
          skipDedup: skipScoresDedup,
        }),
      )
      .selectFrom("events as e")
      // On the trace too, unlike the planner's join on `s.observation_id` alone.
      .leftJoin("__lf_scores_agg as __lf_s", (join) =>
        join
          .onRef("__lf_s.trace_id", "=", "e.trace_id")
          .onRef("__lf_s.observation_id", "=", "e.span_id"),
      )
      .leftJoin("__lf_trace_scores_agg as __lf_ts", (join) =>
        join
          .onRef("__lf_ts.trace_id", "=", "e.trace_id")
          .onRef("__lf_ts.project_id", "=", "e.project_id"),
      )
      .select((eb) =>
        eventsRowFieldSelects(eventsFieldSetKeys("export", "metadata"))(eb),
      )
      .select([
        "e.input as input",
        "e.output as output",
        "__lf_s.scores_avg as scores_avg",
        "__lf_s.score_categories as score_categories",
        "__lf_s.score_categories_tuples as score_categories_tuples",
        "__lf_ts.scores_avg as trace_scores_avg",
        "__lf_ts.score_categories_tuples as trace_score_categories_tuples",
      ])
      .$if(predicate.children.length > 0, (qb) =>
        qb.where((eb) => lowerEventsPredicate(eb, predicate)),
      )
      .$if(scoreConditions.length > 0, (qb) =>
        qb.where((eb) =>
          eb.and(
            scoreConditions.map((condition) =>
              lowerEventsScoreCondition(eb, condition, ["__lf_s", "__lf_ts"]),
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
