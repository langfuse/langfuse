import { expect, it, vi } from "vitest";
import { topAgentPaths } from "./agentPaths";
import { agentScopeSchema, paginationZod } from "@langfuse/shared";
import { AGENT_NAME_KEYS } from "./discovery";
import {
  readRecentAgentCalls,
  readAgentNameLabels,
  AGENT_CALL_SAMPLE,
  AGENT_METADATA_VALUE_LIMIT,
  confirmAgentPrefix,
  type NativeAgentReader,
} from "./nativeAgentReads";

type NativeAgentObservation = Awaited<
  ReturnType<NativeAgentReader["list"]>
>["observations"][number];

it("keeps exact serialized labels and abstains on malformed or cut metadata", () => {
  expect(
    readAgentNameLabels(
      JSON.stringify({ [AGENT_NAME_KEYS[0]]: " Researcher " }),
    ),
  ).toEqual([{ key: AGENT_NAME_KEYS[0], name: " Researcher " }]);
  expect(readAgentNameLabels("{unfinished")).toEqual([]);
  expect(
    readAgentNameLabels({
      [AGENT_NAME_KEYS[0]]: "x".repeat(AGENT_METADATA_VALUE_LIMIT),
    }),
  ).toEqual([]);
  expect(readAgentNameLabels(null)).toEqual([]);
});

it("keeps a prefix lookup partial when duplicate versions mask missing candidate metadata", async () => {
  const prefix = "x".repeat(200),
    startTime = new Date("2026-12-05T00:00:00Z");
  const first = { id: "first", traceId: "trace", startTime },
    second = { ...first, id: "second" };
  const metadata = {
    id: first.id,
    traceId: "trace",
    metadata: { [AGENT_NAME_KEYS[0]]: prefix + " exact" },
  };
  const reader: NativeAgentReader = {
    list: async () => ({ observations: [first, second], hasMore: false }),
    trace: async () => ({
      observations: [],
      cutoffObservationsAfterMaxCount: false,
    }),
    metadata: async () => [metadata, metadata],
  };
  expect(
    await confirmAgentPrefix(
      reader,
      "project",
      prefix,
      { from: startTime, to: new Date(startTime.getTime() + 1) },
      new AbortController().signal,
    ),
  ).toMatchObject({ partial: true, names: [{ name: prefix + " exact" }] });
});

it("links only a child execution through complete unlabeled parent chains and skips capped or orphaned traces", async () => {
  const startTime = new Date("2026-12-05T00:00:00Z");
  const node = (
    id: string,
    parentObservationId: string | null,
    type = "SPAN",
    traceId = "complete",
  ): NativeAgentObservation => ({
    id,
    parentObservationId,
    type,
    traceId,
    startTime,
  });
  const complete = [
    { ...node("root", "external-request"), isRootObservation: true },
    node("planner", "root", "AGENT"),
    node("bridge", "planner", "EVENT"),
    node("researcher", "bridge", "AGENT"),
    node("sibling", "root", "AGENT"),
    node("judge", "sibling", "AGENT"),
  ];
  const traces: Record<string, NativeAgentObservation[]> = {
    complete,
    split: [
      node("planner", null, "AGENT", "split"),
      {
        ...node("researcher", "missing", "AGENT", "split"),
        isRootObservation: true,
      },
    ],
    orphan: [node("orphan-child", "missing", "AGENT", "orphan")],
    capped: [node("capped-child", null, "AGENT", "capped")],
  };
  const names: Record<string, string> = {
    planner: "Planner",
    researcher: "Researcher",
    sibling: "Researcher",
    judge: "Judge",
  };
  const reader: NativeAgentReader = {
    list: async (_projectId, filter, limit, _signal, agentScope) => {
      paginationZod.limit.parse(limit);
      expect(agentScopeSchema.parse(agentScope)).toEqual({ requireRun: true });
      expect(
        filter.some((value) =>
          ["agentName", "requireAgentRun"].includes(value.column),
        ),
      ).toBe(false);
      const trace = filter.find((value) => value.column === "traceId");
      return {
        observations:
          trace && typeof trace.value === "string"
            ? traces[trace.value].filter((value) => value.type === "AGENT")
            : [
                complete[1],
                complete[3],
                traces.orphan[0],
                traces.capped[0],
                traces.split[0],
              ],
        hasMore: false,
      };
    },
    trace: async (_projectId, traceId) => ({
      observations: traces[traceId],
      cutoffObservationsAfterMaxCount: traceId === "capped",
    }),
    metadata: async (_projectId, observations) =>
      observations.map((observation) => ({
        id: observation.id,
        traceId: observation.traceId!,
        metadata: JSON.stringify(
          names[observation.id]
            ? {
                [AGENT_NAME_KEYS[0]]: names[observation.id],
                "attributes.openinference.span.kind": "AGENT",
              }
            : {},
        ),
      })),
  };
  const result = await readRecentAgentCalls(
    reader,
    "project",
    {
      from: new Date("2026-12-03T00:00:00Z"),
      to: new Date("2026-12-09T23:59:59Z"),
    },
    new AbortController().signal,
  );
  // A second Researcher at the root cannot extend the Planner's child path.
  expect(topAgentPaths(result.traces, 7).map((path) => path.agents)).toEqual([
    ["Planner", "Researcher"],
    ["Researcher", "Judge"],
  ]);
  expect(result).toMatchObject({
    inspectedTraceCount: 1,
    observationCount: 6,
    skippedTraceCount: 3,
    calls: [
      {
        from: "Planner",
        to: "Researcher",
        count: 1,
        examples: [
          {
            traceId: "complete",
            observationId: "researcher",
            startTime: startTime.toISOString(),
          },
        ],
      },
      { from: "Researcher", to: "Judge", count: 1 },
    ],
  });
});

