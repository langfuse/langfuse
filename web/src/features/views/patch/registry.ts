import { z } from "zod";
import { compileFilter } from "./filterExpr";
import { compileFormula } from "./formula";
import { isInternalTemplate } from "./links";
import type { PortType } from "./signals";

const key = z.string().max(200);
const title = z.string().max(120);
const rangeDays = z.number().int().min(1).max(90);

export const metricMeasures = [
  "count",
  "latency",
  "traceId",
  "uniqueUserIds",
  "uniqueSessionIds",
] as const;

const measureAggregation: Record<
  (typeof metricMeasures)[number],
  "count" | "avg" | "uniq"
> = {
  count: "count",
  latency: "avg",
  traceId: "uniq",
  uniqueUserIds: "uniq",
  uniqueSessionIds: "uniq",
};

export function aggregationForMeasure(
  measure: (typeof metricMeasures)[number],
) {
  return measureAggregation[measure];
}

const metricsParams = z
  .object({
    measure: z.enum(metricMeasures),
    aggregation: z.enum(["count", "avg", "uniq"]),
    rangeDays,
    timeSeries: z.boolean(),
    granularity: z.enum(["hour", "day", "week"]),
    metadataKey: key,
    column: z.enum(["", "level", "type", "name"]),
    columnValue: z.string().max(80),
    dimension: z.enum(["", "name", "type", "level", "userId"]),
  })
  .strict()
  .superRefine((params, ctx) => {
    if (params.aggregation !== aggregationForMeasure(params.measure)) {
      ctx.addIssue({
        code: "custom",
        message: "Aggregation does not match the measure",
        path: ["aggregation"],
      });
    }
    if (params.timeSeries && params.dimension) {
      ctx.addIssue({
        code: "custom",
        message: "A time series cannot also group by a dimension",
        path: ["dimension"],
      });
    }
  });

export const nodeParams = {
  "query.metadataValues": z.object({ key: key.min(1), rangeDays }).strict(),
  "query.metrics": metricsParams,
  "transform.filter": z
    .object({ where: z.string().min(1).max(256) })
    .strict()
    .superRefine((params, ctx) => {
      try {
        compileFilter(params.where);
      } catch (error) {
        ctx.addIssue({
          code: "custom",
          message: error instanceof Error ? error.message : "Invalid filter",
        });
      }
    }),
  "transform.forEach": z.object({}).strict(),
  "transform.formula": z
    .object({ expression: z.string().min(1).max(256) })
    .strict()
    .superRefine((params, ctx) => {
      try {
        const compiled = compileFormula(params.expression);
        if (compiled.names.some((name) => !["a", "b", "c"].includes(name))) {
          ctx.addIssue({
            code: "custom",
            message: "Formula names are the inlets a, b, and c",
          });
        }
      } catch (error) {
        ctx.addIssue({
          code: "custom",
          message: error instanceof Error ? error.message : "Invalid formula",
        });
      }
    }),
  "transform.merge": z.object({}).strict(),
  "transform.select": z
    .object({
      columns: z.array(z.string().min(1).max(64)).min(1).max(8),
    })
    .strict(),
  "visual.chart": z.object({ title, kind: z.enum(["line", "bar"]) }).strict(),
  "visual.number": z.object({ title }).strict(),
  "visual.table": z.object({ title }).strict(),
  "visual.cards": z
    .object({
      hrefTemplate: z
        .string()
        .max(80)
        .refine(isInternalTemplate, "Link must stay inside this view"),
    })
    .strict(),
  "visual.text": z
    .object({ text: z.string().max(400), tone: z.enum(["title", "body"]) })
    .strict(),
  "visual.link": z
    .object({
      label: z.string().max(80),
      href: z
        .string()
        .max(80)
        .refine(isInternalTemplate, "Link must stay inside this view"),
    })
    .strict(),
  router: z.object({}).strict(),
} as const;

