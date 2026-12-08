/**
 * The observations list over events on the query AST: its rows, its counts
 * and the trace-delete cursor scan share one row selection (filters, search,
 * topic filters, score part, position in trace); each read adds its own
 * select list, order and limits.
 */
import { env } from "../../env";
import { InvalidRequestError } from "../../errors/InvalidRequestError";
import type { OrderByState } from "../../interfaces/orderBy";
import type { TracingSearchType } from "../../interfaces/search";
import { fromFilterState } from "../../query-ast/filterStateCodec";
import {
  eventsPredicateSource,
  resolvePredicateSourceField,
} from "../../query-ast/sources";
import { findUiColumnMapping } from "../../tableDefinitions/types";
import type { FilterState } from "../../types";
import {
  convertDateToClickhouseDateTime,
  type PreferredClickhouseService,
} from "../clickhouse/client";
import type {
  ClickHouseClientConfigOptions,
  ClickHouseSettings,
} from "@clickhouse/client";
import {
  type Expression,
  expressionBuilder,
  type SelectQueryBuilder,
} from "kysely";
import { shouldSkipScoresDedup } from "../clickhouse/queryOptions";
import { getClickhouseKysely } from "../query-ast/dialect";
import { QueryCompileError } from "../query-ast/errors";
import { queryClickhouseAst } from "../query-ast/exec";
import {
  arrayElement,
  arrayExistsWithIndex,
  arrayFirstIndex,
  arrayMap,
  arrayReverse,
  arraySum,
  ifElse,
  leftUTF8,
  lengthUTF8,
  limitBy,
  literalInt,
  mapFromArrays,
  rowNumber,
  toStartOfMinute,
  typedValue,
  xxHash32,
} from "../query-ast/extensions";
import { eventsTableUiColumnDefinitions } from "../tableMappings/mapEventsTable";
import { lowerTopicFilter, resolveTopicFilters } from "../topics/trace-filter";
import { isTopicFilter } from "../../topics";
import { eventsFieldSetKeys } from "./events-field-sets";
import {
  type Condition,
  eventsExpressionBuilder,
  lowerEventsPredicate,
  lowerEventsSearch,
} from "./events-predicate";
import {
  EVENTS_FIELD_LOWERINGS,
  eventsFieldLowering,
  type ScalarFieldLowering,
} from "./events-predicate-fields";
import {
  assertEventsRowSelectionLowerable,
  type EventsObservationFilterGroups,
  groupEventsObservationFilters,
  scoreConditionsOf,
  type StartTimeBounds,
  startTimeBoundsOf,
  startTimeLowerBoundOf,
  withoutPositionInTrace,
} from "./events-row-selection";
import {
  type EventsScorePlan,
  eventsScoreSortExpression,
  joinEventsScores,
  planEventsScores,
  SCORE_SORT_COLUMNS,
  type ScoreColumn,
  whereEventsScores,
  withEventsScoreAggregates,
} from "./events-score-selection";
import {
  eventsAggregateFieldSelects,
  eventsRowFieldSelects,
  scopedToEvents,
} from "./events-selects";

/** Per-field I/O size cap: whole up to `inlineChars`, else a `previewChars` head. */
type IoSizeCap = { inlineChars: number; previewChars: number };

/** The list query, as the observations table and its readers send it. */
export type ObservationListOptions = {
  projectId: string;
  filter: FilterState;
  /** Row conditions over `e`, ANDed after the events filters. */
  extraEventsConditions?: readonly Condition[];
  /**
   * Keeps the rows whose `key` (over `e`) is in the one-column `query`,
   * which gets the `startTime` bounds of the events filters.
   */
  eventKeys?: {
    key: Expression<unknown>;
    query: (bounds: StartTimeBounds) => Expression<unknown>;
  };
  /** A per-row condition over `e` the rows return as `row_flag`. */
  rowFlag?: Condition;
  orderBy?: OrderByState;
  searchQuery?: string;
  searchType?: TracingSearchType[];
  limit?: number;
  offset?: number;
  cursorPagination?: boolean;
  cursor?: { lastStartTimeTo: Date; lastTraceId: string; lastId: string };
  selectIOAndMetadata?: boolean;
  selectMetadata?: boolean;
  renderingProps?: { truncated?: boolean };
  ioSizeCap?: IoSizeCap;
  dedupeBySpanId?: boolean;
  /** Defaults to `"none"`. */
  toolData?: "full" | "counts" | "none";
  clickhouseConfigs?: ClickHouseClientConfigOptions | undefined;
  preferredClickhouseService?: PreferredClickhouseService;
  /** Merged over the list's own settings. */
  clickhouseSettings?: ClickHouseSettings;
};