it("reports each inspected trace's entry agents and caller and callee pairs, with their runs", async () => {
  const inRange = new Date("2026-12-05T00:00:00Z");
  const node = (
    id: string,
    parentObservationId: string | null,
    type = "SPAN",
    startTime = inRange,
  ): NativeAgentObservation => ({
    id,
    parentObservationId,
    type,
    traceId: "trace",
    startTime,
  });
  const nodes = [
    node("root", null),
    node("router", "root", "AGENT"),
    node("writer-1", "router", "AGENT"),
    node("writer-2", "router", "AGENT"),
    node("reviewer", "root", "AGENT"),
    node("early", "root", "AGENT", new Date("2026-12-01T00:00:00Z")),
  ];
  const names: Record<string, string> = {
    router: "Router",
    "writer-1": "Writer",
    "writer-2": "Writer",
    reviewer: "Reviewer",
    early: "Early",
  };
  const reader: NativeAgentReader = {
    list: async () => ({
      observations: nodes.filter((value) => value.type === "AGENT"),
      hasMore: false,
    }),
    trace: async () => ({
      observations: nodes,
      cutoffObservationsAfterMaxCount: false,
    }),
    metadata: async (_projectId, observations) =>
      observations.map((observation) => ({
        id: observation.id,
        traceId: observation.traceId!,
        metadata: names[observation.id]
          ? { [AGENT_NAME_KEYS[0]]: names[observation.id] }
          : {},
      })),
  };
  const result = await readRecentAgentCalls(
    reader,
    "project",
    {
      from: new Date("2026-12-03T00:00:00Z"),
      to: new Date("2026-12-09T23:59:59Z"),
    },
    new AbortController().signal,
  );
  expect(result.traces).toMatchObject([
    {
      traceId: "trace",
      entries: [
        { name: "Router", runs: 1 },
        { name: "Reviewer", runs: 1 },
      ],
      pairs: [{ from: "Router", to: "Writer", runs: 2 }],
    },
  ]);
});

it("continues after skipped traces and counts each trace once across candidate pages", async () => {
  const startTime = new Date("2026-01-01");
  const range = { from: startTime, to: startTime };
  const signal = new AbortController().signal;
  const node = (traceId: string) => ({
    id: "agent",
    traceId,
    startTime,
    parentObservationId: null,
    type: "AGENT",
  });
  const reader: NativeAgentReader = {
    list: async (_, filters, _limit, _signal, _scope, page = 1) => {
      const trace = filters.find((f) => f.column === "traceId");
      if (trace && typeof trace.value === "string")
        return { observations: [node(trace.value)], hasMore: false };
      const pages = [["a", "failed", "deferred"], ["a", "b"], ["b"], ["c"]];
      return {
        observations: pages[page - 1].map(node),
        hasMore: page < pages.length,
      };
    },
    trace: async (_, id) => {
      if (id === "failed") throw new Error("offline");
      return {
        observations: [node(id)],
        cutoffObservationsAfterMaxCount: false,
      };
    },
    metadata: async (_, rows) =>
      rows.map((row) => ({
        traceId: row.traceId!,
        id: row.id,
        metadata: {
          [AGENT_NAME_KEYS[0]]: "Planner",
          // Both traces fit individually but together exceed the batch budget.
          payload:
            row.traceId === "b"
              ? ""
              : "x".repeat(Math.ceil(AGENT_CALL_SAMPLE.bytes / 2)),
        },
      })),
  };
  const progress: number[] = [];
  const first = await readRecentAgentCalls(
    reader,
    "project",
    range,
    signal,
    undefined,
    (p) => progress.push(p.checked),
  );
  expect(first).toMatchObject({ observationCount: 1, skipped: { request: 1 } });
  expect(progress).toEqual([0, 1, 2]);
  const second = await readRecentAgentCalls(
    reader,
    "project",
    range,
    signal,
    first.next,
  );
  expect(second.traces.map((t) => t.traceId)).toEqual(["deferred", "b"]);
  const third = await readRecentAgentCalls(
    reader,
    "project",
    range,
    signal,
    second.next,
  );
  expect(third.traces.map((t) => t.traceId)).toEqual(["c"]);
  expect(third.next).toBeUndefined();
});

