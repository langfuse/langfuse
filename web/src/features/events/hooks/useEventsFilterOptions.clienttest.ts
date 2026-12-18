import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
  useQueries,
  type QueryObserverOptions,
} from "@tanstack/react-query";

import type { FilterState, TimeFilter } from "@langfuse/shared";

const mocks = vi.hoisted(() => ({
  bulkInputs: [] as any[],
  bulkOptions: [] as any[],
  bulkState: {
    isError: false,
    isFetching: false,
    isPending: false,
    isPlaceholderData: false,
    errorUpdateCount: 0,
    refetch: vi.fn(),
  },
  perColumnInputs: [] as any[],
  perColumnOptions: [] as any[],
  perColumnData: {} as Record<string, Record<string, unknown>>,
  perColumnState: {} as Record<
    string,
    {
      isError?: boolean;
      isFetching?: boolean;
      isPlaceholderData?: boolean;
      errorUpdateCount?: number;
      noData?: boolean;
      refetch?: ReturnType<typeof vi.fn>;
    }
  >,
  bulkData: {} as Record<string, unknown> | undefined,
  bulkClient: null as QueryClient | null,
  bulkObserver: null as QueryObserver<Record<string, unknown>> | null,
  // Per-column queries run through react-query's real useQueries.
  queryClient: null as QueryClient | null,
  // New per-column queries start empty and never resolve.
  perColumnPending: false,
}));

const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(QueryClientProvider, { client: mocks.queryClient! }, children);

// Capture the tRPC inputs the hook builds, to assert the plan is wired through
// to the server contract. Plan SEMANTICS live in the planner's own tests.
vi.mock("@/src/utils/api", () => ({
  api: {
    events: {
      filterOptions: {
        _def: () => ({ path: ["events", "filterOptions"] }),
        useQuery: (
          input: any,
          options: Omit<
            QueryObserverOptions<Record<string, unknown>>,
            "queryKey" | "queryFn"
          >,
        ) => {
          mocks.bulkInputs.push(input);
          mocks.bulkOptions.push(options);
          if (mocks.bulkClient) {
            const queryOptions = {
              queryKey: ["events.filterOptions", input],
              queryFn: () => new Promise<Record<string, unknown>>(() => {}),
              ...options,
            };
            if (!mocks.bulkObserver) {
              if (mocks.bulkData !== undefined) {
                mocks.bulkClient.setQueryData(
                  queryOptions.queryKey,
                  mocks.bulkData,
                );
              }
              mocks.bulkObserver = new QueryObserver(
                mocks.bulkClient,
                queryOptions,
              );
              mocks.bulkObserver.subscribe(() => {});
            } else {
              mocks.bulkObserver.setOptions(queryOptions);
            }
            return mocks.bulkObserver.getCurrentResult();
          }
          return {
            data: mocks.bulkData,
            isFetching: mocks.bulkState.isFetching,
            isPlaceholderData: mocks.bulkState.isPlaceholderData,
            isError: mocks.bulkState.isError,
            errorUpdateCount: mocks.bulkState.errorUpdateCount,
            isPending: mocks.bulkState.isPending,
            refetch: mocks.bulkState.refetch,
          };
        },
      },
    },
    useQueries: (
      build: (t: any) => unknown[],
      opts: { combine: (results: any[]) => unknown },
    ) => {
      const descriptors = build({
        events: {
          filterOptions: (input: any, options: any) => {
            mocks.perColumnInputs.push(input);
            mocks.perColumnOptions.push(options);
            return { input, options };
          },
        },
      });
      const hasManualState = Object.keys(mocks.perColumnState).length > 0;
      const queryResult = useQueries({
        queries: hasManualState
          ? []
          : descriptors.map((descriptor: any) => ({
              ...descriptor.options,
              queryKey: [
                ["events", "filterOptions"],
                { input: descriptor.input, type: "query" },
              ],
              queryFn: () => new Promise(() => {}),
              initialData: mocks.perColumnPending
                ? undefined
                : (mocks.perColumnData[descriptor.input.columns[0]] ?? {}),
            })),
        combine: opts.combine as any,
      });
      if (hasManualState) {
        const results = descriptors.map((descriptor: any) => {
          const column = descriptor.input.columns[0];
          const state = mocks.perColumnState[column];
          return {
            data:
              state?.isError || state?.noData
                ? undefined
                : (mocks.perColumnData[column] ?? {}),
            isFetching: state?.isFetching ?? false,
            isPlaceholderData: state?.isPlaceholderData ?? false,
            isError: state?.isError ?? false,
            errorUpdateCount: state?.errorUpdateCount ?? 0,
            refetch: state?.refetch ?? vi.fn(),
          };
        });
        return opts.combine(results);
      }
      return queryResult;
    },
  },
}));

