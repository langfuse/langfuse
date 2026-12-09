/**
 * Sorting and bounding of an events row selection's filters, shared by the
 * query-AST reads (the blob export) and the legacy row-selection planner
 * (`events-observation-row-selection.ts`). Builds no SQL; the score
 * aggregates and the predicate lowerings do. It holds:
 *
 * - the filter groups: events, observation scores, trace scores, comments;
 * - the check that a selection can be lowered;
 * - the `startTime` bounds of the events predicate;
 * - the `positionInTrace` strip;
 * - the typed column behind a legacy `scores` filter.
 */
import { InvalidRequestError } from "../../errors/InvalidRequestError";
import {
  hasValidTracingSearchTypes,
  TRACING_SEARCH_TYPE_REQUIRED_MESSAGE,
  type TracingSearchType,
} from "../../interfaces/search";
import { conditionFromFilter } from "../../query-ast/filterStateCodec";
import type {
  PredicateAnd,
  PredicateCondition,
} from "../../query-ast/predicate";
import {
  eventsPredicateSource,
  resolvePredicateSourceField,
} from "../../query-ast/sources";
import {
  findUiColumnMapping,
  type UiColumnMappings,
} from "../../tableDefinitions/types";
import type { EventsTableFilterState, FilterCondition } from "../../types";
import { convertDateToClickhouseDateTime } from "../clickhouse/client";
import { QueryCompileError } from "../query-ast/errors";
import {
  eventsTableUiColumnDefinitions,
  TRACE_SCORES_JOIN_ALIAS,
} from "../tableMappings/mapEventsTable";

const LEGACY_SCORE_FILTER_COLUMNS: Partial<
  Record<EventsTableFilterState[number]["type"], string>
> = {
  categoryOptions: "score_categories",
  numberObject: "scores_avg",
  booleanObject: "score_booleans",
};

export const resolveLegacyScoreFilterColumn = (
  filter: EventsTableFilterState[number],
  columnMapping: UiColumnMappings,
): string => {
  if (filter.column.toLowerCase() !== "scores") {
    return filter.column;
  }

  const typedColumn = LEGACY_SCORE_FILTER_COLUMNS[filter.type];

  if (!typedColumn) {
    throw new InvalidRequestError(
      `Invalid filter type '${filter.type}' for legacy score column '${filter.column}'. Expected one of 'categoryOptions', 'numberObject', or 'booleanObject'.`,
    );
  }

  // The legacy scores mapping aliases only the numeric score aggregate.
  // Categorical and boolean filters must resolve to their typed mappings.
  if (
    filter.type === "numberObject" &&
    !findUiColumnMapping(columnMapping, typedColumn)
  ) {
    return filter.column;
  }

  return typedColumn;
};

type EventFilterGroup =
  | "events"
  | "observationScores"
  | "traceScores"
  | "comments";

export type EventsObservationFilterGroups = Record<
  EventFilterGroup,
  FilterCondition[]
>;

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

/** The lower bound of `bounds`, if any. */
export const startTimeLowerBoundOf = (bounds: StartTimeBounds): Date | null =>
  bounds.from === undefined ? null : new Date(bounds.from);

/** The lower bound of `bounds` as ClickHouse text, if any. */
export const startTimeFromOf = (bounds: StartTimeBounds): string | null => {
  const from = startTimeLowerBoundOf(bounds);
  return from === null ? null : convertDateToClickhouseDateTime(from);
};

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
 * The score filters as predicate conditions, observation scores before trace
 * scores; the legacy `scores` column resolves to the typed score field of
 * its filter type.
 */
export const scoreConditionsOf = (
  filterGroups: EventsObservationFilterGroups,
): PredicateCondition[] =>
  [...filterGroups.observationScores, ...filterGroups.traceScores].map(
    (scoreFilter) =>
      conditionFromFilter({
        ...scoreFilter,
        column: resolveLegacyScoreFilterColumn(
          scoreFilter,
          eventsTableUiColumnDefinitions,
        ),
      }),
  );
