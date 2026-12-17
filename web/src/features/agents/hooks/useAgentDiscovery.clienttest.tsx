import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { TRPCClientError } from "@trpc/client";
import { type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_NAME_KEYS, type NameFacet } from "../lib/discovery";
import {
  createNameSnapshotWriter,
  readNameSnapshot,
} from "../lib/nameSnapshot";
import { orderByAgentCount, useAgentListCounts } from "./useAgentListCounts";
import { useHeldAgentOrder } from "./useHeldAgentOrder";
import { useAgentSortValues } from "./useAgentSortValues";
import { useAgentDiscovery } from "./useAgentDiscovery";

const { fetchFacet, count, fetchCost } = vi.hoisted(() => ({
  fetchFacet: vi.fn(),
  count: vi.fn(),
  fetchCost: vi.fn(),
}));
vi.mock("@/src/utils/api", () => ({
  api: {
    useUtils: () => ({
      dashboard: { executeQuery: { fetch: fetchCost } },
      events: { all: { fetch: () => new Promise<never>(() => {}) } },
      client: {
        events: {
          countAll: { query: count },
          metadataValues: { query: fetchFacet },
        },
      },
    }),
  },
}));

const RANGE = {
  from: new Date("2026-12-01T00:00:00Z"),
  to: new Date("2026-12-08T00:00:00Z"),
};
const SCOPE = "user:project:last7Days";

const deferred = () => {
  let resolve: (rows: NameFacet[]) => void = () => {};
  const promise = new Promise<NameFacet[]>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
};

afterEach(() => {
  cleanup();
  localStorage.clear();
  fetchFacet.mockReset();
  fetchCost.mockReset();
});

