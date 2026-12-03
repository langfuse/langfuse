import { type ComponentProps, createElement, type ReactNode } from "react";
import { act, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { decodeFiltersGeneric } from "@langfuse/shared";
import { TOPICS_MAX_TIME_RANGE_MS } from "@langfuse/shared/topics";
import { __test, CurrentTopics } from "./CurrentTopics";
import {
  type Facet,
  type TopicTraceQuery,
  topicTracesHref,
  type TopicTracesResult,
  useTracesWithSelection,
} from "./facet-topics";

const { fetchResults, resetTraces, capture } = vi.hoisted(() => ({
  fetchResults: vi.fn(),
  resetTraces: vi.fn(),
  capture: vi.fn(),
}));
vi.mock("@/src/features/projects/hooks", () => ({
  useQueryProject: () => ({
    project: { id: "project" },
    organization: { id: "org" },
  }),
}));
vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => capture,
}));
vi.mock("@/src/utils/api", () => ({
  api: {
    topics: {
      currentResults: { _def: () => ({ path: ["topics", "currentResults"] }) },
    },
    useUtils: () => ({
      client: { topics: { currentResults: { query: fetchResults } } },
      topics: { traces: { reset: resetTraces } },
    }),
  },
}));

const timeRange = {
  from: new Date("2026-09-16T00:00:00Z"),
  to: new Date("2026-09-23T00:00:00Z"),
};
let client: QueryClient;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-23T12:00:00Z"));
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
});
afterEach(() => {
  client.clear();
  sessionStorage.clear();
  vi.useRealTimers();
});

it("persists mobile selection on remount and clears it on facet changes", () => {
  sessionStorage.setItem("topics-selected-trace:project", '"desktop-trace"');
  const initialProps = { projectId: "project", facetId: "intent" };
  const hook = (props: typeof initialProps) =>
    __test.useMobileTraceSelection(props.projectId, props.facetId);
  const first = renderHook(hook, { initialProps });
  expect(first.result.current[0]).toBeNull();
  act(() => first.result.current[1]("trace-a"));
  first.rerender({ ...initialProps });
  expect(first.result.current[0]).toBe("trace-a");
  first.unmount();

  const reopened = renderHook(hook, { initialProps });
  expect(reopened.result.current[0]).toBe("trace-a");
  reopened.rerender({ ...initialProps, facetId: "issues" });
  expect(reopened.result.current[0]).toBeNull();
  reopened.rerender(initialProps);
  expect(reopened.result.current[0]).toBeNull();
  expect(sessionStorage.getItem("topics-selected-trace:project")).toBe(
    '"desktop-trace"',
  );
});

