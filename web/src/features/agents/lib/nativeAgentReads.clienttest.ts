import { expect, it } from "vitest";
import { topAgentPaths } from "./agentPaths";
import { agentScopeSchema, paginationZod } from "@langfuse/shared";
import { AGENT_NAME_KEYS } from "./discovery";
import {
  readRecentAgentCalls,
  readAgentNameLabels,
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
    node("root", null),
    node("planner", "root", "AGENT"),
    node("bridge", "planner", "EVENT"),
    node("researcher", "bridge", "AGENT"),
    node("sibling", "root", "AGENT"),
    node("judge", "sibling", "AGENT"),
  ];
  const traces: Record<string, NativeAgentObservation[]> = {
    complete,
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
            : [complete[1], complete[3], traces.orphan[0], traces.capped[0]],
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
    skippedTraceCount: 2,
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
