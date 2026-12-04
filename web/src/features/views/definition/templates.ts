import { type ViewDefinition } from "@/src/features/views/definition/schema";
import {
  GALLERY_TEMPLATE_IDS,
  GALLERY_TEMPLATES,
  galleryTemplate,
} from "@/src/features/views/gallery/templates";
import {
  RESOURCE_TEMPLATE_IDS,
  RESOURCE_TEMPLATES,
  resourceTemplate,
} from "./resourceTemplates";

export const VIEW_TEMPLATE_IDS = [
  ...RESOURCE_TEMPLATE_IDS,
  "agents",
  ...GALLERY_TEMPLATE_IDS,
  "blank",
] as const;
export type ViewTemplateId = (typeof VIEW_TEMPLATE_IDS)[number];

export const VIEW_TEMPLATES: Record<
  ViewTemplateId,
  { label: string; description: string }
> = {
  ...RESOURCE_TEMPLATES,
  agents: {
    label: "Agents",
    description:
      "Lists every agent with its runs, latency and error rate, then a page per agent with an overview and its runs.",
  },
  ...GALLERY_TEMPLATES,
  blank: {
    label: "Blank",
    description: "One empty page to start from.",
  },
};

const agentFilter = { column: "type", value: "AGENT" } as const;
const thisAgent = [
  agentFilter,
  { column: "name", value: "{{agent}}" },
] as const;