/** The list's `positionInTrace` filter leaf: root, nth from start or end. */
type PositionInTrace = Extract<
  FilterState[number],
  { type: "positionInTrace" }
>;

/** A Kysely ORDER BY direction, from the list's `ASC` / `DESC`. */
type SortDirection = "asc" | "desc";

/** What the list sorts by: a score column, an events field, or nothing. */
type ListSort =
  | { kind: "none" }
  | { kind: "score"; column: ScoreColumn; direction: SortDirection }
  | { kind: "field"; lowering: ScalarFieldLowering; direction: SortDirection };

/**
 * `orderBy` resolved against the events table columns, as their UI mapping
 * resolves it.
 *
 * Errors: `InvalidRequestError` for an unknown column, and for `Metadata`
 * and the comment columns, which name no sortable value (ClickHouse rejects
 * the SQL their mappings would give); `QueryCompileError` for a score column
 * missing from `SCORE_SORT_COLUMNS`, which only a mapping change reaches.
 */
function listSortOf(orderBy: OrderByState | undefined): ListSort {
  if (!orderBy) return { kind: "none" };
  const mapping = findUiColumnMapping(
    eventsTableUiColumnDefinitions,
    orderBy.column,
  );
  if (!mapping) {
    throw new InvalidRequestError(`Invalid order by column: ${orderBy.column}`);
  }
  const direction = orderBy.order === "ASC" ? "asc" : "desc";
  const unsortable = () =>
    new InvalidRequestError(
      `Observations cannot be sorted by ${orderBy.column}.`,
    );
  if (mapping.clickhouseTableName === "scores") {
    const column = SCORE_SORT_COLUMNS.get(mapping.uiTableId);
    if (!column) {
      throw new QueryCompileError(
        `Score column ${mapping.uiTableId} has no SCORE_SORT_COLUMNS entry.`,
      );
    }
    return { kind: "score", column, direction };
  }
  const lowering = eventsFieldLowering(
    resolvePredicateSourceField(eventsPredicateSource, mapping.uiTableId)?.id ??
      mapping.uiTableId,
  );
  if (!lowering || lowering.kind === "metadata") throw unsortable();
  return { kind: "field", lowering, direction };
}

/**
 * Throws `InvalidRequestError` when a `positionInTrace` filter comes with a
 * score filter: events are ranked within their trace before any score is
 * joined, so a score filter cannot narrow the ranking. No-op without a
 * position filter.
 */
const assertNoScoreFiltersWithPosition = (
  positionFilter: PositionInTrace | undefined,
  filterGroups: EventsObservationFilterGroups,
): void => {
  if (!positionFilter) return;
  const scoreLeaf = [
    ...filterGroups.observationScores,
    ...filterGroups.traceScores,
  ][0];
  if (scoreLeaf) {
    throw new InvalidRequestError(
      `Column ${scoreLeaf.column} does not match a UI / CH table mapping.`,
    );
  }
};

/**
 * The rank a `positionInTrace` filter keeps and the direction events are
 * ranked in: `first` / `root` / `nthFromStart` by ascending start time,
 * `last` / `nthFromEnd` by descending; `root` maps to `first`. A rank below 1
 * reads as 1.
 */
const positionRankOf = (position: PositionInTrace) => {
  const fromEnd = position.key === "last" || position.key === "nthFromEnd";
  const nth =
    position.key === "nthFromStart" || position.key === "nthFromEnd"
      ? (position.value ?? 1)
      : 1;
  return {
    direction: fromEnd ? ("desc" as const) : ("asc" as const),
    rank: Math.max(1, nth),
  };
};