it("resumes a failed candidate page and gives its first trace a fresh time budget", async () => {
  const startTime = new Date("2026-01-01");
  const range = { from: startTime, to: startTime };
  const signal = new AbortController().signal;
  const row = {
    id: "agent",
    traceId: "new",
    startTime,
    type: "AGENT",
    parentObservationId: null,
  };
  const requests: number[] = [];
  const reader: NativeAgentReader = {
    list: async (_, filters, _limit, _signal, _scope, page = 1) => {
      if (filters.some((f) => f.column === "traceId"))
        return { observations: [row], hasMore: false };
      requests.push(page);
      if (requests.length === 2) throw new Error("offline");
      return {
        observations: [{ ...row, traceId: page === 1 ? "seen" : "new" }],
        hasMore: true,
      };
    },
    trace: async (_, _id, readSignal) => {
      if (requests.length === 3) {
        vi.advanceTimersByTime(AGENT_CALL_SAMPLE.milliseconds);
        readSignal.throwIfAborted();
      }
      return { observations: [row], cutoffObservationsAfterMaxCount: false };
    },
    metadata: async () => [
      { ...row, metadata: { [AGENT_NAME_KEYS[0]]: "Planner" } },
    ],
  };
  vi.useFakeTimers();
  try {
    const interrupted = await readRecentAgentCalls(
      reader,
      "project",
      range,
      signal,
      { pending: [], page: 1, seen: ["seen"] },
    );
    expect(interrupted.next?.page).toBe(2);
    const slow = await readRecentAgentCalls(
      reader,
      "project",
      range,
      signal,
      interrupted.next,
    );
    expect(slow.next?.pending).toEqual(["new"]);
    expect(slow.skippedTraceCount).toBe(0);
    const fresh = await readRecentAgentCalls(
      reader,
      "project",
      range,
      signal,
      slow.next,
    );
    expect(fresh.skipped.timeout).toBe(1);
    expect(fresh.next?.pending).toEqual([]);
    expect(requests).toEqual([1, 2, 2]);
  } finally {
    vi.useRealTimers();
  }
});

it("shows a recorded agent under an unnamed request wrapper without inventing a handoff", async () => {
  const startTime = new Date("2026-01-01");
  const wrapper = {
    traceId: "trace",
    id: "request",
    type: "AGENT",
    parentObservationId: null,
    startTime,
  };
  const run = { ...wrapper, id: "answer", parentObservationId: wrapper.id };
  const reader: NativeAgentReader = {
    list: async () => ({ observations: [run], hasMore: false }),
    trace: async () => ({
      observations: [wrapper, run],
      cutoffObservationsAfterMaxCount: false,
    }),
    metadata: async () => [
      { ...wrapper, metadata: {} },
      {
        ...run,
        metadata: {
          "attributes.gen_ai.agent.name": "Assistant",
          "attributes.gen_ai.operation.name": "invoke_agent",
        },
      },
    ],
  };
  const result = await readRecentAgentCalls(
    reader,
    "project",
    { from: startTime, to: startTime },
    new AbortController().signal,
  );
  expect(result.calls).toEqual([]);
  expect(result.traces[0].entries).toEqual([{ name: "Assistant", runs: 1 }]);
  expect(topAgentPaths(result.traces, 7)).toMatchObject([
    { agents: ["Assistant"], traces: 1, example: { observationId: "answer" } },
  ]);
});
