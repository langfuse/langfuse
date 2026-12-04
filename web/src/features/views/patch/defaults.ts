import { nodeParams, type NodeType } from "./registry";
import type { PatchNode } from "./schema";

const defaults: Record<NodeType, unknown> = {
  "query.metadataValues": { key: "gen_ai.agent.name", rangeDays: 14 },
  "query.metrics": {
    measure: "count",
    aggregation: "count",
    rangeDays: 14,
    timeSeries: false,
    granularity: "day",
    metadataKey: "gen_ai.agent.name",
    column: "",
    columnValue: "",
    dimension: "",
  },
  "transform.filter": { where: "value > 0" },
  "transform.forEach": {},
  "transform.formula": { expression: "a + b" },
  "transform.merge": {},
  "transform.select": { columns: ["name", "value"] },
  "visual.chart": { title: "Chart", kind: "line" },
  "visual.number": { title: "Number" },
  "visual.table": { title: "Table" },
  "visual.cards": { hrefTemplate: "/{title}" },
  "visual.text": { text: "Text", tone: "body" },
  "visual.link": { label: "Open", href: "/" },
  router: {},
};

export function createNode(
  type: NodeType,
  id: string,
  x: number,
  y: number,
): PatchNode {
  return {
    id,
    type,
    x,
    y,
    params: nodeParams[type].parse(defaults[type]),
  } as PatchNode;
}