/** The sort value of an events field, over the calling query's `e`. */
const fieldSortValue = scopedToEvents((eb, lowering: ScalarFieldLowering) =>
  lowering.value(eb),
);

/** The events primary key prefix: `e.project_id`, `toStartOfMinute(e.start_time)`. */
const primaryKeyPrefix = scopedToEvents((eb) => [
  eb.ref("e.project_id"),
  toStartOfMinute(eb.ref("e.start_time")),
]);

/**
 * The cursor tuple, the stable observation order: `e.start_time`,
 * `xxHash32(e.trace_id)`, `e.span_id`.
 */
const cursorTuple = scopedToEvents((eb) => [
  eb.ref("e.start_time"),
  xxHash32(eb.ref("e.trace_id")),
  eb.ref("e.span_id"),
]);

/**
 * Rows strictly after `cursor` in the descending cursor order. The bound
 * carries `start_time` at millisecond precision against the `DateTime64(6)`
 * column; lossless only while ingestion writes millisecond-aligned start
 * times.
 */
const afterCursor = scopedToEvents(
  (eb, cursor: NonNullable<ObservationListOptions["cursor"]>) => {
    const lastStartTime = typedValue<Date>(
      convertDateToClickhouseDateTime(cursor.lastStartTimeTo),
      "DateTime64(6)",
    );
    const [startTime, traceHash, spanId] = cursorTuple(eb);
    return eb.and([
      eb(eb.ref("e.start_time"), "<=", lastStartTime),
      eb(
        eb.tuple(startTime, traceHash, spanId),
        "<",
        eb.tuple(
          lastStartTime,
          xxHash32(typedValue<string>(cursor.lastTraceId, "String")),
          typedValue<string>(cursor.lastId, "String"),
        ),
      ),
    ]);
  },
);

/**
 * `input` / `output` capped per field, and their true lengths in code
 * points. The lengths are computed from the values read here rather than
 * the materialized length columns, which not every deployment's
 * `events_full` carries.
 */
const sizeCappedIoSelects = scopedToEvents(
  (eb, { inlineChars, previewChars }: IoSizeCap) => {
    const capped = (column: "e.input" | "e.output") =>
      ifElse(
        eb(lengthUTF8(eb.ref(column)), "<=", literalInt(inlineChars)),
        eb.ref(column),
        leftUTF8(eb.ref(column), previewChars),
      );
    return [
      capped("e.input").as("input"),
      capped("e.output").as("output"),
      lengthUTF8(eb.ref("e.input")).as("input_length"),
      lengthUTF8(eb.ref("e.output")).as("output_length"),
    ];
  },
);

/**
 * Metadata with each value capped like the I/O, a truncation flag and the
 * shipped size, so callers can budget and surface capping. The map keeps the
 * `arrayReverse` shape of the default metadata select.
 */
const sizeCappedMetadataSelects = scopedToEvents(
  (eb, { inlineChars, previewChars }: IoSizeCap) => {
    const fits = (value: Parameters<typeof lengthUTF8>[0]) =>
      eb(lengthUTF8(value), "<=", literalInt(inlineChars));
    return [
      mapFromArrays(
        arrayReverse(eb.ref("e.metadata_names")),
        arrayMap<[string], string>(
          (value) => ifElse(fits(value), value, leftUTF8(value, previewChars)),
          [arrayReverse(eb.ref("e.metadata_values"))],
        ),
      ).as("metadata"),
      // The flag checks only each key's winning value. A duplicate key ships
      // both entries in the Map's JSON, and the client's JSON.parse keeps the
      // last textual duplicate; with the arrayReverse above that resolves to
      // the first occurrence in the original arrays. A capped value that is
      // shadowed by a small winner must not raise the flag.
      arrayExistsWithIndex<string>(
        (value, index) =>
          eb.and([
            eb(lengthUTF8(value), ">", literalInt(inlineChars)),
            eb(
              arrayFirstIndex<string>(
                (name) =>
                  eb(
                    name,
                    "=",
                    arrayElement(eb.ref("e.metadata_names"), index),
                  ),
                eb.ref("e.metadata_names"),
              ),
              "=",
              index,
            ),
          ]),
        eb.ref("e.metadata_values"),
      ).as("metadata_truncated"),
      // Shipped metadata weight: every (capped) value counts, duplicates
      // included, because duplicates are physically in the response.
      arraySum(
        arrayMap<[string], number>(
          (value) =>
            ifElse(fits(value), lengthUTF8(value), literalInt(previewChars)),
          [eb.ref("e.metadata_values")],
        ),
      ).as("metadata_length"),
    ];
  },
);

