import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { AGENT_NAME_KEYS } from "../lib/discovery";
import { useAgentNameConfirmation } from "./useAgentNameConfirmation";
import { useNativeAgentReader } from "./useNativeAgentReader";
import { agentScopeSchema } from "@langfuse/shared";
const { list, metadata } = vi.hoisted(() => ({
  list: vi.fn(),
  metadata: vi.fn(),
}));
vi.mock("@/src/utils/api", () => ({
  api: {
    useUtils: () => ({
      client: {
        events: { all: { query: list }, batchIO: { query: metadata } },
      },
    }),
  },
}));
afterEach(() => {
  cleanup();
  list.mockReset();
  metadata.mockReset();
});
it("keeps independent request scopes on native reads without adding filter columns", async () => {
  const observation = {
    id: "span",
    traceId: "trace",
    startTime: new Date("2026-12-05T00:00:00Z"),
  };
  list.mockImplementation(({ agentScope, filter }) => {
    const parsedScope = agentScopeSchema.optional().parse(agentScope);
    if (
      filter.some((f: { column: string }) =>
        ["agentName", "requireAgentRun"].includes(f.column),
      )
    )
      throw new Error("Ordinary filters cannot carry agent selection");
    return Promise.resolve({
      observations: [{ ...observation, scope: parsedScope ?? "unscoped" }],
      hasMore: false,
    });
  });
  const { result } = renderHook(() => useNativeAgentReader());
  const filter = [
    {
      type: "string" as const,
      column: "traceId",
      operator: "=" as const,
      value: "trace",
    },
  ];
  for (const scope of [
    undefined,
    { name: "Researcher" },
    { requireRun: true },
    { name: "Researcher", requireRun: true },
  ]) {
    const rows = await result.current.list(
      "project",
      filter,
      12,
      new AbortController().signal,
      scope,
    );
    expect(rows.observations).toEqual([
      { ...observation, scope: scope ?? "unscoped" },
    ]);
  }
});

it("confirms capped names only from bounded full-value native metadata and reports an incomplete sample", async () => {
  const prefix = "x".repeat(200),
    exact = prefix + " exact";
  let limited = true;
  let currentName = exact;
  list.mockImplementation(({ filter }) =>
    Promise.resolve({
      observations: filter.some(
        (f: { key?: string }) => f.key === AGENT_NAME_KEYS[0],
      )
        ? [
            {
              id: "run",
              traceId: "trace",
              startTime: new Date("2026-12-05T00:00:00Z"),
            },
          ]
        : [],
      hasMore: limited,
    }),
  );
  metadata.mockImplementation(() =>
    Promise.resolve([
      {
        id: "run",
        traceId: "trace",
        metadata: JSON.stringify({ [AGENT_NAME_KEYS[0]]: currentName }),
      },
    ]),
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retryDelay: 0 } },
  });
  const { result } = renderHook(
    () =>
      useAgentNameConfirmation(
        "project",
        [{ name: prefix, keys: [AGENT_NAME_KEYS[0]], estimate: 1 }],
        {
          from: new Date("2026-12-03T00:00:00Z"),
          to: new Date("2026-12-09T23:59:59Z"),
        },
      ).get(prefix),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await waitFor(() =>
    expect(result.current).toMatchObject({
      status: "success",
      capped: true,
      partial: true,
      names: [{ name: exact, keys: [AGENT_NAME_KEYS[0]], estimate: null }],
    }),
  );
  expect(list.mock.calls.every(([input]) => input.limit <= 20)).toBe(true);
  expect(metadata).toHaveBeenCalledTimes(1);
  currentName = prefix + " replacement";
  await act(async () => {
    if (result.current?.status === "success") result.current.retry();
  });
  await waitFor(() =>
    expect(result.current).toMatchObject({
      status: "success",
      partial: true,
      names: [{ name: exact }, { name: currentName }],
    }),
  );
  limited = false;
  await act(async () => {
    if (result.current?.status === "success") result.current.retry();
  });
  await waitFor(() =>
    expect(result.current).toMatchObject({
      status: "success",
      partial: false,
      names: [{ name: currentName }],
    }),
  );
  client.clear();
});
