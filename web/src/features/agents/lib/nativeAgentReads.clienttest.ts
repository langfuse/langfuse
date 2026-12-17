import { expect, it } from "vitest";
import { countFanOutTraces } from "../components/fanout/fanOutFlows";
import { topAgentPaths } from "./agentPaths";
import { agentScopeSchema, paginationZod } from "@langfuse/shared";
import { AGENT_NAME_KEYS } from "./discovery";
import {
  readRecentAgentCalls,
  AGENT_CALL_SAMPLE,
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
      if (!agentScope) return { observations: [], hasMore: false };
      paginationZod.limit.parse(limit);
      if (filter.some((value) => value.column === "traceId")) {
        expect(agentScopeSchema.parse(agentScope)).toEqual({
          requireRun: true,
        });
      }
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

it("refills a crowded alias without resampling the same dense trace", async () => {
  const startTime = new Date("2026-12-05T00:00:00Z");
  const rows = Array.from(
    { length: AGENT_CALL_SAMPLE.traces + 1 },
    (_, trace) =>
      Array.from(
        { length: trace === 0 ? AGENT_CALL_SAMPLE.spans : 2 },
        (_, span) => ({
          traceId: String(trace),
          id: String(span),
          parentObservationId: span === 0 ? null : "0",
          type: "GENERATION",
          startTime: new Date(startTime.getTime() - trace),
        }),
      ),
  );
  const reader: NativeAgentReader = {
    list: async (_projectId, filter, limit, _signal, scope) => {
      const excluded = filter.find((f) => f.column === "traceId");
      const candidates =
        !scope &&
        filter.some(
          (f) => f.type === "stringObject" && f.key === AGENT_NAME_KEYS[0],
        )
          ? rows
              .flat()
              .filter(
                ({ traceId }) =>
                  !(
                    excluded?.type === "stringOptions" &&
                    excluded.operator === "none of" &&
                    excluded.value.includes(traceId)
                  ),
              )
          : [];
      return {
        observations: candidates.slice(0, paginationZod.limit.parse(limit)),
        hasMore: candidates.length > limit,
      };
    },
    trace: async (_projectId, traceId) => ({
      observations: rows[Number(traceId)],
      cutoffObservationsAfterMaxCount: false,
    }),
    metadata: async (_projectId, observations) =>
      observations.map(({ id, traceId }) => ({
        id,
        traceId: traceId!,
        metadata: { [AGENT_NAME_KEYS[0]]: "Assistant" },
      })),
  };
  const sample = await readRecentAgentCalls(
    reader,
    "project",
    { from: new Date(startTime.getTime() - 1000), to: startTime },
    new AbortController().signal,
  );
  expect(sample.traces.map((trace) => trace.traceId)).toEqual(
    rows.slice(0, AGENT_CALL_SAMPLE.traces).map(([row]) => row.traceId),
  );
  expect(sample.capped).toBe(true);

  const recorded = rows
    .slice(0, AGENT_CALL_SAMPLE.traces)
    .map(([row]) => ({ ...row, type: "AGENT" }));
  const complete = await readRecentAgentCalls(
    {
      ...reader,
      list: async (_projectId, filter) => {
        const trace = filter.find((f) => f.column === "traceId");
        return {
          observations: trace
            ? recorded.filter((row) => row.traceId === trace.value)
            : recorded,
          hasMore: false,
        };
      },
      trace: async (_projectId, id) => ({
        observations: [recorded[Number(id)]],
        cutoffObservationsAfterMaxCount: false,
      }),
    },
    "project",
    { from: new Date(startTime.getTime() - 1000), to: startTime },
    new AbortController().signal,
  );
  expect(complete.inspectedTraceCount).toBe(AGENT_CALL_SAMPLE.traces);
  expect(complete.capped).toBe(false);
});

it("samples named-only traces once and never turns co-occurrence or conflicting aliases into handoffs", async () => {
  const startTime = new Date("2026-12-05T00:00:00Z");
  const [agent, langchain, genAi] = AGENT_NAME_KEYS;
  const labels: Record<string, Record<string, string>> = {
    past: { [agent]: "Assistant" },
    assistant: { [genAi]: "Assistant", [agent]: "Assistant" },
    child: { [langchain]: "Assistant" },
    other: { [agent]: "Other" },
    conflict: { [agent]: "Assistant", [langchain]: "Other" },
  };
  const trace = (traceId: string, extra: string[] = []) => [
    {
      traceId,
      id: "root",
      parentObservationId: null,
      type: "AGENT",
      startTime,
    },
    {
      traceId,
      id: "assistant",
      parentObservationId: "root",
      type: "AGENT",
      startTime,
    },
    ...["child", ...extra].map((id) => ({
      traceId,
      id,
      parentObservationId: "assistant",
      type: "GENERATION",
      startTime: new Date(startTime.getTime() + 1),
    })),
  ];
  const rows = [
    ...trace("single"),
    {
      traceId: "single",
      id: "past",
      parentObservationId: null,
      startTime: new Date(startTime.getTime() - 1),
      type: "AGENT",
    },
    ...trace("multiple", ["other"]),
    ...trace("ambiguous", ["conflict"]),
    ...trace("versions"),
  ];
  const reader: NativeAgentReader = {
    list: async (_projectId, filter, _limit, _signal, scope) => ({
      observations: scope?.requireRun
        ? rows.filter(
            (row) =>
              row.id === "past" &&
              filter.some(
                (f) => f.column === "traceId" && f.value === row.traceId,
              ),
          )
        : rows.filter((row) =>
            filter.some(
              (f) =>
                f.type === "stringObject" &&
                f.operator === "is set" &&
                labels[row.id]?.[f.key],
            ),
          ),
      hasMore: false,
    }),
    trace: async (_projectId, traceId) => ({
      observations: rows.filter((row) => row.traceId === traceId),
      cutoffObservationsAfterMaxCount: false,
    }),
    metadata: async (_projectId, observations) =>
      observations.flatMap(({ id, traceId }) => {
        const row = { id, traceId: traceId!, metadata: labels[id] ?? {} };
        if (traceId === "versions" && id === "child") {
          return [row, { ...row, metadata: labels.other }];
        }
        return [row, row];
      }),
  };
  const sample = await readRecentAgentCalls(
    reader,
    "project",
    {
      from: startTime,
      to: new Date(startTime.getTime() + 5),
    },
    new AbortController().signal,
  );
  expect(sample.inspectedTraceCount).toBe(3);
  expect(sample.skippedTraceCount).toBe(1);
  expect(sample.calls).toEqual([]);
  expect(sample.traces.flatMap((trace) => trace.entries)).toEqual([
    { name: "Assistant", runs: 0 },
  ]);
  const mixed = [
    ...sample.traces,
    { entries: [{ name: "Assistant", runs: 3 }], pairs: [] },
  ];
  expect(countFanOutTraces(mixed, null, "traces").entries).toEqual([
    { name: "Assistant", count: 2 },
  ]);
  expect(countFanOutTraces(mixed, null, "runs").entries).toEqual([
    { name: "Assistant", count: 3 },
  ]);
  expect(countFanOutTraces(sample.traces, null, "runs").entries).toEqual([]);
  expect(topAgentPaths(sample.traces, 7)).toMatchObject([
    {
      agents: ["Assistant"],
      inferred: 1,
      traces: 1,
      example: { traceId: "single", observationId: "assistant" },
    },
  ]);
});