/**
 * `input` / `output`, cut to the server-side character limit on a
 * truncated read.
 */
export const observationIoSelects = scopedToEvents(
  (eb, truncated: boolean | undefined) => {
    if (!truncated) return ["e.input", "e.output"] as const;
    const charLimit = env.LANGFUSE_SERVER_SIDE_IO_CHAR_LIMIT;
    return [
      leftUTF8(eb.ref("e.input"), charLimit).as("input"),
      leftUTF8(eb.ref("e.output"), charLimit).as("output"),
    ] as const;
  },
);

/** The list's events predicate, extra row conditions and free-text search. */
type ListRowFilter = ReturnType<typeof fromFilterState> & {
  extraEventsConditions: readonly Condition[];
};

/**
 * `creator` with the `qualifying_obs` CTE after its score CTEs: the events
 * matching the predicate, the extra row conditions and the search, each with
 * `_rn`, its rank within its trace in `direction`. The CTE reads logical
 * `events` and routes on its own WHERE.
 */
const withQualifyingObservations = (
  creator: ReturnType<typeof withEventsScoreAggregates>,
  { predicate, extraEventsConditions, search }: ListRowFilter,
  direction: SortDirection,
) =>
  creator.with("qualifying_obs", (qb) =>
    qb
      .selectFrom("events as e")
      .select((eb) => [
        "e.span_id",
        rowNumber(eb)
          .over((ob) =>
            ob
              .partitionBy("e.trace_id")
              .orderBy("e.start_time", direction)
              .orderBy("e.event_ts", direction)
              .orderBy("e.span_id", direction),
          )
          .as("_rn"),
      ])
      .$if(predicate.children.length > 0, (cte) =>
        cte.where((eb) => lowerEventsPredicate(eb, predicate)),
      )
      .$call((cte) =>
        extraEventsConditions.reduce(
          (filtered, condition) => filtered.where(condition),
          cte,
        ),
      )
      .$if(search !== undefined, (cte) =>
        cte.where((eb) => lowerEventsSearch(eb, search!)),
      ),
  );

/** Reads the `qualifying_obs` CTE of {@link withQualifyingObservations}. */
const qualifyingObservations = expressionBuilder<
  { qualifying_obs: { span_id: string; _rn: number } },
  never
>();

/** The span IDs of `qualifying_obs` ranked `rank` within their trace. */
const qualifyingSpanIds = (rank: number) =>
  qualifyingObservations
    .selectFrom("qualifying_obs")
    .select("span_id")
    .where("_rn", "=", typedValue<number>(rank, "UInt32"));

/**
 * The row selection every list read shares, without select list, order or
 * limits: events matching the filters, `extraEventsConditions`, `eventKeys`
 * and the search, then the score conditions, the topic filters and the
 * position in trace.
 *
 * - `scoreSort` is the score column the score part plans a sort for
 *   (undefined when the read sorts by no score); `fullIo` reads logical
 *   `events`, else `events_truncated`.
 * - A `positionInTrace` filter adds the `qualifying_obs` CTE
 *   ({@link withQualifyingObservations}) and keeps the events of its rank.
 *
 * Errors: `InvalidRequestError` for a score filter beside `positionInTrace`,
 * a topic filter without a bounded start-time window, and what the events
 * predicate and the score conditions reject.
 */
