import { api, type RouterInputs, type RouterOutputs } from "@/src/utils/api";
import { useQueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import { useCallback, useMemo, useState } from "react";
import {
  type AgentScope,
  type FilterState,
  type TimeFilter,
} from "@langfuse/shared";
import {
  planEventFacetQueries,
  splitFacetFilter,
} from "@/src/features/events/lib/facet-query-plan";
import { sortOptionValues } from "@/src/features/filters/lib/option-sort";
import { tablePlaceholderOptions } from "@/src/components/table/utils/tablePlaceholder";
import { useKeyedRetryTracker } from "@/src/features/filters/hooks/useKeyedRetry";

type EventFilterOptionColumnsInput =
  RouterInputs["events"]["filterOptions"]["columns"];

// Element type of the tRPC `columns` arg — keeps the column lists below in sync
// with the server enum (a typo is a compile error via `satisfies`).
type EventFilterOptionColumn =
  NonNullable<EventFilterOptionColumnsInput>[number];

// The filterOptions payload, keyed by column. Every key is optional: the server
// returns only the columns that were requested (see eventsService.ts), which is
// what lets lazy loading tell "loaded, no values" ([]) from "not requested yet"
// (key absent).
type FilterOptionsData = RouterOutputs["events"]["filterOptions"];

// Every server-enumerable filter-options column. Used to (a) request all options
// in non-lazy mode and (b) filter caller-supplied columns down to ones the
// endpoint actually understands (the sidebar/search bar pass raw facet/field ids,
// some of which — metadata, latency, id — have no server-side option list).
const ALL_EVENT_FILTER_OPTION_COLUMNS = [
  "providedModelName",
  "modelId",
  "name",
  "promptName",
  "traceTags",
  "traceName",
  "type",
  "userId",
  "version",
  "release",
  "sessionId",
  "level",
  "environment",
  "ingestionApiKey",
  "ingestionSdkName",
  "ingestionSdkVersion",
  "ingestionSource",
  "experimentDatasetId",
  "experimentId",
  "experimentName",
  "isRootObservation",
  "toolNames",
  "calledToolNames",
  "skillNamesAvailable",
  "skillsNamesLoaded",
  "scores_avg",
  "score_categories",
  "score_booleans",
  "trace_scores_avg",
  "trace_score_categories",
  "trace_score_booleans",
] as const satisfies readonly EventFilterOptionColumn[];

// Columns loaded eagerly on mount in lazy mode: the sidebar's default-expanded
// facets (environment/name/type/isRootObservation) plus the search-bar empty-stage
// suggestion fields (level/type/environment/name). The high-cardinality facets
// (userId/sessionId, model/prompt/experiment/tool) load only when opened or typed.
//
// The six score-NAME columns are eager too. They are cheap (just the distinct
// score names + their categorical buckets, not per-row data) and drive the
// grammar's score-type routing: `scoreTypeContextFromObserved` must be populated
// before the bar lowers a `scores.<name>:5` token, or a categorical numeric-label
// score (e.g. a 1–5 rating) mis-routes to `scores_avg` and silently empties the
// table. Keeping them eager restores that pre-lazy invariant.
const EAGER_EVENT_FILTER_OPTION_COLUMNS = [
  "environment",
  "name",
  "type",
  "level",
  "isRootObservation",
  "scores_avg",
  "score_categories",
  "score_booleans",
  "trace_scores_avg",
  "trace_score_categories",
  "trace_score_booleans",
] as const satisfies readonly EventFilterOptionColumn[];

const VALID_FILTER_OPTION_COLUMNS: ReadonlySet<string> = new Set(
  ALL_EVENT_FILTER_OPTION_COLUMNS,
);

const isEventFilterOptionColumn = (
  column: string,
): column is EventFilterOptionColumn => VALID_FILTER_OPTION_COLUMNS.has(column);

const FILTER_OPTION_SILENT_HTTP_CODES = [422];

// Shared react-query options: filter options change slowly and are never live —
// fetch once and keep (no refetch on mount/focus/reconnect, infinite stale time),
// and keep prior values on screen while a key changes (time-range move or filter
// edit) so the sidebar/bar never flicker.
const FILTER_OPTION_QUERY_OPTIONS = {
  refetchOnMount: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  staleTime: Infinity,
  placeholderData: <T>(prev: T) => prev,
} as const;

type LazyFilterOptionResult = {
  data: FilterOptionsData | undefined;
  isFetching: boolean;
  isError: boolean;
  isPlaceholderData?: boolean;
  refetch?: () => Promise<unknown>;
};

const EMPTY_FILTER_STATE: FilterState = [];

type UseEventsFilterOptionsParams = {
  projectId: string;
  agentScope?: AgentScope;
  /** Time scope for the bounded facet scan. Separate from `refiningFilter`, so
   *  a window move re-keys every query but a filter edit only the refined ones. */
  startTimeFilter?: TimeFilter[];
  /** Active filters the counts refine against (LFE-14489). Pass the SAME state
   *  that scopes the row query; each facet self-excludes its own column via the
   *  query plan. Start-time conditions are re-routed into `startTimeFilter`. */
  refiningFilter?: FilterState;
  /**
   * When true, the eager bulk query also returns `approxTotalCount` — the
   * approximate observation count matching the refined filter, via `uniq(span_id)`
   * riding the SAME bulk facet scan (its WHERE already applies `refiningFilter`
   * post-LFE-14489). Set only on the count-bearing table, not per-column.
   */
  includeApproxCount?: boolean;
  isRootObservation?: boolean;
  /** Columns loaded up front.
   *  Lazy mode: this list is the eager set. Omit it to use the default eager
   *  set (sidebar facets plus score catalogs) and load everything else on
   *  demand. Non-lazy mode: this list is the entire request. Omit it only when
   *  unfiltered — request-all cannot self-exclude.
   */
  columns?: EventFilterOptionColumnsInput;
  /**
   * Lazy mode (v4 events table): request only the eagerly-visible columns up
   * front and load every other facet on demand via the returned `requestColumns`.
   * Each on-demand facet is its OWN cached query, so opening a new facet fetches
   * only that column — already-loaded facets are served from cache and never
   * re-fetched. The sidebar/search bar widen the set when a facet is opened or
   * typed into.
   */
  lazy?: boolean;
  /**
   * Off keeps every query unmounted and reports "settled with nothing". For a
   * surface that exists on both read paths (Users) and picks its option source
   * per path: a v3 project must not scan `events_core`, and a disabled query is
   * `pending` forever in react-query, which would skeleton the sidebar for good
   * if that flag were passed through unchanged.
   */
  enabled?: boolean;
  /**
   * Silence global error toasts for HTTP 422 query-resource-limit responses.
   * Enable only when the caller renders `erroredColumns` / `retryColumn` inline.
   */
  silence422?: boolean;
};

export function useEventsFilterOptions({
  projectId,
  agentScope,
  startTimeFilter,
  refiningFilter = EMPTY_FILTER_STATE,
  includeApproxCount = false,
  isRootObservation,
  columns,
  lazy = false,
  enabled = true,
  silence422 = false,
}: UseEventsFilterOptionsParams) {
  // User-authored start-time conditions (search-bar `startTime:>…`) merge into
  // the authoritative startTimeFilter channel — the server ignores them in
  // `filter`, so counts would otherwise silently ignore that narrowing.
  const splitFilter = useMemo(
    () => splitFacetFilter(refiningFilter),
    [refiningFilter],
  );

  const baseInput = useMemo(() => {
    const mergedStartTime = [
      ...(startTimeFilter ?? []),
      ...splitFilter.startTimeFilter,
    ];
    return {
      projectId,
      ...(agentScope ? { agentScope } : {}),
      startTimeFilter: mergedStartTime.length > 0 ? mergedStartTime : undefined,
      isRootObservation,
    };
  }, [
    projectId,
    agentScope,
    startTimeFilter,
    splitFilter.startTimeFilter,
    isRootObservation,
  ]);

  // Lazy mode owns a monotonically-growing set of on-demand columns (everything
  // beyond the eager set). It only grows — re-collapsing a facet does not narrow
  // it — and each column gets its own cached query, so toggling sections open and
  // closed never re-fetches.
  const [lazyColumnSet, setLazyColumnSet] = useState<
    ReadonlySet<EventFilterOptionColumn>
  >(() => new Set());

  const rawEagerColumns = lazy
    ? (columns ?? EAGER_EVENT_FILTER_OPTION_COLUMNS)
    : columns;
  // Keyed by content: callers often pass a fresh array literal each render.
  const eagerColumnsKey =
    rawEagerColumns === undefined ? undefined : rawEagerColumns.join(",");
  const eagerColumns = useMemo<
    readonly EventFilterOptionColumn[] | undefined
  >(() => {
    if (eagerColumnsKey === undefined) return undefined;
    if (eagerColumnsKey === "") return [];
    return eagerColumnsKey.split(",") as EventFilterOptionColumn[];
  }, [eagerColumnsKey]);
  const eagerColumnSet = useMemo<ReadonlySet<string>>(
    () => new Set(eagerColumns ?? []),
    [eagerColumns],
  );

  const requestColumns = useCallback(
    (cols: readonly string[]) => {
      if (!lazy) return;
      setLazyColumnSet((prev) => {
        let next: Set<EventFilterOptionColumn> | null = null;
        for (const col of cols) {
          if (
            isEventFilterOptionColumn(col) &&
            !eagerColumnSet.has(col) &&
            !prev.has(col)
          ) {
            if (next === null) {
              next = new Set(prev);
            }
            next.add(col);
          }
        }
        // Stable identity when nothing was added → no new query.
        return next ?? prev;
      });
    },
    [lazy, eagerColumnSet],
  );

  const lazyColumns = useMemo(
    () =>
      lazy
        ? Array.from(lazyColumnSet)
            .filter((col) => !eagerColumnSet.has(col))
            .sort()
        : [],
    [lazy, lazyColumnSet, eagerColumnSet],
  );

  // All refinement semantics (self-exclusion, score catalog, id/label
  // canonicalization) live in the pure plan module.
  const plan = useMemo(
    () =>
      planEventFacetQueries<EventFilterOptionColumn>({
        refiningFilter: splitFilter.refiningFilter,
        eagerColumns,
        lazyColumns,
      }),
    [splitFilter.refiningFilter, eagerColumns, lazyColumns],
  );

  const countPlaceholderOptions = tablePlaceholderOptions({
    projectId,
    agentScope,
    filter: (plan.bulk.filter ?? []).concat(
      baseInput.startTimeFilter ?? [],
      isRootObservation === undefined
        ? []
        : [
            {
              column: "isRootObservation",
              type: "boolean",
              operator: "=",
              value: isRootObservation,
            },
          ],
    ),
    timeRange: undefined,
  });

  // A filter edit moves a facet between the bulk query and its own per-column
  // query, so neither query's previous data holds that facet's options: it
  // would blank and shift the list under the cursor. Placeholders fall back to
  // the column's most recently loaded options among this hook's own queries:
  // other surfaces cache the same columns under their own baseline filter, and
  // a facet's first load must still show a skeleton.
  const queryClient = useQueryClient();
  // A change of project, agent or run scope starts a new set of facet placeholders.
  const scopeKey = JSON.stringify([
    projectId,
    agentScope?.name,
    agentScope?.requireRun,
  ]);
  const cacheOwner = useMemo(() => Symbol(scopeKey), [scopeKey]);
  const lastLoadedOptions = <C extends EventFilterOptionColumn>(
    column: C,
  ): FilterOptionsData[C] | undefined => {
    let latest:
      | { updatedAt: number; options: FilterOptionsData[C] }
      | undefined;
    for (const query of queryClient.getQueryCache().findAll({
      queryKey: getQueryKey(api.events.filterOptions, { projectId }, "query"),
      predicate: (query) => query.meta?.cacheOwner === cacheOwner,
    })) {
      const options = (query.state.data as FilterOptionsData | undefined)?.[
        column
      ];
      if (options === undefined) continue;
      if (!latest || query.state.dataUpdatedAt > latest.updatedAt) {
        latest = { updatedAt: query.state.dataUpdatedAt, options };
      }
    }
    return latest?.options;
  };

  // Eager bulk query: one ClickHouse scan for the plan's shared columns. Only
  // this query carries includeApproxCount, so the approximate total ("Total ≈
  // X") is computed once here (riding this scan), not per lazy per-column facet.
  const eagerInput = useMemo(
    () => ({
      ...baseInput,
      filter: plan.bulk.filter,
      columns: plan.bulk.columns,
      includeApproxCount,
    }),
    [baseInput, plan.bulk.filter, plan.bulk.columns, includeApproxCount],
  );
  const eagerQueryKey = useMemo(() => JSON.stringify(eagerInput), [eagerInput]);

  const eagerQuery = api.events.filterOptions.useQuery(eagerInput, {
    enabled,
    trpc: { context: { skipBatch: true } },
    ...FILTER_OPTION_QUERY_OPTIONS,
    meta: silence422
      ? {
          ...countPlaceholderOptions.meta,
          cacheOwner,
          silentHttpCodes: FILTER_OPTION_SILENT_HTTP_CODES,
        }
      : { ...countPlaceholderOptions.meta, cacheOwner },
    // Keep options across ordinary filter edits within the same agent scope.
    placeholderData: (previousData, previousQuery) => {
      if (!previousData || previousQuery?.meta?.cacheOwner !== cacheOwner)
        return undefined;
      const placeholder = countPlaceholderOptions.placeholderData(
        previousData,
        previousQuery,
      ) ?? {
        ...previousData,
        approxTotalCount: null,
        approxTotalCountIsPartial: false,
      };
      const returningColumns = (plan.bulk.columns ?? []).filter(
        (column) => placeholder[column] === undefined,
      );
      if (returningColumns.length === 0) return placeholder;
      return Object.assign(
        { ...placeholder },
        ...returningColumns.map((column) => ({
          [column]: lastLoadedOptions(column),
        })),
      );
    },
  });

  const { trackRetry, isRetryingKey } = useKeyedRetryTracker();

  // One independently-cached query per plan.perColumn entry. `combine` merges
  // them into a single payload + derives which columns are still loading /
  // errored, and react-query memoizes the result so identity is stable between
  // changes.
  const perColumnPlan = plan.perColumn;
  const perColumnKeys = useMemo(
    () =>
      perColumnPlan.map(({ column, filter }) =>
        JSON.stringify({ ...baseInput, filter, columns: [column] }),
      ),
    [baseInput, perColumnPlan],
  );
  const perColumnKeyByColumn = useMemo(
    () =>
      new Map<string, string>(
        perColumnPlan.map(
          ({ column }, i) => [column, perColumnKeys[i]!] as const,
        ),
      ),
    [perColumnPlan, perColumnKeys],
  );

  const combineLazy = useCallback(
    (results: readonly LazyFilterOptionResult[]) => {
      // approxTotalCount / partial-scope are read from the eager query only;
      // lazy responses carry defaults and this accumulator never surfaces them.
      const data: FilterOptionsData = {
        approxTotalCount: null,
        approxTotalCountIsPartial: false,
      };
      const pendingColumns: string[] = [];
      const erroredColumns: string[] = [];
      const retryingColumns: string[] = [];
      const refetchByColumn = new Map<string, () => Promise<unknown>>();
      results.forEach((r, i) => {
        const column = perColumnPlan[i]?.column;
        if (column === undefined) return;
        if (r.refetch) {
          refetchByColumn.set(column, r.refetch);
        }
        const isUserRetrying = isRetryingKey(perColumnKeys[i], r.isFetching);
        const resultData =
          isUserRetrying && r.isPlaceholderData ? undefined : r.data;
        // Publish data first: a post-success refetch error keeps placeholderData,
        // so an already-loaded facet retains its values instead of blanking out —
        // symmetric with the (combine-free) eager query.
        if (resultData) {
          Object.assign(data, resultData);
          return;
        }
        // No data: an in-flight fetch started by Retry for this query key is a
        // retry; a terminal error settles this column to empty; otherwise it is
        // a normal load. Tracked PER COLUMN so one facet's error never blocks
        // loading the others.
        if (isUserRetrying) {
          retryingColumns.push(column);
        } else if (r.isError) {
          erroredColumns.push(column);
        } else if (r.isFetching) {
          pendingColumns.push(column);
        }
      });
      return {
        data,
        pendingColumns,
        erroredColumns,
        retryingColumns,
        refetchByColumn,
      };
    },
    [perColumnPlan, perColumnKeys, isRetryingKey],
  );

  const lazyResult = api.useQueries(
    (t) =>
      perColumnPlan.map(({ column, filter }) =>
        t.events.filterOptions(
          { ...baseInput, filter, columns: [column] },
          {
            enabled,
            ...FILTER_OPTION_QUERY_OPTIONS,
            meta: silence422
              ? {
                  cacheOwner,
                  silentHttpCodes: FILTER_OPTION_SILENT_HTTP_CODES,
                }
              : { cacheOwner },
            // useQueries starts a fresh observer whenever a key changes, so
            // previousData is only set when the key did not change.
            placeholderData: (previousData) => {
              if (previousData) return previousData;
              const options = lastLoadedOptions(column);
              if (options === undefined) return undefined;
              return Object.assign(
                { approxTotalCount: null, approxTotalCountIsPartial: false },
                { [column]: options },
              );
            },
          },
        ),
      ),
    { combine: combineLazy },
  );

  const isEagerFetching = eagerQuery.isFetching;
  const isUserRetryingEager = isRetryingKey(eagerQueryKey, isEagerFetching);
  // Keep reporting not-pending during a user-started retry so search-bar value
  // pickers retain already-loaded fields while the bulk query retries.
  const isEagerPending =
    enabled && eagerQuery.isPending && !isUserRetryingEager;
  // During a user-started retry of an errored key, `placeholderData` hands back
  // the last successful key's payload. Ignore placeholder data only while that
  // retry is in flight so returning to a previously errored key keeps normal
  // placeholder/loading behavior.
  const eagerData =
    isUserRetryingEager && eagerQuery.isPlaceholderData
      ? undefined
      : eagerQuery.data;

  // Merge the eager payload with every loaded on-demand column.
  const rawData = useMemo<FilterOptionsData>(
    () => ({ ...eagerData, ...lazyResult.data }),
    [eagerData, lazyResult.data],
  );

  // Transform filter options for sidebar
  const newFilterOptions = useMemo(() => {
    const scoreCategories =
      rawData.score_categories?.reduce(
        (acc, score) => {
          acc[score.label] = score.values;
          return acc;
        },
        {} as Record<string, string[]>,
      ) ?? undefined;

    const scoresNumeric = rawData.scores_avg ?? undefined;
    const traceScoreCategories =
      rawData.trace_score_categories?.reduce(
        (acc, score) => {
          acc[score.label] = score.values;
          return acc;
        },
        {} as Record<string, string[]>,
      ) ?? undefined;
    const traceScoresNumeric = rawData.trace_scores_avg ?? undefined;

    return {
      environment: rawData.environment ?? undefined,
      ingestionApiKey: rawData.ingestionApiKey ?? undefined,
      ingestionSdkName: rawData.ingestionSdkName ?? undefined,
      ingestionSdkVersion: rawData.ingestionSdkVersion ?? undefined,
      ingestionSource: rawData.ingestionSource ?? undefined,
      name: rawData.name ?? undefined,
      type: rawData.type ?? undefined,
      level: rawData.level ?? undefined,
      providedModelName: rawData.providedModelName ?? undefined,
      modelId: rawData.modelId ?? undefined,
      promptName: rawData.promptName ?? undefined,
      // Tags read A→Z; every other facet keeps its count-descending order.
      traceTags: sortOptionValues(rawData.traceTags),
      traceName: rawData.traceName ?? undefined,
      userId: rawData.userId ?? undefined,
      sessionId: rawData.sessionId ?? undefined,
      version: rawData.version ?? undefined,
      release: rawData.release ?? undefined,
      experimentDatasetId: rawData.experimentDatasetId ?? undefined,
      experimentId: rawData.experimentId ?? undefined,
      experimentName: rawData.experimentName ?? undefined,
      isRootObservation: rawData.isRootObservation ?? undefined,
      toolNames: rawData.toolNames ?? undefined,
      calledToolNames: rawData.calledToolNames ?? undefined,
      skillNamesAvailable: rawData.skillNamesAvailable ?? undefined,
      skillsNamesLoaded: rawData.skillsNamesLoaded ?? undefined,
      toolDefinitions: [],
      toolCalls: [],
      latency: [],
      timeToFirstToken: [],
      tokensPerSecond: [],
      inputTokens: [],
      cachedInputTokens: [],
      outputTokens: [],
      totalTokens: [],
      inputCost: [],
      cachedInputCost: [],
      outputCost: [],
      totalCost: [],
      score_categories: scoreCategories,
      scores_avg: scoresNumeric,
      score_booleans: rawData.score_booleans ?? undefined,
      trace_score_categories: traceScoreCategories,
      trace_scores_avg: traceScoresNumeric,
      trace_score_booleans: rawData.trace_score_booleans ?? undefined,
      // Level provenance for the level-agnostic score groups (ScoreTag,
      // LFE-10596): name → the level(s) it exists at, per data-type class so
      // a name reused across types never inherits the other type's level.
      score_name_levels_numeric: rawData.score_name_levels_numeric ?? undefined,
      score_name_levels_categorical:
        rawData.score_name_levels_categorical ?? undefined,
      score_name_levels_boolean: rawData.score_name_levels_boolean ?? undefined,
    };
  }, [rawData]);

  // Lazy mode: the precise set of requested columns whose options have not yet
  // arrived (so the sidebar shows a skeleton for exactly those facets, and never
  // for never-enumerated facets like metadata).
  //
  // Each entry is gated on an in-flight fetch: a skeleton means "loading", not
  // "no data". On a terminal error the column is dropped (no auto-retry, so the
  // facet renders its empty state instead of skeletoning forever).
  // A disabled query never leaves `pending`, so report it as settled-empty
  // rather than letting consumers skeleton forever.
  const isEagerError = eagerQuery.isError && !eagerData;
  const isEagerRetrying = !eagerData && isUserRetryingEager;
  const bulkColumns = plan.bulk.columns;
  const loadingColumns = useMemo<ReadonlySet<string> | undefined>(() => {
    if (!lazy) return undefined;
    const pending = new Set<string>(lazyResult.pendingColumns);
    if (isEagerFetching && !isEagerRetrying) {
      const data = rawData as Record<string, unknown>;
      // Only the columns actually in the bulk query — the self-excluded ones
      // report through lazyResult.pendingColumns instead.
      for (const column of bulkColumns ?? []) {
        if (data[column] === undefined) pending.add(column);
      }
    }
    return pending;
  }, [
    lazy,
    lazyResult.pendingColumns,
    isEagerFetching,
    isEagerRetrying,
    rawData,
    bulkColumns,
  ]);

  // Columns whose fetch terminally errored, per column. Consumers settle these to
  // the empty state (no skeleton, no perpetual loading row — there is no
  // auto-retry) WITHOUT blocking any other column's on-demand load. The eager
  // bulk is read directly (no combine); if it fails, its columns — which are
  // never lazily re-requestable — settle too.
  const bulkColumnList: readonly string[] =
    bulkColumns ??
    (lazy
      ? EAGER_EVENT_FILTER_OPTION_COLUMNS
      : ALL_EVENT_FILTER_OPTION_COLUMNS);
  const lazyErroredColumns = lazyResult.erroredColumns;
  const lazyRetryingColumns = lazyResult.retryingColumns;
  const erroredColumns = useMemo<ReadonlySet<string>>(() => {
    const errored = new Set<string>(lazyErroredColumns);
    if (isEagerError) {
      for (const column of bulkColumnList) errored.add(column);
    }
    return errored;
  }, [lazyErroredColumns, isEagerError, bulkColumnList]);

  // Scoped to user-started retries for the current query key, so changing
  // filters or time range — or returning to a key that errored earlier —
  // immediately shows normal loading/placeholder state instead of a retry spinner.
  const retryingColumns = useMemo<ReadonlySet<string>>(() => {
    const retrying = new Set<string>(lazyRetryingColumns);
    if (isEagerRetrying) {
      for (const column of bulkColumnList) retrying.add(column);
    }
    return retrying;
  }, [lazyRetryingColumns, isEagerRetrying, bulkColumnList]);

  const eagerRefetch = eagerQuery.refetch;
  const lazyRefetchByColumn = lazyResult.refetchByColumn;
  const retryColumn = useCallback(
    (column: string) => {
      const perColumnRefetch = lazyRefetchByColumn.get(column);
      const perColumnKey = perColumnKeyByColumn.get(column);
      if (perColumnRefetch && perColumnKey !== undefined) {
        trackRetry(perColumnKey, perColumnRefetch);
        return;
      }
      if (bulkColumnList.includes(column) && eagerRefetch) {
        trackRetry(eagerQueryKey, eagerRefetch);
      }
    },
    [
      lazyRefetchByColumn,
      perColumnKeyByColumn,
      bulkColumnList,
      eagerRefetch,
      eagerQueryKey,
      trackRetry,
    ],
  );

  // Approximate total observation count ("Total ≈ X"). Read from the eager
  // query only — lazy per-column responses omit the count and must not clobber
  // it. `null` until the first bulk response resolves.
  const approxTotalCount = eagerData?.approxTotalCount ?? null;
  const isApproxTotalCountLoading =
    includeApproxCount && approxTotalCount === null && eagerQuery.isFetching;
  // The bulk scan honours the refining filter (incl. scores) but the server
  // omits input/output/comment filters, so the count over-counts when one is
  // active. Full-text search isn't part of this query — callers OR in their
  // own searchQuery signal.
  const approxTotalCountIsPartialScope =
    eagerData?.approxTotalCountIsPartial ?? false;

  return {
    filterOptions: newFilterOptions,
    isFilterOptionsPending: isEagerPending,
    /** Approximate total observation count matching the refined filter, or null. */
    approxTotalCount,
    /** True while the first approximate-count value is still loading. */
    isApproxTotalCountLoading,
    /** True when the count omitted input/output/comment filters and therefore
     *  over-counts. Does NOT include full-text search. */
    approxTotalCountIsPartialScope,
    /** Columns whose fetch terminally errored (per column). Consumers settle these
     *  to the empty state; other columns keep loading normally. */
    erroredColumns,
    /** Columns currently retrying after a user-started Retry click. */
    retryingColumns,
    /** Retry loading options for one errored column. */
    retryColumn,
    /** Lazy mode only: columns requested but not yet loaded (per-facet skeletons). */
    loadingColumns,
    /** Lazy mode only: widen the requested column set (no-op otherwise). */
    requestColumns,
  };
}