describe("current Topics query", () => {
  it("names the map of results kept on screen while another map loads", async () => {
    fetchResults
      .mockReset()
      .mockResolvedValueOnce({ hasStoredSummaries: true, facets: [] })
      .mockImplementationOnce(() => new Promise(() => undefined));
    const props = {
      projectId: "project",
      running: false,
      refreshAfter: 0,
      ruleId: "rule-a",
    };
    const view = renderHook(__test.useCurrentTopics, {
      initialProps: props,
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, children),
    });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(view.result.current.data?.fetchedForRuleId).toBe("rule-a");
    // While rule B loads, rule A's results stay and still name rule A.
    view.rerender({ ...props, ruleId: "rule-b" });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(view.result.current.isPlaceholderData).toBe(true);
    expect(view.result.current.data?.fetchedForRuleId).toBe("rule-a");
  });

  it("fetches final results while an old poll is in flight, then stops polling", async () => {
    resetTraces.mockReset();
    const facet = {
      facetId: "intent",
      name: "Intent",
      facetVersion: 1,
      rows: [],
      topics: [],
      map: null,
      awaitingCount: 0,
      usableCount: 0,
    };
    fetchResults
      .mockReset()
      .mockResolvedValue({ hasStoredSummaries: false, facets: [facet] });
    const props = {
      projectId: "project",
      running: true,
      refreshAfter: Date.now(),
      timeRange,
    };
    const view = renderHook(__test.useCurrentTopics, {
      initialProps: props,
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, children),
    });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(fetchResults).toHaveBeenCalledOnce();
    expect(view.result.current.data).toEqual({
      hasStoredSummaries: false,
      facets: [facet],
      fetchedForRuleId: null,
    });

    let finishOldPoll:
      | ((rows: {
          hasStoredSummaries: boolean;
          facets: (typeof facet)[];
        }) => void)
      | undefined;
    fetchResults.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOldPoll = resolve;
        }),
    );
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(fetchResults).toHaveBeenCalledTimes(2);
    expect(resetTraces).not.toHaveBeenCalled();

    const completed = [
      {
        ...facet,
        rows: [
          {
            facetVersion: 1,
            traceId: "trace-a",
            unitStartTime: timeRange.from.toISOString(),
            summary: "Result published at completion",
            outcome: "not_applicable",
            topicId: null,
            topicName: null,
          },
        ],
      },
    ];
    fetchResults.mockResolvedValue({
      hasStoredSummaries: true,
      facets: completed,
    });
    vi.setSystemTime(Date.now() + 1000);
    view.rerender({ ...props, running: false, refreshAfter: Date.now() });
    await act(async () => {
      finishOldPoll?.({ hasStoredSummaries: false, facets: [facet] });
    });
    await act(() => vi.advanceTimersByTimeAsync(3001));
    expect(fetchResults).toHaveBeenCalledTimes(3);
    expect(view.result.current.data).toEqual({
      hasStoredSummaries: true,
      facets: completed,
      fetchedForRuleId: null,
    });
    expect(resetTraces).toHaveBeenCalledOnce();

    await act(() => vi.advanceTimersByTimeAsync(9000));
    expect(fetchResults).toHaveBeenCalledTimes(3);

    await act(async () => {
      await client.invalidateQueries({
        queryKey: [
          ["topics", "currentResults"],
          { input: { projectId: "project" }, type: "query" },
        ],
      });
    });
    expect(fetchResults).toHaveBeenCalledTimes(4);
    expect(resetTraces).toHaveBeenCalledOnce();
  });
  it("polls waiting automatic processing at ten seconds and stops once ready", async () => {
    fetchResults
      .mockReset()
      .mockResolvedValue({ hasStoredSummaries: false, facets: [] });
    renderHook(__test.useCurrentTopics, {
      initialProps: {
        projectId: "project",
        running: false,
        pollForSummaries: true,
        refreshAfter: 0,
        timeRange,
      },
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, children),
    });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(fetchResults).toHaveBeenCalledOnce();
    await act(() => vi.advanceTimersByTimeAsync(9999));
    expect(fetchResults).toHaveBeenCalledOnce();
    fetchResults.mockResolvedValue({ hasStoredSummaries: true, facets: [] });
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(fetchResults).toHaveBeenCalledTimes(2);
    await act(() => vi.advanceTimersByTimeAsync(30000));
    expect(fetchResults).toHaveBeenCalledTimes(2);
  });
});

describe("trace selection", () => {
  const row = (traceId: string) => ({
    traceId,
    unitStartTime: timeRange.from.toISOString(),
    facetVersion: 1,
    summary: "",
    outcome: "assigned" as const,
    topicId: null,
    topicName: null,
  });
  const loaded = ["newest", "older"];
  const fakeTraces = (query: TopicTraceQuery | null): TopicTracesResult => ({
    rows:
      query === null ? [] : (query.traceId ? [query.traceId] : loaded).map(row),
    isLoading: false,
    isLoadingMore: false,
    error: null,
    hasMore: false,
    loadMore: () => undefined,
  });
  const listed = (query: TopicTraceQuery, selected: string | null) =>
    renderHook(() =>
      useTracesWithSelection(fakeTraces, query, selected),
    ).result.current.rows.map((item) => item.traceId);

  it("pins a selection outside the loaded pages unless a trace ID is searched", () => {
    expect(listed({}, "older")).toEqual(["newest", "older"]);
    expect(listed({}, "picked")).toEqual(["picked", "newest", "older"]);
    expect(listed({ traceId: "searched" }, "picked")).toEqual(["searched"]);
  });
});

