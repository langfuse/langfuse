import { expect, it } from "vitest";
import { agentViewPatch } from "./agentViewPatch";
import { evaluatePatch } from "./evaluate";
import { compileFilter } from "./filterExpr";
import { evaluateFormula } from "./formula";
import { PATCH_LIMITS } from "./limits";
import { parsePatch } from "./schema";
import type { QueryRequest, ResolvedQuery } from "./queryRequest";
import type { Signal } from "./signals";

const agents = [
  "planner",
  "retriever",
  "writer",
  "critic",
  "billing",
  "triage",
  "router",
  "memory",
  "voice",
  "handoff",
  "overflow",
  "spare",
];

function resolve(request: QueryRequest): ResolvedQuery {
  if (request.op === "metadataValues") {
    const values =
      request.key === "gen_ai.agent.name"
        ? agents.slice(0, 11)
        : ["planner", "billing", "langfuse-only"];
    return { ok: true, signal: { t: "list", v: values } };
  }
  if (request.timeSeries) {
    const base = request.metadataKey === "gen_ai.agent.name" ? 2 : 3;
    return {
      ok: true,
      signal: {
        t: "series",
        points: [
          { t: "2026-12-01", v: base },
          { t: "2026-12-02", v: base + 1 },
        ],
      },
    };
  }
  if (request.dimension) {
    return {
      ok: true,
      signal: {
        t: "table",
        columns: ["name", "value"],
        rows: [
          {
            name: "search",
            value: request.metadataKey === "gen_ai.agent.name" ? 2 : 1,
          },
        ],
      },
    };
  }
  const value = request.column === "level" ? 1 : request.filterValue.length;
  return { ok: true, signal: { t: "number", v: value } };
}

function run(path: string[]) {
  const calls: QueryRequest[] = [];
  const evaluation = evaluatePatch(agentViewPatch(), {
    path,
    resolve: (request) => {
      calls.push(request);
      return resolve(request);
    },
  });
  return { evaluation, calls };
}

