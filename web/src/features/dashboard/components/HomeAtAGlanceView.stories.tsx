import { fn } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { HomeAtAGlanceView, type HomeGlanceCard } from "./HomeAtAGlanceView";

const DASHBOARD_LINK = {
  href: "/project/demo/dashboards/home",
  label: "Open Langfuse Home dashboard",
};

const TRACES: HomeGlanceCard = {
  title: "Traces",
  href: "/project/demo/traces",
  hoverLink: { href: "/project/demo/traces", label: "Open tracing" },
  value: "48.2K",
  caption: "Total traces tracked",
  isPending: false,
  emptyText: "No data in the past 7d",
  rows: {
    type: "bars",
    total: 48213,
    items: [
      { name: "support-agent-run", count: 21840 },
      { name: "checkout-assistant", count: 14302 },
      { name: "document-summarizer-with-a-long-trace-name", count: 6120 },
    ],
  },
};

const MODEL_COSTS: HomeGlanceCard = {
  title: "Model costs",
  href: "/project/demo/dashboards/home",
  hoverLink: {
    href: "/project/demo/dashboards/cost",
    label: "Open cost dashboard",
  },
  value: "$1,284.52",
  caption: "Total cost",
  isPending: false,
  emptyText: "No data in the past 7d",
  rows: {
    type: "table",
    columns: ["Model", "Tokens", "USD"],
    items: [
      { id: "m1", cells: ["claude-sonnet-5-5", "18.4M", "$812.40"] },
      { id: "m2", cells: ["gpt-5.6", "9.1M", "$402.11"] },
      { id: "m3", cells: ["claude-haiku-5-5", "4.7M", "$70.01"] },
    ],
  },
};

const AGENTS: HomeGlanceCard = {
  title: "Agents",
  href: "/project/demo/traces?filter=type",
  hoverLink: {
    href: "/project/demo/dashboards/agents",
    label: "Open agent dashboard",
  },
  value: "3.9K",
  caption: "Agent runs",
  isPending: false,
  emptyText: "No data in the past 7d",
  rows: {
    type: "bars",
    total: 3912,
    items: [
      { name: "support-agent", count: 2204 },
      { name: "research-agent", count: 1180 },
      { name: "triage-agent", count: 528 },
    ],
  },
};

const SCORES: HomeGlanceCard = {
  title: "Scores",
  href: "/project/demo/scores",
  hoverLink: { href: "/project/demo/scores", label: "Open scores" },
  value: "12.6K",
  caption: "Total scores tracked",
  isPending: false,
  emptyText: "No data in the past 7d",
  rows: {
    type: "table",
    columns: ["Name", "#", "Avg"],
    items: [
      { id: "s1", cells: ["helpfulness", "6.2K", "0.84"] },
      { id: "s2", cells: ["hallucination", "4.1K", "0.07"] },
      { id: "s3", cells: ["user-feedback", "2.3K", "-"] },
    ],
  },
};

const EMPTY_BARS: HomeGlanceCard["rows"] = {
  type: "bars",
  total: 0,
  items: [],
};
const EMPTY_COSTS: HomeGlanceCard["rows"] = {
  type: "table",
  columns: ["Model", "Tokens", "USD"],
  items: [],
};
const EMPTY_SCORES: HomeGlanceCard["rows"] = {
  type: "table",
  columns: ["Name", "#", "Avg"],
  items: [],
};

const meta = preview.meta({
  component: HomeAtAGlanceView,
  args: {
    dashboardLink: DASHBOARD_LINK,
  },
});

export const Default = meta.story({
  args: {
    cards: [TRACES, MODEL_COSTS, AGENTS],
  },
});

export const WithScores = meta.story({
  args: {
    cards: [TRACES, MODEL_COSTS, SCORES],
  },
});

export const Loading = meta.story({
  args: {
    cards: [
      { ...TRACES, isPending: true },
      { ...MODEL_COSTS, isPending: true },
      null,
    ],
  },
});

// One card's query failed: it says so, the other cards keep their numbers.
export const QueryFailed = meta.story({
  name: "Query failed",
  args: {
    cards: [
      TRACES,
      { ...MODEL_COSTS, error: { message: "Query failed", onRetry: fn() } },
      AGENTS,
    ],
  },
});

export const Empty = meta.story({
  args: {
    cards: [
      { ...TRACES, value: "0", rows: EMPTY_BARS },
      {
        ...MODEL_COSTS,
        value: "$0.00",
        rows: EMPTY_COSTS,
      },
      { ...SCORES, value: "0", rows: EMPTY_SCORES },
    ],
  },
});

// A project that has not sent a trace yet: each empty card offers its next
// step in place of the "no data" line.
export const NoTracingSetUp = meta.story({
  name: "No tracing set up",
  args: {
    cards: [
      {
        ...TRACES,
        value: "0",
        rows: EMPTY_BARS,
        nextStep: {
          label: "Send your first trace",
          href: "/project/demo/traces",
        },
      },
      {
        ...MODEL_COSTS,
        value: "$0.00",
        rows: EMPTY_COSTS,
      },
      {
        ...SCORES,
        value: "0",
        rows: EMPTY_SCORES,
        nextStep: { label: "Set up an evaluator", onClick: fn() },
      },
    ],
  },
});