function mountDiscovery(client: QueryClient) {
  return renderHook(() => useAgentDiscovery("project", SCOPE, RANGE), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

describe("agent name revalidation", () => {
  it("ignores superseded refresh responses before and after the current facets settle", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retryDelay: 0 } },
    });
    const older = AGENT_NAME_KEYS.map(() => deferred());
    const current = AGENT_NAME_KEYS.map(() => deferred());
    const attempts = new Map<string, number>();
    createNameSnapshotWriter(localStorage, SCOPE)(
      ["Warm", "Retired"],
      Date.now(),
    );
    for (const key of AGENT_NAME_KEYS)
      client.setQueryData(
        [
          "agents.names",
          SCOPE,
          key,
          RANGE.from.toISOString(),
          RANGE.to.toISOString(),
        ],
        [{ value: "Warm", count: 1 }],
      );
    // The transport deliberately ignores cancellation, as a reply may already be in flight.
    fetchFacet.mockImplementation(({ key }: { key: string }) => {
      const index = AGENT_NAME_KEYS.findIndex((candidate) => candidate === key);
      const attempt = attempts.get(key) ?? 0;
      attempts.set(key, attempt + 1);
      return (attempt === 0 ? older : current)[index].promise;
    });

    const { result, rerender } = mountDiscovery(client);
    await waitFor(() => expect(fetchFacet).toHaveBeenCalledTimes(3));
    await act(async () => {
      result.current.refresh();
    });
    await waitFor(() => expect(fetchFacet).toHaveBeenCalledTimes(6));
    await act(async () => {
      current[0].resolve([{ value: "Fresh", count: 3 }]);
      older[1].resolve([{ value: "Obsolete", count: 90 }]);
      older[2].resolve([{ value: "Obsolete", count: 99 }]);
      await Promise.all([
        current[0].promise,
        older[1].promise,
        older[2].promise,
      ]);
    });
    await waitFor(() =>
      expect(result.current.names.some((agent) => agent.name === "Fresh")).toBe(
        true,
      ),
    );
    rerender();
    expect(result.current.names.map((agent) => agent.name)).toEqual([
      "Warm",
      "Retired",
      "Fresh",
    ]);
    expect(readNameSnapshot(localStorage, SCOPE, Date.now())).toEqual([
      "Warm",
      "Retired",
    ]);

    await act(async () => {
      current[1].resolve([{ value: "Fresh", count: 7 }]);
      current[2].resolve([{ value: "Fresh", count: 9 }]);
    });
    await waitFor(() => expect(result.current.isRefreshing).toBe(false));
    expect(readNameSnapshot(localStorage, SCOPE, Date.now())).toEqual([
      "Fresh",
    ]);
    await act(async () => {
      older[0].resolve([{ value: "Obsolete", count: 100 }]);
    });
    rerender();
    expect(result.current.names).toEqual([
      { name: "Fresh", estimate: 9, keys: [...AGENT_NAME_KEYS] },
    ]);
    expect(readNameSnapshot(localStorage, SCOPE, Date.now())).toEqual([
      "Fresh",
    ]);
    client.clear();
  });

  it("keeps warm names through a partial fresh failure even with cached query results, then retires only after retry succeeds", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retryDelay: 0 } },
    });
    const first = deferred();
    const second = deferred();
    const cappedName = "😀".repeat(200);
    let failing = true;
    createNameSnapshotWriter(localStorage, SCOPE)(
      ["Cached", "Retired"],
      Date.now(),
    );
    for (const key of AGENT_NAME_KEYS)
      client.setQueryData(
        [
          "agents.names",
          SCOPE,
          key,
          RANGE.from.toISOString(),
          RANGE.to.toISOString(),
        ],
        key === AGENT_NAME_KEYS[0] ? [{ value: "Cached", count: 2 }] : [],
      );
    fetchFacet.mockImplementation(({ key }: { key: string }) => {
      if (key === AGENT_NAME_KEYS[0]) return first.promise;
      if (key === AGENT_NAME_KEYS[1]) return second.promise;
      return failing
        ? Promise.reject(new Error("Timed out"))
        : Promise.resolve([]);
    });

    const { result } = mountDiscovery(client);
    expect(result.current.names.map((agent) => agent.name)).toEqual([
      "Cached",
      "Retired",
    ]);
    expect(result.current.isRefreshing).toBe(true);
    await act(async () => {
      first.resolve([
        { value: "New", count: 3 },
        { value: cappedName, count: 2 },
      ]);
      second.resolve([{ value: "New", count: 7 }]);
    });
    await waitFor(() => expect(result.current.failed).toBe(1));
    expect(result.current.names.map((agent) => agent.name)).toEqual([
      "Cached",
      "Retired",
      "New",
      cappedName,
    ]);
    expect(readNameSnapshot(localStorage, SCOPE, Date.now())).toEqual([
      "Cached",
      "Retired",
    ]);

    failing = false;
    await act(() => result.current.retry());
    await waitFor(() => expect(result.current.failed).toBe(0));
    await waitFor(() => expect(result.current.isRefreshing).toBe(false));
    expect(result.current.names).toEqual([
      {
        name: "New",
        estimate: 7,
        keys: [AGENT_NAME_KEYS[0], AGENT_NAME_KEYS[1]],
      },
      { name: cappedName, estimate: 2, keys: [AGENT_NAME_KEYS[0]] },
    ]);
    expect(readNameSnapshot(localStorage, SCOPE, Date.now())).toEqual(["New"]);

    const next = AGENT_NAME_KEYS.map(() => deferred());
    fetchFacet.mockImplementation(({ key }: { key: string }) => {
      const index = AGENT_NAME_KEYS.findIndex((candidate) => candidate === key);
      return next[index].promise;
    });
    await act(async () => {
      result.current.refresh();
    });
    await waitFor(() => expect(result.current.isRefreshing).toBe(true));
    await act(async () => {
      next[0].resolve([{ value: "New", count: 5 }]);
    });
    await waitFor(() =>
      expect(result.current.names).toEqual([
        {
          name: "New",
          estimate: 7,
          keys: [AGENT_NAME_KEYS[0], AGENT_NAME_KEYS[1]],
        },
        { name: cappedName, estimate: null, keys: [] },
      ]),
    );
    await act(async () => {
      next[1].resolve([]);
      next[2].resolve([]);
    });
    await waitFor(() => expect(result.current.isRefreshing).toBe(false));
    expect(result.current.names).toEqual([
      { name: "New", estimate: 5, keys: [AGENT_NAME_KEYS[0]] },
    ]);
    client.clear();
  });

  it("hides cached names and clears browser persistence on an access error without retrying it", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retryDelay: 0 } },
    });
    const denied = TRPCClientError.from({
      error: {
        code: -32003,
        message: "Forbidden",
        data: { code: "FORBIDDEN", httpStatus: 403 },
      },
    });
    createNameSnapshotWriter(localStorage, SCOPE)(["Private name"], Date.now());
    fetchFacet.mockImplementation(({ key }: { key: string }) =>
      key === AGENT_NAME_KEYS[0]
        ? Promise.reject(denied)
        : Promise.resolve([{ value: "Successful facet", count: 1 }]),
    );

    const { result } = mountDiscovery(client);
    await waitFor(() => expect(result.current.accessDenied).toBe(true));
    await waitFor(() => expect(result.current.isRefreshing).toBe(false));
    expect(result.current.names).toEqual([]);
    expect(readNameSnapshot(localStorage, SCOPE, Date.now())).toEqual([]);
    expect(
      fetchFacet.mock.calls.filter(
        ([input]) => input.key === AGENT_NAME_KEYS[0],
      ),
    ).toHaveLength(1);
    client.clear();
  });
  it("starts a new cycle when the scope changes under a mounted owner", async () => {
    const client = new QueryClient();
    const next = "user:project:last30Days";
    createNameSnapshotWriter(localStorage, SCOPE)(["Warm"], Date.now());
    createNameSnapshotWriter(localStorage, next)(["Other"], Date.now());
    fetchFacet.mockImplementation(() => new Promise<never>(() => {}));

    const { result, rerender } = renderHook(
      ({ scope }) => useAgentDiscovery("project", scope, RANGE),
      {
        initialProps: { scope: SCOPE },
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );
    expect(result.current.names.map((agent) => agent.name)).toEqual(["Warm"]);

    rerender({ scope: next });
    expect(result.current.names.map((agent) => agent.name)).toEqual(["Other"]);
    client.clear();
  });
});