describe("Open in Tracing", () => {
  const rootObservationFilter = {
    column: "isRootObservation",
    type: "boolean",
    operator: "=",
    value: true,
  } as const;

  it("filters by the topic and root observations over a window the tracing topic filter accepts", () => {
    const to = new Date("2026-09-23T00:00:00Z");
    const facet = {
      name: "Intent",
      window: { from: new Date(to.getTime() - TOPICS_MAX_TIME_RANGE_MS), to },
    } as Facet;
    const url = new URL(
      topicTracesHref("p1", true, {
        facet,
        filters: [
          {
            column: "topics",
            type: "categoryOptions",
            key: "Intent",
            operator: "any of",
            value: ["topic-billing"],
          },
        ],
      })!,
      "http://localhost",
    );
    expect(decodeFiltersGeneric(url.searchParams.get("filter")!)).toEqual([
      {
        column: "topics",
        type: "categoryOptions",
        key: "Intent",
        operator: "any of",
        value: ["topic-billing"],
      },
      rootObservationFilter,
    ]);
    // The server adds 1 ms to the inclusive upper bound before checking the maximum.
    const [from, until] = url.searchParams
      .get("dateRange")!
      .split("-")
      .map(Number);
    expect(until).toBe(to.getTime());
    expect(until + 1 - from).toBe(TOPICS_MAX_TIME_RANGE_MS);

    const crossFacetUrl = new URL(
      topicTracesHref("p1", true, {
        facet,
        filters: [
          {
            column: "topics",
            type: "categoryOptions",
            key: "Intent",
            operator: "any of",
            value: ["topic-billing"],
          },
          {
            column: "topics",
            type: "categoryOptions",
            key: "Sentiment",
            operator: "any of",
            value: ["topic-negative"],
          },
        ],
      })!,
      "http://localhost",
    );
    expect(
      decodeFiltersGeneric(crossFacetUrl.searchParams.get("filter")!),
    ).toEqual([
      {
        column: "topics",
        type: "categoryOptions",
        key: "Intent",
        operator: "any of",
        value: ["topic-billing"],
      },
      {
        column: "topics",
        type: "categoryOptions",
        key: "Sentiment",
        operator: "any of",
        value: ["topic-negative"],
      },
      rootObservationFilter,
    ]);

    const explicitRootUrl = new URL(
      topicTracesHref("p1", true, {
        facet,
        filters: [
          {
            column: "topics",
            type: "categoryOptions",
            key: "Intent",
            operator: "any of",
            value: ["topic-billing"],
          },
          {
            column: "isRootObservation",
            type: "boolean",
            operator: "=",
            value: false,
          },
        ],
      })!,
      "http://localhost",
    );
    expect(
      decodeFiltersGeneric(explicitRootUrl.searchParams.get("filter")!),
    ).toEqual([
      {
        column: "topics",
        type: "categoryOptions",
        key: "Intent",
        operator: "any of",
        value: ["topic-billing"],
      },
      {
        column: "isRootObservation",
        type: "boolean",
        operator: "=",
        value: false,
      },
    ]);
  });
});

it("counts a map view only once the selected map's own results arrived", () => {
  const facets = [{ facetId: "intent", topics: [{ id: "billing" }] }];
  // No selected facet, so only the map-level capture runs.
  const props = (isPlaceholderData: boolean) =>
    ({
      projectId: "project",
      scope: { ruleId: "rule" },
      result: {
        data: { facets },
        isLoading: false,
        error: null,
        isPlaceholderData,
      },
      selectedFacetId: undefined,
      view: "treemap",
    }) as unknown as ComponentProps<typeof CurrentTopics>;

  // A map switch still shows the previous map's results.
  const view = render(createElement(CurrentTopics, props(true)));
  expect(capture).not.toHaveBeenCalled();

  view.rerender(createElement(CurrentTopics, props(false)));
  expect(capture).toHaveBeenCalledTimes(1);
  expect(capture).toHaveBeenCalledWith(
    "topics:map_viewed",
    expect.objectContaining({ mapKind: "rule", topicCount: 1, facetCount: 1 }),
  );
});
