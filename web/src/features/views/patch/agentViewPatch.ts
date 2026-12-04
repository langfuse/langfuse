import type { NodeType } from "./registry";
import { parsePatch, type Patch, type PatchNode } from "./schema";

type Params<T extends NodeType> = Extract<PatchNode, { type: T }>["params"];

function node<T extends NodeType>(
  id: string,
  type: T,
  x: number,
  y: number,
  params: Params<T>,
): PatchNode {
  return { id, type, x, y, params } as PatchNode;
}

const days = {
  rangeDays: 14,
  granularity: "day" as const,
  metadataKey: "",
  column: "" as const,
  columnValue: "",
  dimension: "" as const,
  timeSeries: false,
};

function metrics(
  id: string,
  x: number,
  y: number,
  params: Partial<Params<"query.metrics">> &
    Pick<Params<"query.metrics">, "measure" | "aggregation" | "metadataKey">,
) {
  return node(id, "query.metrics", x, y, {
    ...days,
    ...params,
  });
}

/** Flagship patch: agent list, then one agent page of charts and counts. */
export function agentViewPatch(): Patch {
  const nodes: PatchNode[] = [
    node("genNames", "query.metadataValues", 40, 40, {
      key: "gen_ai.agent.name",
      rangeDays: 14,
    }),
    node("lfNames", "query.metadataValues", 40, 200, {
      key: "langfuse.agent.name",
      rangeDays: 14,
    }),
    node("names", "transform.merge", 340, 110, {}),
    node("each", "transform.forEach", 620, 110, {}),
    node("route", "router", 40, 420, {}),
    node("listTitle", "visual.text", 620, 20, {
      text: "Agents",
      tone: "title",
    }),
    metrics("runsGen", 940, 40, {
      measure: "traceId",
      aggregation: "uniq",
      metadataKey: "gen_ai.agent.name",
    }),
    metrics("runsLf", 940, 220, {
      measure: "traceId",
      aggregation: "uniq",
      metadataKey: "langfuse.agent.name",
    }),
    node("runs", "transform.formula", 1260, 120, { expression: "a + b" }),
    node("cards", "visual.cards", 1580, 110, { hrefTemplate: "/{title}" }),
    node("heading", "visual.text", 940, 420, { text: "", tone: "title" }),
    node("back", "visual.link", 1260, 420, { label: "All agents", href: "/" }),
    metrics("seriesGen", 940, 560, {
      measure: "count",
      aggregation: "count",
      timeSeries: true,
      metadataKey: "gen_ai.agent.name",
    }),
    metrics("seriesLf", 940, 760, {
      measure: "count",
      aggregation: "count",
      timeSeries: true,
      metadataKey: "langfuse.agent.name",
    }),
    node("series", "transform.merge", 1260, 650, {}),
    node("chart", "visual.chart", 1580, 620, { title: "Runs", kind: "line" }),
    metrics("errGen", 940, 960, {
      measure: "count",
      aggregation: "count",
      metadataKey: "gen_ai.agent.name",
      column: "level",
      columnValue: "ERROR",
    }),
    metrics("errLf", 940, 1160, {
      measure: "count",
      aggregation: "count",
      metadataKey: "langfuse.agent.name",
      column: "level",
      columnValue: "ERROR",
    }),
    node("errs", "transform.formula", 1260, 1060, { expression: "a + b" }),
    node("errNum", "visual.number", 1580, 1040, { title: "Errors" }),
    metrics("lat", 940, 1360, {
      measure: "latency",
      aggregation: "avg",
      metadataKey: "gen_ai.agent.name",
    }),
    metrics("latLf", 940, 1520, {
      measure: "latency",
      aggregation: "avg",
      metadataKey: "langfuse.agent.name",
    }),
    node("latSum", "transform.formula", 1260, 1440, { expression: "a + b" }),
    node("latSec", "transform.formula", 1480, 1440, { expression: "a / 1000" }),
    node("latNum", "visual.number", 1740, 1440, { title: "Latency (s)" }),
    metrics("toolsGen", 940, 1760, {
      measure: "count",
      aggregation: "count",
      metadataKey: "gen_ai.agent.name",
      column: "type",
      columnValue: "TOOL",
      dimension: "name",
    }),
    metrics("toolsLf", 940, 1960, {
      measure: "count",
      aggregation: "count",
      metadataKey: "langfuse.agent.name",
      column: "type",
      columnValue: "TOOL",
      dimension: "name",
    }),
    node("tools", "transform.merge", 1260, 1860, {}),
    node("toolTable", "visual.table", 1580, 1860, { title: "Tools" }),
  ];

  const wires: Array<[string, string, string, string]> = [
    ["genNames", "values", "names", "a"],
    ["lfNames", "values", "names", "b"],
    ["names", "out", "each", "list"],
    ["route", "index", "listTitle", "page"],
    ["each", "item", "runsGen", "filterValue"],
    ["each", "item", "runsLf", "filterValue"],
    ["runsGen", "result", "runs", "a"],
    ["runsLf", "result", "runs", "b"],
    ["route", "index", "cards", "page"],
    ["each", "item", "cards", "title"],
    ["runs", "value", "cards", "value"],
    ["route", "detail", "heading", "page"],
    ["route", "agent", "heading", "text"],
    ["route", "detail", "back", "page"],
    ["route", "agent", "seriesGen", "filterValue"],
    ["route", "agent", "seriesLf", "filterValue"],
    ["seriesGen", "result", "series", "a"],
    ["seriesLf", "result", "series", "b"],
    ["route", "detail", "chart", "page"],
    ["series", "out", "chart", "series"],
    ["route", "agent", "errGen", "filterValue"],
    ["route", "agent", "errLf", "filterValue"],
    ["errGen", "result", "errs", "a"],
    ["errLf", "result", "errs", "b"],
    ["route", "detail", "errNum", "page"],
    ["errs", "value", "errNum", "value"],
    ["route", "agent", "lat", "filterValue"],
    ["route", "agent", "latLf", "filterValue"],
    ["lat", "result", "latSum", "a"],
    ["latLf", "result", "latSum", "b"],
    ["route", "detail", "latNum", "page"],
    ["latSum", "value", "latSec", "a"],
    ["latSec", "value", "latNum", "value"],
    ["route", "agent", "toolsGen", "filterValue"],
    ["route", "agent", "toolsLf", "filterValue"],
    ["toolsGen", "result", "tools", "a"],
    ["toolsLf", "result", "tools", "b"],
    ["route", "detail", "toolTable", "page"],
    ["tools", "out", "toolTable", "table"],
  ];

  const parsed = parsePatch({
    version: 1,
    nodes,
    connections: wires.map(
      ([fromNode, fromOutlet, toNode, toInlet], index) => ({
        id: `w${index}`,
        fromNode,
        fromOutlet,
        toNode,
        toInlet,
      }),
    ),
  });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.patch;
}

/** A one-node patch so a new view can be saved before any wires exist. */
export function blankViewPatch(): Patch {
  const parsed = parsePatch({
    version: 1,
    nodes: [
      node("title", "visual.text", 80, 80, {
        text: "Untitled view",
        tone: "title",
      }),
    ],
    connections: [],
  });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.patch;
}