async function listRowSelection(
  opts: ObservationListOptions,
  {
    scoreSort,
    fullIo,
  }: { scoreSort: ScoreColumn | undefined; fullIo: boolean },
) {
  const { projectId, filter, eventKeys, searchQuery, searchType } = opts;
  const position = filter.find(
    (leaf): leaf is PositionInTrace => leaf.type === "positionInTrace",
  );
  const filterGroups = groupEventsObservationFilters(
    withoutPositionInTrace(filter).filter((leaf) => !isTopicFilter(leaf)),
  );
  assertEventsRowSelectionLowerable(filterGroups, searchQuery, searchType);
  assertNoScoreFiltersWithPosition(position, filterGroups);
  // Topic membership lives in the topics tables; it joins the query as
  // trace_id subqueries.
  const topics = await resolveTopicFilters(projectId, filter);
  const { predicate, search } = fromFilterState({
    filter: filterGroups.events,
    searchQuery,
    searchType,
  });
  const startTimeBounds = startTimeBoundsOf(predicate);
  const eb = eventsExpressionBuilder();
  const extraEventsConditions = [
    ...(opts.extraEventsConditions ?? []),
    ...(eventKeys
      ? [eb(eventKeys.key, "in", eventKeys.query(startTimeBounds))]
      : []),
  ];
  const scores = planEventsScores({
    conditions: scoreConditionsOf(filterGroups),
    sort: scoreSort,
    selects: [],
    observationJoin: "onObservation",
    startTimeFrom: startTimeLowerBoundOf(startTimeBounds),
    skipDedup: shouldSkipScoresDedup(projectId),
  });

  const withScores = withEventsScoreAggregates(getClickhouseKysely(), scores);
  const positionRank = position ? positionRankOf(position) : undefined;
  const creator: ReturnType<typeof withQualifyingObservations> = positionRank
    ? withQualifyingObservations(
        withScores,
        { predicate, extraEventsConditions, search },
        positionRank.direction,
      )
    : withScores;

  const query = creator
    .selectFrom(fullIo ? "events as e" : "events_truncated as e")
    .$call((qb) => joinEventsScores(qb, scores))
    .$if(predicate.children.length > 0, (qb) =>
      qb.where((eb) => lowerEventsPredicate(eb, predicate)),
    )
    .$call((qb) =>
      extraEventsConditions.reduce(
        (filtered, condition) => filtered.where(condition),
        qb,
      ),
    )
    .$call((qb) => whereEventsScores(qb, scores))
    .$if(search !== undefined, (qb) =>
      qb.where((eb) => lowerEventsSearch(eb, search!)),
    )
    .$call((qb) =>
      topics.reduce(
        (filtered, topic) =>
          filtered.where((eb) => lowerTopicFilter(eb, topic)),
        qb,
      ),
    )
    .$if(positionRank !== undefined, (qb) =>
      qb.where((eb) =>
        eb("e.span_id", "in", qualifyingSpanIds(positionRank!.rank)),
      ),
    );
  return { query, scores };
}

/** `LIMIT` and, past the first row, `OFFSET`; neither without a limit. */
const pageOf = (limit: number | undefined, offset: number | undefined) =>
  limit === undefined
    ? undefined
    : {
        limit,
        offset: offset !== undefined && offset > 0 ? offset : undefined,
      };

const execOptions = (opts: ObservationListOptions) => ({
  projectId: opts.projectId,
  clickhouseConfigs: opts.clickhouseConfigs,
  preferredClickhouseService:
    opts.preferredClickhouseService ?? ("EventsReadOnly" as const),
  // Buffering reads ahead on every stream; wasted once LIMIT is filled.
  clickhouseSettings: {
    read_in_order_use_buffering: 0,
    ...opts.clickhouseSettings,
  },
});

/**
 * The field sets of the list rows: tools whole or without tools, the
 * calculated fields, tool counts for `toolData: "counts"`, and metadata when
 * the row reads it uncapped.
 */
