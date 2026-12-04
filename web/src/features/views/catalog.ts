import {
  type BlockKind,
  type METRIC_VIEWS,
  type ViewRequest,
  type ViewTransform,
} from "@/src/features/views/definition/schema";

/**
 * The approved building blocks. A view may combine and route between them
 * freely, but cannot reach anything outside this list.
 */
export const REQUEST_CATALOG: Record<
  ViewRequest["kind"],
  { label: string; procedure: string; description: string }
> = {
  resource: {
    label: "Project data",
    procedure: "Curated project API",
    description:
      "Datasets, experiments, prompts, skills, sessions, scores, users and more.",
  },
  sample: {
    label: "Sample data",
    procedure: "sample",
    description:
      "Curated synthetic rows for exploring the gallery. No network request.",
  },
  metrics: {
    label: "Metrics query",
    procedure: "dashboard.executeQuery",
    description:
      "Aggregates observations or traces, the same query a dashboard widget runs.",
  },
  observations: {
    label: "Observation list",
    procedure: "events.all",
    description: "Latest matching observations, newest first.",
  },
  trace: {
    label: "Trace",
    procedure: "events.byTraceId + events.batchIO",
    description: "Every observation of one trace with its input and output.",
  },
};

/** Measures and dimensions the editor offers for each metrics view. */
export const METRIC_FIELDS: Record<
  (typeof METRIC_VIEWS)[number],
  { measures: string[]; dimensions: string[] }
> = {
  observations: {
    measures: [
      "count",
      "latency",
      "inputTokens",
      "outputTokens",
      "totalTokens",
      "totalCost",
      "uniqueUserIds",
    ],
    dimensions: [
      "name",
      "type",
      "level",
      "environment",
      "traceName",
      "providedModelName",
      "promptName",
      "userId",
      "sessionId",
    ],
  },
  traces: {
    measures: [
      "count",
      "observationsCount",
      "latency",
      "totalTokens",
      "totalCost",
      "uniqueUserIds",
    ],
    dimensions: ["name", "userId", "sessionId", "environment", "release"],
  },
};

export const TRANSFORM_CATALOG: Record<
  ViewTransform["kind"],
  { label: string; description: string }
> = {
  join: {
    label: "Join",
    description:
      "Adds the columns of a second table to rows with the same key.",
  },
  compute: {
    label: "Compute",
    description: "Adds formula columns, then sorts and keeps the top rows.",
  },
};

export const BLOCK_CATALOG: Record<
  BlockKind,
  {
    label: string;
    description: string;
    reads: "data" | "own request" | "nothing";
    defaultSize: { w: number; h: number };
  }
> = {
  filter: {
    label: "Filters",
    description: "Filter controls that affect only connected requests.",
    reads: "nothing",
    defaultSize: { w: 12, h: 2 },
  },
  chart: {
    label: "Chart",
    description: "Any dashboard chart: line, area, bars, pie, or a number.",
    reads: "data",
    defaultSize: { w: 6, h: 5 },
  },
  markdown: {
    label: "Text",
    description: "Markdown with optional result fields and row repetition.",
    reads: "nothing",
    defaultSize: { w: 12, h: 2 },
  },
  cards: {
    label: "Cards",
    description: "One card per row with a few stats, each opening a page.",
    reads: "data",
    defaultSize: { w: 12, h: 5 },
  },
  table: {
    label: "Table",
    description: "Rows with chosen columns. A row can open a page or pop-up.",
    reads: "data",
    defaultSize: { w: 12, h: 6 },
  },
  eventsTable: {
    label: "Observations table",
    description:
      "The Langfuse observations table with filters, columns, and trace peek.",
    reads: "own request",
    defaultSize: { w: 12, h: 10 },
  },
  trace: {
    label: "Trace",
    description:
      "The Langfuse trace view: tree, timeline, agent graph, and messages.",
    reads: "own request",
    defaultSize: { w: 12, h: 16 },
  },
};