it("keeps a completed trace count visible during slow and failed sibling requests", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retryDelay: 0 } },
  });
  const slow = deferred();
  count.mockImplementation(async ({ agentScope }) => {
    if (agentScope.name === "Waiting") {
      await slow.promise;
      throw new Error("unavailable");
    }
    return { uniqueTraceCount: 4, totalCount: 9 };
  });
  const { result } = renderHook(
    () => useAgentListCounts("project", ["Ready", "Waiting"], RANGE, "traces"),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await waitFor(() => expect(result.current.data?.get("Ready")).toBe(4));
  expect(
    orderByAgentCount(
      [{ name: "Waiting" }, { name: "Ready" }],
      result.current.data,
    ),
  ).toEqual([{ name: "Ready" }, { name: "Waiting" }]);
  slow.resolve([]);
  await waitFor(() => expect(result.current.isError).toBe(true));
  expect([...result.current.data!]).toEqual([["Ready", 4]]);
  client.clear();
});

it("holds the card order while counts load or refresh, then ranks once", () => {
  const agents = [{ name: "First" }, { name: "Second" }, { name: "Third" }];
  const loaded = new Map([
    ["First", 1],
    ["Second", 5],
    ["Third", 9],
  ]);
  const refreshed = new Map([...loaded, ["First", 100]]);
  const { result, rerender } = renderHook(
    (counts: {
      data: Map<string, number>;
      isPending: boolean;
      isFetching: boolean;
    }) => useHeldAgentOrder(agents, counts),
    {
      initialProps: {
        data: new Map([["Third", 9]]),
        isPending: true,
        isFetching: true,
      },
    },
  );
  expect(result.current).toEqual(agents);

  const ranked = [{ name: "Third" }, { name: "Second" }, { name: "First" }];
  rerender({ data: loaded, isPending: false, isFetching: false });
  expect(result.current).toEqual(ranked);

  rerender({ data: refreshed, isPending: false, isFetching: true });
  expect(result.current).toEqual(ranked);

  rerender({ data: refreshed, isPending: false, isFetching: false });
  expect(result.current).toEqual([
    { name: "First" },
    { name: "Third" },
    { name: "Second" },
  ]);
});

it("keeps known sort values while adding names only within the same metric, period and project", async () => {
  const client = new QueryClient();
  fetchCost
    .mockResolvedValueOnce([{ costType: "total", sum_costByType: 8 }])
    .mockImplementation(() => new Promise<never>(() => {}));
  const initial = {
    projectId: "p",
    names: ["Ready"],
    range: RANGE,
    sort: "cost" as "cost" | "lastRun",
  };
  const { result, rerender } = renderHook(
    ({ projectId, names, range, sort }) =>
      useAgentSortValues(projectId, names, range, sort),
    {
      initialProps: initial,
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await waitFor(() => expect(result.current.data?.get("Ready")).toBe(8));
  rerender({ ...initial, names: ["Ready", "Loading"] });
  expect(result.current.data?.get("Ready")).toBe(8);
  expect(result.current.data?.has("Loading")).toBe(false);
  rerender({ ...initial, projectId: "other" });
  expect(result.current.data?.has("Ready")).toBeFalsy();
  rerender({
    ...initial,
    range: { ...RANGE, from: new Date("2026-12-02T00:00:00Z") },
  });
  expect(result.current.data?.has("Ready")).toBeFalsy();
  rerender({ ...initial, sort: "lastRun" });
  expect(result.current.data?.has("Ready")).toBeFalsy();
});