const listFieldSets = (
  toolData: NonNullable<ObservationListOptions["toolData"]>,
  uncappedMetadata: boolean,
): Array<
  "base" | "baseWithoutTools" | "calculated" | "toolCounts" | "metadata"
> => [
  toolData === "full" ? "base" : "baseWithoutTools",
  "calculated",
  ...(toolData === "counts" ? ["toolCounts" as const] : []),
  ...(uncappedMetadata ? ["metadata" as const] : []),
];

/** A list read over {@link listRowSelection}, with select list `O`. */
type ListQuery<O> =
  Awaited<
    ReturnType<typeof listRowSelection>
  >["query"] extends SelectQueryBuilder<infer DB, infer TB, infer _Selection>
    ? SelectQueryBuilder<DB, TB, O>
    : never;

/** `qb` in the descending order {@link afterCursor} pages through. */
const cursorOrder = <O>(qb: ListQuery<O>): ListQuery<O> =>
  qb
    .orderBy((eb) => primaryKeyPrefix(eb)[0], "desc")
    .orderBy((eb) => primaryKeyPrefix(eb)[1], "desc")
    .orderBy((eb) => cursorTuple(eb)[0], "desc")
    .orderBy((eb) => cursorTuple(eb)[1], "desc")
    .orderBy((eb) => cursorTuple(eb)[2], "desc");

/** The score plan's sort expression, else `QueryCompileError`. */
const scoreSortExpressionOf = (scores: EventsScorePlan) => {
  const sortExpression = eventsScoreSortExpression(scores);
  if (!sortExpression) {
    throw new QueryCompileError(
      "The score plan has no sort for a score-sorted list.",
    );
  }
  return sortExpression;
};

/**
 * `qb` in the order `sort` names; `scores` must plan its score sort, else
 * `QueryCompileError`.
 */
const sortedBy = <O>(
  qb: ListQuery<O>,
  sort: ListSort,
  scores: EventsScorePlan,
): ListQuery<O> => {
  switch (sort.kind) {
    case "none":
      return qb;
    case "score":
      return qb.orderBy(scoreSortExpressionOf(scores), sort.direction);
    case "field":
      return qb
        .$if(sort.lowering === EVENTS_FIELD_LOWERINGS.startTime, (sorted) =>
          sorted
            .orderBy((eb) => primaryKeyPrefix(eb)[0], sort.direction)
            .orderBy((eb) => primaryKeyPrefix(eb)[1], sort.direction),
        )
        .orderBy((eb) => fieldSortValue(eb, sort.lowering), sort.direction);
  }
};

/**
 * The list rows: the field sets `toolData` picks, then I/O and metadata
 * when asked for, in the list's order and page.
 *
 * - Full I/O, an `ioSizeCap` or a `rowFlag` reads logical `events`; truncated I/O,
 *   metadata without I/O and no I/O read `events_truncated`, so metadata
 *   read beside a WHERE on I/O comes cut as on `events_core`.
 * - `cursorPagination` sorts by the cursor tuple and reads after `cursor`;
 *   otherwise by `orderBy`, a page of `limit` from `offset`. A sort leading
 *   with `e.start_time` gets the primary key prefix in its direction.
 *   `dedupeBySpanId` keeps the newest version of each span.
 * - A score sort orders by the score array, element by element.
 *
 * Errors: as {@link listRowSelection}, and `InvalidRequestError` for an
 * order column the list cannot sort by.
 */