it("evaluates the agent view graph, caps fan-out, and switches pages", () => {
  expect(evaluateFormula("a + b * 2", { a: 1, b: 3, c: null })).toBe(7);
  const keep = compileFilter("name = search and value > 1");
  expect(keep({ name: "search", value: 3 })).toBe(true);
  expect(keep({ name: "search", value: 1 })).toBe(false);

  const list = run([]);
  expect(list.evaluation.errors).toEqual([]);
  expect(list.evaluation.route).toEqual({ page: "index", agent: "" });
  expect(list.evaluation.warnings).toEqual([
    "For each kept the first 10 values",
  ]);

  const cards = list.evaluation.nodes.cards;
  expect(cards?.status).toBe("ready");
  expect(cards?.frames?.map((frame) => frame.key)).toEqual(agents.slice(0, 10));
  expect(cards?.frames?.map((frame) => frame.key)).not.toContain("overflow");
  expect(cards?.frames?.[0]?.inlets.value).toEqual({
    t: "number",
    v: "planner".length * 2,
  });
  expect(list.evaluation.nodes.chart?.status).toBe("hidden");
  expect(
    list.calls.some((call) => call.op === "metrics" && call.timeSeries),
  ).toBe(false);
  expect(list.calls.length).toBeLessThanOrEqual(PATCH_LIMITS.maxQueries);

  const detail = run(["billing"]);
  expect(detail.evaluation.route).toEqual({ page: "detail", agent: "billing" });
  expect(detail.evaluation.nodes.cards?.status).toBe("hidden");
  expect(detail.evaluation.nodes.chart?.inlets?.series).toEqual({
    t: "series",
    points: [
      { t: "2026-12-01", v: 5 },
      { t: "2026-12-02", v: 7 },
    ],
  } satisfies Signal);
  expect(detail.evaluation.nodes.errNum?.inlets?.value).toEqual({
    t: "number",
    v: 2,
  });
  expect(detail.evaluation.nodes.toolTable?.inlets?.table).toEqual({
    t: "table",
    columns: ["name", "value"],
    rows: [{ name: "search", value: 3 }],
  });
  expect(detail.calls.length).toBeLessThanOrEqual(PATCH_LIMITS.maxQueries);

  const cycled = parsePatch({
    version: 1,
    nodes: [
      {
        id: "a",
        type: "transform.formula",
        x: 0,
        y: 0,
        params: { expression: "a" },
      },
      {
        id: "b",
        type: "transform.formula",
        x: 0,
        y: 0,
        params: { expression: "a" },
      },
    ],
    connections: [
      {
        id: "ab",
        fromNode: "a",
        fromOutlet: "value",
        toNode: "b",
        toInlet: "a",
      },
      {
        id: "ba",
        fromNode: "b",
        fromOutlet: "value",
        toNode: "a",
        toInlet: "a",
      },
    ],
  });
  expect(cycled.ok).toBe(false);

  const foreign = parsePatch({
    version: 1,
    nodes: [],
    connections: [],
    projectId: "from-the-patch",
  });
  expect(foreign.ok).toBe(false);

  const metric = (
    id: string,
    measure: "count" | "latency" | "traceId",
    aggregation: "count" | "avg" | "uniq",
  ) => ({
    id,
    type: "query.metrics" as const,
    x: 0,
    y: 0,
    params: {
      measure,
      aggregation,
      rangeDays: 14,
      timeSeries: false,
      granularity: "day" as const,
      metadataKey: "gen_ai.agent.name",
      column: "" as const,
      columnValue: "",
      dimension: "" as const,
    },
  });
  const wide = parsePatch({
    version: 1,
    nodes: [
      {
        id: "names",
        type: "query.metadataValues",
        x: 0,
        y: 0,
        params: { key: "gen_ai.agent.name", rangeDays: 14 },
      },
      { id: "each", type: "transform.forEach", x: 0, y: 0, params: {} },
      metric("m1", "count", "count"),
      metric("m2", "latency", "avg"),
      metric("m3", "traceId", "uniq"),
      {
        id: "sum",
        type: "transform.formula",
        x: 0,
        y: 0,
        params: { expression: "a + b + c" },
      },
      {
        id: "num",
        type: "visual.number",
        x: 0,
        y: 0,
        params: { title: "Runs" },
      },
    ],
    connections: [
      {
        id: "w1",
        fromNode: "names",
        fromOutlet: "values",
        toNode: "each",
        toInlet: "list",
      },
      {
        id: "w2",
        fromNode: "each",
        fromOutlet: "item",
        toNode: "m1",
        toInlet: "filterValue",
      },
      {
        id: "w3",
        fromNode: "each",
        fromOutlet: "item",
        toNode: "m2",
        toInlet: "filterValue",
      },
      {
        id: "w4",
        fromNode: "each",
        fromOutlet: "item",
        toNode: "m3",
        toInlet: "filterValue",
      },
      {
        id: "w5",
        fromNode: "m1",
        fromOutlet: "result",
        toNode: "sum",
        toInlet: "a",
      },
      {
        id: "w6",
        fromNode: "m2",
        fromOutlet: "result",
        toNode: "sum",
        toInlet: "b",
      },
      {
        id: "w7",
        fromNode: "m3",
        fromOutlet: "result",
        toNode: "sum",
        toInlet: "c",
      },
      {
        id: "w8",
        fromNode: "sum",
        fromOutlet: "value",
        toNode: "num",
        toInlet: "value",
      },
    ],
  });
  expect(wide.ok).toBe(true);
  if (!wide.ok) return;
  const spent: QueryRequest[] = [];
  const capped = evaluatePatch(wide.patch, {
    path: [],
    resolve: (request) => {
      spent.push(request);
      if (request.op === "metadataValues") {
        return { ok: true, signal: { t: "list", v: agents.slice(0, 10) } };
      }
      return undefined;
    },
  });
  expect(capped.errors).toContain("This patch runs more than 25 queries");
  expect(spent.length).toBeLessThanOrEqual(PATCH_LIMITS.maxQueries);
});