const AGENTS: ViewDefinition = {
  version: 3,
  pages: [
    {
      id: "agents",
      title: "Agents",
      slug: "agents",
      requests: [
        {
          id: "agents",
          kind: "metrics",
          label: "Agent runs",
          view: "observations",
          metrics: [
            { measure: "count", aggregation: "count", as: "runs" },
            { measure: "latency", aggregation: "avg", as: "avg_latency" },
          ],
          dimensions: ["name"],
          timeSeries: false,
          filters: [agentFilter],
        },
        {
          id: "agent_errors",
          kind: "metrics",
          label: "Failed agent runs",
          view: "observations",
          metrics: [{ measure: "count", aggregation: "count", as: "errors" }],
          dimensions: ["name"],
          timeSeries: false,
          filters: [agentFilter, { column: "level", value: "ERROR" }],
        },
        {
          id: "runs_over_time",
          kind: "metrics",
          label: "Agent runs over time",
          view: "observations",
          metrics: [{ measure: "count", aggregation: "count", as: "runs" }],
          dimensions: ["name"],
          timeSeries: true,
          filters: [agentFilter],
        },
      ],
      transforms: [
        {
          id: "agents_with_errors",
          kind: "join",
          label: "Runs with errors",
          left: "agents",
          right: "agent_errors",
          on: "name",
        },
        {
          id: "agent_stats",
          kind: "compute",
          label: "Error rate",
          input: "agents_with_errors",
          columns: [{ name: "error_rate", formula: "errors / max(runs, 1)" }],
          sortBy: "runs",
          sortDirection: "desc",
        },
      ],
      tabs: [
        {
          id: "overview",
          title: "Overview",
          blocks: [
            {
              id: "agent_cards",
              kind: "cards",
              title: "Agents",
              input: "agent_stats",
              titleColumn: "name",
              stats: [
                { column: "runs", label: "Runs", unit: "none" },
                { column: "avg_latency", label: "Avg latency", unit: "ms" },
                { column: "error_rate", label: "Error rate", unit: "percent" },
              ],
              link: { page: "agent", param: "name", open: "navigate" },
              layout: { x: 0, y: 0, w: 12, h: 4 },
            },
            {
              id: "runs_chart",
              kind: "chart",
              title: "Runs per agent",
              input: "runs_over_time",
              chartType: "BAR_TIME_SERIES",
              x: "time",
              series: "name",
              y: "runs",
              unit: "none",
              layout: { x: 0, y: 4, w: 8, h: 6 },
            },
            {
              id: "error_chart",
              kind: "chart",
              title: "Error rate",
              input: "agent_stats",
              chartType: "HORIZONTAL_BAR",
              x: "name",
              y: "error_rate",
              unit: "percent",
              layout: { x: 8, y: 4, w: 4, h: 6 },
            },
          ],
        },
      ],
    },
    {
      id: "agent",
      title: "{{agent}}",
      slug: "agent",
      param: { name: "agent", label: "Agent" },
      requests: [
        {
          id: "summary",
          kind: "metrics",
          label: "Agent summary",
          view: "observations",
          metrics: [
            { measure: "count", aggregation: "count", as: "runs" },
            { measure: "latency", aggregation: "p95", as: "p95_latency" },
          ],
          dimensions: [],
          timeSeries: false,
          filters: [...thisAgent],
        },
        {
          id: "errors",
          kind: "metrics",
          label: "Failed runs",
          view: "observations",
          metrics: [{ measure: "count", aggregation: "count", as: "errors" }],
          dimensions: [],
          timeSeries: false,
          filters: [...thisAgent, { column: "level", value: "ERROR" }],
        },
        {
          id: "over_time",
          kind: "metrics",
          label: "Runs over time",
          view: "observations",
          metrics: [
            { measure: "count", aggregation: "count", as: "runs" },
            { measure: "latency", aggregation: "p95", as: "p95_latency" },
          ],
          dimensions: [],
          timeSeries: true,
          filters: [...thisAgent],
        },
        {
          id: "models",
          kind: "metrics",
          label: "Model usage",
          view: "observations",
          metrics: [
            { measure: "totalTokens", aggregation: "sum", as: "tokens" },
          ],
          dimensions: ["providedModelName"],
          timeSeries: false,
          filters: [
            { column: "type", value: "GENERATION" },
            { column: "name", value: "{{agent}} completion" },
          ],
        },
        {
          id: "recent_runs",
          kind: "observations",
          label: "Recent runs",
          filters: [...thisAgent],
          limit: 20,
        },
      ],
      transforms: [],
      tabs: [
        {
          id: "overview",
          title: "Overview",
          blocks: [
            {
              id: "runs_number",
              kind: "chart",
              title: "Runs",
              input: "summary",
              chartType: "NUMBER",
              y: "runs",
              unit: "none",
              layout: { x: 0, y: 0, w: 4, h: 2 },
            },
            {
              id: "errors_number",
              kind: "chart",
              title: "Failed runs",
              input: "errors",
              chartType: "NUMBER",
              y: "errors",
              unit: "none",
              layout: { x: 4, y: 0, w: 4, h: 2 },
            },
            {
              id: "latency_number",
              kind: "chart",
              title: "P95 latency",
              input: "summary",
              chartType: "NUMBER",
              y: "p95_latency",
              unit: "ms",
              layout: { x: 8, y: 0, w: 4, h: 2 },
            },
            {
              id: "runs_over_time",
              kind: "chart",
              title: "Runs over time",
              input: "over_time",
              chartType: "BAR_TIME_SERIES",
              x: "time",
              y: "runs",
              unit: "none",
              layout: { x: 0, y: 2, w: 6, h: 6 },
            },
            {
              id: "latency_over_time",
              kind: "chart",
              title: "P95 latency over time",
              input: "over_time",
              chartType: "LINE_TIME_SERIES",
              x: "time",
              y: "p95_latency",
              unit: "ms",
              layout: { x: 6, y: 2, w: 6, h: 6 },
            },
            {
              id: "models_chart",
              kind: "chart",
              title: "Tokens by model",
              input: "models",
              chartType: "PIE",
              x: "providedModelName",
              y: "tokens",
              unit: "none",
              layout: { x: 0, y: 8, w: 4, h: 6 },
            },
            {
              id: "recent_runs_table",
              kind: "table",
              title: "Recent runs",
              input: "recent_runs",
              columns: [
                { column: "startTime", label: "Started", unit: "datetime" },
                { column: "traceName", label: "Trace", unit: "none" },
                { column: "level", label: "Level", unit: "none" },
                { column: "latency", label: "Latency", unit: "s" },
                { column: "totalCost", label: "Cost", unit: "usd" },
              ],
              link: { page: "run", param: "traceId", open: "popup" },
              layout: { x: 4, y: 8, w: 8, h: 6 },
            },
          ],
        },
        {
          id: "runs",
          title: "Runs",
          blocks: [
            {
              id: "runs_table",
              kind: "eventsTable",
              title: "Agent runs",
              filters: [...thisAgent],
              layout: { x: 0, y: 0, w: 12, h: 16 },
            },
          ],
        },
      ],
    },
    {
      id: "run",
      title: "Run",
      slug: "run",
      param: { name: "traceId", label: "Trace" },
      requests: [
        {
          id: "trace",
          kind: "trace",
          label: "Trace observations",
          traceId: "{{traceId}}",
        },
      ],
      transforms: [],
      tabs: [
        {
          id: "trace",
          title: "Trace",
          blocks: [
            {
              id: "trace_view",
              kind: "trace",
              title: "Trace",
              traceId: "{{traceId}}",
              layout: { x: 0, y: 0, w: 12, h: 16 },
            },
            {
              id: "steps",
              kind: "table",
              title: "Steps",
              input: "trace",
              columns: [
                { column: "name", label: "Name", unit: "none" },
                { column: "type", label: "Type", unit: "none" },
                { column: "level", label: "Level", unit: "none" },
                { column: "latency", label: "Latency", unit: "s" },
                { column: "startTime", label: "Started", unit: "datetime" },
              ],
              layout: { x: 0, y: 16, w: 12, h: 8 },
            },
          ],
        },
      ],
    },
  ],
};

const BLANK: ViewDefinition = {
  version: 3,
  pages: [
    {
      id: "home",
      title: "Overview",
      slug: "overview",
      requests: [],
      transforms: [],
      tabs: [
        {
          id: "main",
          title: "Main",
          blocks: [
            {
              id: "intro",
              kind: "markdown",
              title: "New view",
              content:
                "Edit this view to add data requests and the blocks that show them.",
              layout: { x: 0, y: 0, w: 12, h: 2 },
            },
          ],
        },
      ],
    },
  ],
};

export function viewTemplate(id: ViewTemplateId): ViewDefinition {
  if (id === "project_explorer") return resourceTemplate(id);
  if (id === "agents") return structuredClone(AGENTS);
  if (id === "blank") return structuredClone(BLANK);
  return galleryTemplate(id);
}