export async function getObservationListRows(opts: ObservationListOptions) {
  const {
    selectIOAndMetadata = false,
    selectMetadata = false,
    ioSizeCap,
    toolData = "none",
    cursorPagination = false,
    dedupeBySpanId = false,
  } = opts;
  const truncatedIo = opts.renderingProps?.truncated ?? false;
  const sort = listSortOf(opts.orderBy);
  const sizeCapped = selectIOAndMetadata && ioSizeCap !== undefined;
  const fieldSets = listFieldSets(
    toolData,
    (selectIOAndMetadata || selectMetadata) && !sizeCapped,
  );
  const { query: selection, scores } = await listRowSelection(opts, {
    scoreSort: sort.kind === "score" ? sort.column : undefined,
    // Accepted deviation: truncated I/O and metadata without I/O read
    // `events_truncated` even when a filter routes the read to `events_full`,
    // so values come capped at 200 chars, not at the server-side I/O limit
    // or uncut. No production caller combines them with such a filter.
    // A row flag reads uncut metadata, so it reads logical `events` too.
    fullIo:
      opts.rowFlag !== undefined ||
      (selectIOAndMetadata && (sizeCapped || !truncatedIo)),
  });
  const page = pageOf(opts.limit, cursorPagination ? undefined : opts.offset);

  const query = selection
    .select((eb) => eventsRowFieldSelects(eventsFieldSetKeys(...fieldSets))(eb))
    .$if(selectIOAndMetadata && !sizeCapped, (qb) =>
      qb.select((eb) => observationIoSelects(eb, truncatedIo)),
    )
    .$if(sizeCapped, (qb) =>
      qb.select((eb) => sizeCappedIoSelects(eb, ioSizeCap!)),
    )
    .$if(sizeCapped, (qb) =>
      qb.select((eb) => sizeCappedMetadataSelects(eb, ioSizeCap!)),
    )
    .$if(opts.rowFlag !== undefined, (qb) =>
      qb.select((eb) => eb.parens(opts.rowFlag!).as("row_flag")),
    )
    .$if(cursorPagination && opts.cursor !== undefined, (qb) =>
      qb.where((eb) => afterCursor(eb, opts.cursor!)),
    )
    .$call((qb) =>
      cursorPagination ? cursorOrder(qb) : sortedBy(qb, sort, scores),
    )
    // event_ts DESC within the order, so LIMIT 1 BY keeps the newest version
    // of each span.
    .$if(dedupeBySpanId, (qb) => qb.orderBy("e.event_ts", "desc"))
    .$if(dedupeBySpanId, (qb) =>
      qb.$call(
        limitBy({
          count: 1,
          columns: (eb) => [
            eb.ref("e.span_id"),
            eb.ref("e.trace_id"),
            eb.ref("e.project_id"),
          ],
        }),
      ),
    )
    .$if(page !== undefined, (qb) => qb.limit(page!.limit))
    .$if(page?.offset !== undefined, (qb) => qb.offset(page!.offset!));

  return queryClickhouseAst(query, execOptions(opts));
}

/**
 * The list counts over the same row selection: `count`, or `count` and the
 * approximate `unique_trace_count` (`countWithUniqueTraces`). No order and
 * no paging: a count has one row, so `limit` and `offset` are ignored.
 */
export async function getObservationListCounts<
  S extends "count" | "countWithUniqueTraces",
>(opts: ObservationListOptions, fieldSet: S) {
  const { query: selection } = await listRowSelection(opts, {
    scoreSort: undefined,
    fullIo: false,
  });
  const query = selection.select((eb) =>
    eventsAggregateFieldSelects(eventsFieldSetKeys(fieldSet))(eb),
  );
  return queryClickhouseAst(query, execOptions(opts));
}

/**
 * One page of the trace-delete scan: `id`, `trace_id` and `start_time` of
 * one event per trace, after `cursor` in the descending cursor order, at
 * most `limit`.
 */
export async function getTraceDeleteCursorRows(opts: ObservationListOptions) {
  const { query: selection } = await listRowSelection(opts, {
    scoreSort: undefined,
    fullIo: false,
  });
  const query = selection
    .select([
      "e.span_id as id",
      "e.trace_id as trace_id",
      "e.start_time as start_time",
    ])
    .$if(opts.cursor !== undefined, (qb) =>
      qb.where((eb) => afterCursor(eb, opts.cursor!)),
    )
    .$call(cursorOrder)
    .$call(
      limitBy({
        count: 1,
        columns: (eb) => [eb.ref("e.trace_id"), eb.ref("e.project_id")],
      }),
    )
    .$if(opts.limit !== undefined, (qb) => qb.limit(opts.limit!));
  return queryClickhouseAst(query, execOptions(opts));
}