export type NodeType = keyof typeof nodeParams;

export type Port = { name: string; type: PortType; required?: boolean };

export type NodeSpec = {
  type: NodeType;
  category: "query" | "transform" | "visual" | "router";
  label: string;
  inlets: Port[];
  outlets: Port[];
};

const optional = false;

export const nodeRegistry: Record<NodeType, NodeSpec> = {
  "query.metadataValues": {
    type: "query.metadataValues",
    category: "query",
    label: "Metadata values",
    inlets: [],
    outlets: [{ name: "values", type: "list" }],
  },
  "query.metrics": {
    type: "query.metrics",
    category: "query",
    label: "Metrics",
    inlets: [{ name: "filterValue", type: "string", required: optional }],
    outlets: [{ name: "result", type: "any" }],
  },
  "transform.filter": {
    type: "transform.filter",
    category: "transform",
    label: "Filter",
    inlets: [{ name: "table", type: "table" }],
    outlets: [{ name: "table", type: "table" }],
  },
  "transform.forEach": {
    type: "transform.forEach",
    category: "transform",
    label: "For each",
    inlets: [{ name: "list", type: "list" }],
    outlets: [{ name: "item", type: "string" }],
  },
  "transform.formula": {
    type: "transform.formula",
    category: "transform",
    label: "Formula",
    inlets: [
      { name: "a", type: "number" },
      { name: "b", type: "number", required: optional },
      { name: "c", type: "number", required: optional },
    ],
    outlets: [{ name: "value", type: "number" }],
  },
  "transform.merge": {
    type: "transform.merge",
    category: "transform",
    label: "Merge",
    inlets: [
      { name: "a", type: "any" },
      { name: "b", type: "any" },
    ],
    outlets: [{ name: "out", type: "any" }],
  },
  "transform.select": {
    type: "transform.select",
    category: "transform",
    label: "Select",
    inlets: [{ name: "table", type: "table" }],
    outlets: [{ name: "table", type: "table" }],
  },
  "visual.chart": {
    type: "visual.chart",
    category: "visual",
    label: "Chart",
    inlets: [
      { name: "page", type: "boolean", required: optional },
      { name: "series", type: "series" },
    ],
    outlets: [],
  },
  "visual.number": {
    type: "visual.number",
    category: "visual",
    label: "Number",
    inlets: [
      { name: "page", type: "boolean", required: optional },
      { name: "value", type: "number" },
    ],
    outlets: [],
  },
  "visual.table": {
    type: "visual.table",
    category: "visual",
    label: "Table",
    inlets: [
      { name: "page", type: "boolean", required: optional },
      { name: "table", type: "table" },
    ],
    outlets: [],
  },
  "visual.cards": {
    type: "visual.cards",
    category: "visual",
    label: "Cards",
    inlets: [
      { name: "page", type: "boolean", required: optional },
      { name: "title", type: "string" },
      { name: "value", type: "number", required: optional },
    ],
    outlets: [],
  },
  "visual.text": {
    type: "visual.text",
    category: "visual",
    label: "Text",
    inlets: [
      { name: "page", type: "boolean", required: optional },
      { name: "text", type: "string", required: optional },
    ],
    outlets: [],
  },
  "visual.link": {
    type: "visual.link",
    category: "visual",
    label: "Link",
    inlets: [
      { name: "page", type: "boolean", required: optional },
      { name: "label", type: "string", required: optional },
    ],
    outlets: [],
  },
  router: {
    type: "router",
    category: "router",
    label: "Router",
    inlets: [],
    outlets: [
      { name: "index", type: "boolean" },
      { name: "detail", type: "boolean" },
      { name: "agent", type: "string" },
    ],
  },
};

export const nodeTypes = Object.keys(nodeRegistry) as NodeType[];

export function portsCompatible(from: PortType, to: PortType) {
  return from === "any" || to === "any" || from === to;
}