import { useEventsFilterOptions } from "@/src/features/events/hooks/useEventsFilterOptions";
import { toObservedOptions } from "@/src/features/search-bar/lib/observed-options";

const START_TIME: TimeFilter = {
  column: "startTime",
  type: "datetime",
  operator: ">=",
  value: new Date("2026-01-01T00:00:00.000Z"),
};
const LEVEL_ERROR: FilterState[number] = {
  column: "level",
  type: "stringOptions",
  operator: "any of",
  value: ["ERROR"],
};
const ENV_PROD: FilterState[number] = {
  column: "environment",
  type: "stringOptions",
  operator: "any of",
  value: ["production"],
};

function run(refiningFilter: FilterState) {
  renderHook(
    () =>
      useEventsFilterOptions({
        projectId: "p",
        startTimeFilter: [START_TIME],
        refiningFilter,
        lazy: true,
      }),
    { wrapper },
  );
  return {
    bulk: mocks.bulkInputs.at(-1),
    perColumn: mocks.perColumnInputs,
  };
}

describe("useEventsFilterOptions filtered facet counts (LFE-14489)", () => {
  beforeEach(() => {
    mocks.bulkInputs = [];
    mocks.bulkOptions = [];
    mocks.bulkState = {
      isError: false,
      isFetching: false,
      isPending: false,
      isPlaceholderData: false,
      errorUpdateCount: 0,
      refetch: vi.fn(),
    };
    mocks.perColumnInputs = [];
    mocks.perColumnOptions = [];
    mocks.perColumnData = {};
    mocks.perColumnState = {};
    mocks.bulkData = {};
    mocks.bulkClient = null;
    mocks.bulkObserver = null;
    mocks.queryClient = new QueryClient();
    mocks.perColumnPending = false;
  });

  afterEach(() => {
    mocks.bulkObserver?.destroy();
    mocks.bulkClient?.clear();
    mocks.queryClient?.clear();
  });

  it("retains counts across column changes and only clears counts across scope changes", () => {
    const environment = [{ value: "production", count: 120 }];
    mocks.bulkData = {
      environment,
      approxTotalCount: 120,
      approxTotalCountIsPartial: true,
    };
    mocks.bulkClient = new QueryClient();
    const initial: Parameters<typeof useEventsFilterOptions>[0] = {
      projectId: "p",
      startTimeFilter: [START_TIME],
      includeApproxCount: true,
      lazy: true,
    };
    const { result, rerender } = renderHook(
      (props) => useEventsFilterOptions(props),
      { initialProps: initial, wrapper },
    );
    expect(result.current.approxTotalCount).toBe(120);

    rerender({ ...initial, lazy: false, columns: ["environment", "name"] });
    expect(mocks.bulkObserver?.getCurrentResult().isPlaceholderData).toBe(true);
    expect(result.current.approxTotalCount).toBe(120);
    expect(result.current.isApproxTotalCountLoading).toBe(false);
    expect(result.current.approxTotalCountIsPartialScope).toBe(true);

    for (const change of [
      { refiningFilter: [LEVEL_ERROR] },
      { startTimeFilter: [{ ...START_TIME, value: new Date("2026-02-01") }] },
      { refiningFilter: [{ ...START_TIME, value: new Date("2026-02-01") }] },
      { isRootObservation: true },
    ]) {
      rerender({ ...initial, ...change });
      expect(result.current.approxTotalCount).toBeNull();
      expect(result.current.isApproxTotalCountLoading).toBe(true);
      expect(result.current.approxTotalCountIsPartialScope).toBe(false);
      expect(result.current.filterOptions.environment).toEqual(environment);
    }

    for (const change of [
      { agentScope: { name: "Researcher" } },
      { projectId: "another-project" },
    ]) {
      rerender({ ...initial, ...change });
      expect(result.current.approxTotalCount).toBeNull();
      expect(result.current.isApproxTotalCountLoading).toBe(true);
      expect(result.current.approxTotalCountIsPartialScope).toBe(false);
      expect(result.current.filterOptions.environment).toBeUndefined();
    }

    const finalProps = { ...initial, isRootObservation: true, lazy: false };
    rerender(finalProps);
    expect(result.current.approxTotalCount).toBeNull();
    mocks.bulkClient.setQueryData(
      mocks.bulkObserver!.getCurrentQuery().queryKey,
      {
        approxTotalCount: 7,
        approxTotalCountIsPartial: false,
      },
    );
    rerender(finalProps);
    expect(result.current.approxTotalCount).toBe(7);
    expect(result.current.isApproxTotalCountLoading).toBe(false);
  });

  it("keeps a facet's options while its refined query reloads", () => {
    const environment = [{ value: "production", count: 120 }];
    mocks.perColumnData.environment = { environment };
    mocks.bulkClient = mocks.queryClient;
    const initial: Parameters<typeof useEventsFilterOptions>[0] = {
      projectId: "p",
      startTimeFilter: [START_TIME],
      refiningFilter: [ENV_PROD],
      lazy: true,
    };
    const { result, rerender } = renderHook(
      (props) => useEventsFilterOptions(props),
      { initialProps: initial, wrapper },
    );
    expect(result.current.filterOptions.environment).toEqual(environment);

    mocks.perColumnPending = true;
    rerender({ ...initial, refiningFilter: [ENV_PROD, LEVEL_ERROR] });

    expect(result.current.filterOptions.environment).toEqual(environment);
    expect(result.current.loadingColumns?.has("environment")).toBe(false);

    // Clearing its own condition moves the facet back into the bulk query.
    rerender({ ...initial, refiningFilter: [LEVEL_ERROR] });

    expect(result.current.filterOptions.environment).toEqual(environment);
    expect(result.current.loadingColumns?.has("environment")).toBe(false);
    rerender({ ...initial, agentScope: { requireRun: true } });
    expect(result.current.filterOptions.environment).toBeUndefined();
  });

  it("never fills a facet from another surface's cached options", () => {
    mocks.perColumnData.release = { release: [{ value: "181", count: 2 }] };
    const props = {
      projectId: "p",
      startTimeFilter: [START_TIME],
      lazy: true,
    };
    const otherSurface = renderHook(
      () => useEventsFilterOptions({ ...props, refiningFilter: [ENV_PROD] }),
      { wrapper },
    );
    act(() => otherSurface.result.current.requestColumns(["release"]));

    mocks.perColumnPending = true;
    const { result } = renderHook(
      () => useEventsFilterOptions({ ...props, refiningFilter: [LEVEL_ERROR] }),
      { wrapper },
    );
    act(() => result.current.requestColumns(["release"]));

    expect(result.current.filterOptions.release).toBeUndefined();
    expect(result.current.loadingColumns?.has("release")).toBe(true);
  });

  it("sends only the start-time scope and no refining filter when idle", () => {
    const { bulk, perColumn } = run([]);
    expect(bulk.startTimeFilter).toEqual([START_TIME]);
    expect(bulk.filter).toBeUndefined();
    expect(bulk.columns).toContain("name");
    expect(bulk.columns).toContain("scores_avg");
    expect(perColumn).toHaveLength(0);
  });

  it("uses an explicit column list as the eager set in lazy mode", () => {
    const scoresAvg = [{ value: "accuracy" }];
    mocks.perColumnData.scores_avg = { scores_avg: scoresAvg };

    const { result, rerender } = renderHook(
      (props: {
        lazy: boolean;
        columns: ("environment" | "name" | "traceName" | "scores_avg")[];
      }) =>
        useEventsFilterOptions({
          projectId: "p",
          startTimeFilter: [START_TIME],
          refiningFilter: [],
          lazy: props.lazy,
          columns: props.columns,
        }),
      {
        initialProps: {
          lazy: true,
          columns: ["environment", "name", "traceName"],
        },
      },
    );

    const bulk = mocks.bulkInputs.at(-1);
    expect(bulk.columns).toEqual(["environment", "name", "traceName"]);
    expect(bulk.columns).not.toContain("scores_avg");
    expect(mocks.perColumnInputs).toHaveLength(0);

    act(() => result.current.requestColumns(["scores_avg", "name"]));

    expect(mocks.perColumnInputs.map((q) => q.columns)).toEqual([
      ["scores_avg"],
    ]);
    expect(result.current.filterOptions.scores_avg).toEqual(scoresAvg);

    mocks.perColumnInputs = [];
    rerender({
      lazy: false,
      columns: ["environment", "name", "traceName", "scores_avg"],
    });
    expect(mocks.perColumnInputs).toHaveLength(0);
  });

  it("re-routes user-authored start-time conditions into startTimeFilter", () => {
    // A search-bar `startTime:>…` narrows the rows; the server ignores it in
    // `filter`, so it must reach the queries via the authoritative channel.
    const userStartTime: FilterState[number] = {
      column: "startTime",
      type: "datetime",
      operator: ">",
      value: new Date("2026-02-01T00:00:00.000Z"),
    };
    const { bulk } = run([userStartTime, LEVEL_ERROR]);
    expect(bulk.startTimeFilter).toEqual([START_TIME, userStartTime]);
    expect(bulk.filter).toEqual([LEVEL_ERROR]);
  });

  it("executes the query plan: refined bulk + self-excluded per-column queries", () => {
    const { bulk, perColumn } = run([ENV_PROD, LEVEL_ERROR]);

    // The self-filtered facets leave the bulk; the rest refine by everything.
    expect(bulk.columns).not.toContain("environment");
    expect(bulk.columns).not.toContain("level");
    expect(bulk.columns).toContain("name");
    expect(bulk.filter).toEqual([ENV_PROD, LEVEL_ERROR]);

    // Each pulled-out facet gets its own query carrying the OTHER conditions,
    // and the shared start-time scope.
    const envQuery = perColumn.find((q) => q.columns?.[0] === "environment");
    const levelQuery = perColumn.find((q) => q.columns?.[0] === "level");
    expect(envQuery.filter).toEqual([LEVEL_ERROR]);
    expect(levelQuery.filter).toEqual([ENV_PROD]);
    expect(envQuery.startTimeFilter).toEqual([START_TIME]);
  });

  it("serves tag options alphabetically, whatever order the server sent (LFE-14382)", () => {
    mocks.perColumnData.traceTags = {
      traceTags: [{ value: "urgent" }, { value: "Billing" }, { value: "beta" }],
    };

    const { result } = renderHook(
      () =>
        useEventsFilterOptions({
          projectId: "p",
          startTimeFilter: [START_TIME],
          refiningFilter: [],
          lazy: true,
        }),
      { wrapper },
    );

    act(() => result.current.requestColumns(["traceTags"]));

    expect(result.current.filterOptions.traceTags).toEqual([
      { value: "beta" },
      { value: "Billing" },
      { value: "urgent" },
    ]);
  });

  it("loads release options when the Release facet is opened", () => {
    const releaseOptions = [{ value: "181", count: 2 }];
    mocks.perColumnData.release = { release: releaseOptions };

    const { result } = renderHook(
      () =>
        useEventsFilterOptions({
          projectId: "p",
          startTimeFilter: [START_TIME],
          refiningFilter: [],
          lazy: true,
        }),
      { wrapper },
    );

    act(() => result.current.requestColumns(["release"]));

    expect(mocks.perColumnInputs).toContainEqual(
      expect.objectContaining({ columns: ["release"] }),
    );
    expect(result.current.filterOptions).toMatchObject({
      release: releaseOptions,
    });
  });

  it("silences 422 errors while preserving scope meta and scopes retry state to user-started retries", async () => {
    let resolveUserIdRetry!: () => void;
    const userIdRefetch = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveUserIdRetry = resolve;
        }),
    );
    let resolveBulkRetry!: () => void;
    const bulkRefetch = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveBulkRetry = resolve;
        }),
    );

    const rangeB: TimeFilter = {
      ...START_TIME,
      value: new Date("2026-01-15T00:00:00.000Z"),
    };

    mocks.bulkData = undefined;
    mocks.bulkState = {
      isError: true,
      isFetching: false,
      isPending: false,
      isPlaceholderData: false,
      errorUpdateCount: 1,
      refetch: bulkRefetch,
    };
    mocks.perColumnState.userId = {
      isError: true,
      isFetching: false,
      isPlaceholderData: false,
      errorUpdateCount: 1,
      refetch: userIdRefetch,
    };

    const { result, rerender } = renderHook(
      ({
        silence422,
        startTime,
      }: {
        silence422?: boolean;
        startTime: TimeFilter;
      }) =>
        useEventsFilterOptions({
          projectId: "p",
          startTimeFilter: [startTime],
          refiningFilter: [],
          lazy: true,
          silence422,
        }),
      { initialProps: { silence422: false, startTime: START_TIME }, wrapper },
    );

    act(() => result.current.requestColumns(["userId"]));

    expect(mocks.bulkOptions.at(-1)?.meta).toMatchObject({
      tableDataScope: expect.objectContaining({ projectId: "p" }),
      cacheOwner: expect.any(Symbol),
    });
    expect(mocks.bulkOptions.at(-1)?.meta?.silentHttpCodes).toBeUndefined();
    expect(mocks.perColumnOptions.at(-1)?.meta).toMatchObject({
      cacheOwner: expect.any(Symbol),
    });
    expect(
      mocks.perColumnOptions.at(-1)?.meta?.silentHttpCodes,
    ).toBeUndefined();

    rerender({ silence422: true, startTime: START_TIME });

    expect(mocks.bulkOptions.at(-1)?.meta).toMatchObject({
      tableDataScope: expect.objectContaining({ projectId: "p" }),
      cacheOwner: expect.any(Symbol),
      silentHttpCodes: [422],
    });
    expect(mocks.perColumnOptions.at(-1)?.meta).toMatchObject({
      cacheOwner: expect.any(Symbol),
      silentHttpCodes: [422],
    });
    expect(result.current.erroredColumns.has("userId")).toBe(true);
    expect(result.current.erroredColumns.has("level")).toBe(true);
    expect(result.current.retryingColumns.has("userId")).toBe(false);
    expect(result.current.retryingColumns.has("level")).toBe(false);

    // User clicks Retry on userId: while that refetch is in flight for the
    // current query key, userId stays retrying (even if placeholderData returns
    // a prior scope's options).
    const previousScopeUsers = [{ value: "old-user", count: 2 }];
    mocks.perColumnData.userId = { userId: previousScopeUsers };
    mocks.perColumnState.userId = {
      isError: false,
      isFetching: true,
      isPlaceholderData: true,
      errorUpdateCount: 1,
      refetch: userIdRefetch,
    };
    act(() => result.current.retryColumn("userId"));
    expect(userIdRefetch).toHaveBeenCalledTimes(1);
    expect(bulkRefetch).not.toHaveBeenCalled();
    expect(result.current.retryingColumns.has("userId")).toBe(true);
    expect(result.current.loadingColumns?.has("userId")).toBe(false);
    expect(result.current.filterOptions.userId).toBeUndefined();
    expect(result.current.retryingColumns.has("level")).toBe(false);

    // Changing time range while that retry is still in flight switches to a
    // different query key: reports normal loading/placeholder state instead of
    // keeping the old retry spinner.
    rerender({ silence422: true, startTime: rangeB });
    expect(result.current.retryingColumns.has("userId")).toBe(false);
    expect(result.current.filterOptions.userId).toEqual(previousScopeUsers);

    // Settle the old retry, then navigate back to the originally errored key
    // (where cached errorUpdateCount is still > 0 and React Query starts an
    // automatic refetch): must show normal loading/placeholder state, not Retry.
    await act(async () => {
      resolveUserIdRetry();
    });
    mocks.perColumnState.userId = {
      isError: false,
      isFetching: true,
      isPlaceholderData: false,
      errorUpdateCount: 1,
      noData: true,
      refetch: userIdRefetch,
    };
    rerender({ silence422: true, startTime: START_TIME });
    expect(result.current.retryingColumns.has("userId")).toBe(false);
    expect(result.current.loadingColumns?.has("userId")).toBe(true);

    // Eager bulk query failing on first load (no data) transitions back to
    // isPending=true during refetch() in React Query v5. Keep
    // isFilterOptionsPending=false while the user-started retry is in flight so
    // search-bar value pickers retain already-loaded fields (e.g. lazy userId).
    const loadedUsers = [{ value: "alice", count: 3 }];
    mocks.perColumnData.userId = { userId: loadedUsers };
    mocks.perColumnState.userId = {
      isError: false,
      isFetching: false,
      isPlaceholderData: false,
      errorUpdateCount: 1,
      refetch: userIdRefetch,
    };
    mocks.bulkData = undefined;
    mocks.bulkState = {
      isError: false,
      isFetching: true,
      isPending: true,
      isPlaceholderData: false,
      errorUpdateCount: 1,
      refetch: bulkRefetch,
    };
    act(() => result.current.retryColumn("level"));
    expect(bulkRefetch).toHaveBeenCalledTimes(1);
    expect(result.current.retryingColumns.has("level")).toBe(true);
    expect(result.current.loadingColumns?.has("level")).toBe(false);
    expect(result.current.isFilterOptionsPending).toBe(false);
    expect(result.current.filterOptions.userId).toEqual(loadedUsers);
    expect(
      toObservedOptions(
        result.current.filterOptions,
        result.current.isFilterOptionsPending,
      )?.userId,
    ).toEqual(loadedUsers);

    // While the same retry is in flight with placeholderData from a prior scope,
    // placeholder values stay hidden for the bulk columns.
    const previousScopeLevel = [{ value: "DEFAULT", count: 5 }];
    mocks.bulkData = { level: previousScopeLevel };
    mocks.bulkState = {
      isError: false,
      isFetching: true,
      isPending: false,
      isPlaceholderData: true,
      errorUpdateCount: 1,
      refetch: bulkRefetch,
    };
    rerender({ silence422: true, startTime: START_TIME });
    expect(result.current.retryingColumns.has("level")).toBe(true);
    expect(result.current.filterOptions.level).toBeUndefined();

    // Once the retry settles, returning to that previously errored key triggers
    // an automatic refetch with cached errorUpdateCount > 0 and placeholderData:
    // keep the previous scope's placeholder values and normal loading state.
    await act(async () => {
      resolveBulkRetry();
    });
    rerender({ silence422: true, startTime: START_TIME });
    expect(result.current.retryingColumns.has("level")).toBe(false);
    expect(result.current.filterOptions.level).toEqual(previousScopeLevel);

    // Normal scope change with no data shows normal loading and pending state.
    mocks.bulkData = undefined;
    mocks.bulkState = {
      isError: false,
      isFetching: true,
      isPending: true,
      isPlaceholderData: false,
      errorUpdateCount: 0,
      refetch: bulkRefetch,
    };
    rerender({ silence422: true, startTime: rangeB });
    expect(result.current.retryingColumns.has("level")).toBe(false);
    expect(result.current.loadingColumns?.has("level")).toBe(true);
    expect(result.current.isFilterOptionsPending).toBe(true);
  });
});
