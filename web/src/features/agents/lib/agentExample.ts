import { type ObservationType } from "@langfuse/shared";
import { formatLatency } from "@/src/fns/formatting/formatLatency.pure";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import {
  RUN_SERIES_COLORS,
  TRACES_LINE_COLOR,
  type useAgentDashboard,
} from "../hooks/useAgentDashboard";

type Dashboard = ReturnType<typeof useAgentDashboard>;
export type AgentExampleRow = {
  id: string;
  startTime: Date;
  type: ObservationType;
  name: string;
  traceName: string;
  input: string;
  output: string;
};

const AGENT_EXAMPLE_NAME = "Knowledge search";
const RUN_NAME = "invoke_agent " + AGENT_EXAMPLE_NAME;
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const percent = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});

/** Runs per day over four weeks, two quiet days in each. */
const RUNS = [
  115, 105, 40, 40, 95, 117, 121, 104, 104, 46, 43, 133, 138, 130, 125, 130, 46,
  45, 127, 137, 153, 142, 113, 44, 56, 146, 150, 165,
];
const ERRORS = [
  0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1,
  1, 1,
];
const TOTAL_COST = 12.74;
const MODEL_CALLS = 4430;
const MODELS = [
  { name: "gpt-5", share: 0.51 },
  { name: "gpt-5-mini", share: 0.28 },
  { name: "gemini-2.5-flash", share: 0.208 },
  { name: "llama-3.3-70b", share: 0.002 },
];
const TOOLS = [
  { dimension: "search_reference", metric: 2509 },
  { dimension: "rerank_results", metric: 1331 },
  { dimension: "fetch_document", metric: 772 },
  { dimension: "run_sql", metric: 552 },
  { dimension: "expand_query", metric: 353 },
];
/** Milliseconds, over the whole period. */
const LATENCY = {
  p50: 8_400,
  p75: 13_200,
  p90: 24_100,
  p95: 32_190,
  p99: 51_800,
};

const RUN_ROWS = [
  [
    3,
    "Answer a billing question",
    "Find the refund policy for annual plans",
    "Annual plans are refundable within 30 days.",
    2,
  ],
  [
    4,
    "Resolve a support ticket",
    "Why did the nightly export fail?",
    "The export hit the row limit; raise it under Settings.",
    3,
  ],
  [
    39,
    "Look up an order",
    "Check the delivery status of order 48213",
    "Shipped on Monday, arriving Thursday.",
    1,
  ],
  [
    41,
    "Answer a billing question",
    "Compare the Team and Enterprise plans",
    "Enterprise adds SSO, audit logs and a 99.9% SLA.",
    4,
  ],
  [
    67,
    "Draft a help article",
    "Explain how to rotate an API key",
    "Create a new key, update clients, then revoke the old one.",
    2,
  ],
  [
    124,
    "Resolve a support ticket",
    "Reset access for a locked-out admin",
    "Another owner can restore access under Members.",
    2,
  ],
  [
    126,
    "Summarise an incident",
    "Summarise last week's login outage",
    "A certificate expired; logins failed for 42 minutes.",
    5,
  ],
  [
    150,
    "Look up an order",
    "Find the tracking number for order 47990",
    "Tracking number 1Z84 is in transit.",
    1,
  ],
  [
    186,
    "Answer a billing question",
    "Find the invoice for March",
    "The March invoice was issued on the 2nd.",
    1,
  ],
  [
    221,
    "Draft a help article",
    "Describe the data retention policy",
    "Traces are kept for 90 days on the Team plan.",
    3,
  ],
] as const;

const OBSERVATION_ROWS: readonly (readonly [
  number,
  ObservationType,
  string,
  string,
  object,
  object,
])[] = [
  [
    3,
    "AGENT",
    RUN_NAME,
    "Answer a billing question",
    { task: "Find the refund policy for annual plans" },
    { answer: "Annual plans are refundable within 30 days.", sources: 2 },
  ],
  [
    3,
    "GENERATION",
    "chat gpt-5",
    "Answer a billing question",
    {
      messages: [
        { role: "user", content: "Find the refund policy for annual plans" },
      ],
    },
    { tool_calls: ["search_reference"] },
  ],
  [
    3,
    "TOOL",
    "search_reference",
    "Answer a billing question",
    { query: "refund policy annual plan" },
    { hits: 8 },
  ],
  [
    3,
    "TOOL",
    "rerank_results",
    "Answer a billing question",
    { candidates: 8 },
    { kept: 3 },
  ],
  [
    3,
    "TOOL",
    "fetch_document",
    "Answer a billing question",
    { id: "billing/refunds" },
    { title: "Refunds and cancellations", length: 1840 },
  ],
  [
    3,
    "GENERATION",
    "chat gpt-5-mini",
    "Answer a billing question",
    { messages: [{ role: "tool", content: "Refunds and cancellations" }] },
    { content: "Annual plans are refundable within 30 days." },
  ],
  [
    4,
    "AGENT",
    RUN_NAME,
    "Resolve a support ticket",
    { task: "Why did the nightly export fail?" },
    {
      answer: "The export hit the row limit; raise it under Settings.",
      sources: 3,
    },
  ],
  [
    4,
    "GENERATION",
    "chat gpt-5",
    "Resolve a support ticket",
    {
      messages: [{ role: "user", content: "Why did the nightly export fail?" }],
    },
    { tool_calls: ["run_sql"] },
  ],
  [
    4,
    "TOOL",
    "run_sql",
    "Resolve a support ticket",
    {
      query:
        "select status, error from exports order by started_at desc limit 5",
    },
    { rows: 5 },
  ],
  [
    4,
    "TOOL",
    "expand_query",
    "Resolve a support ticket",
    { query: "export row limit" },
    { queries: 3 },
  ],
];

/** A made-up agent for the page shown before a project has agents: numbers, series and rows that end now. */
export function agentExample(now: Date) {
  const today = Math.floor(now.getTime() / DAY_MS) * DAY_MS;
  const days = RUNS.map((_, index) =>
    new Date(today - (RUNS.length - 1 - index) * DAY_MS).toISOString(),
  );
  const runCount = RUNS.reduce((total, runs) => total + runs, 0);
  const errorCount = ERRORS.reduce((total, errors) => total + errors, 0);
  const at = (minutesAgo: number) =>
    new Date(now.getTime() - minutesAgo * MINUTE_MS);
  const models = MODELS.map((model) => ({
    name: model.name,
    cost: model.share * TOTAL_COST,
  }));
  const dashboard: Dashboard = {
    stats: [
      { label: "Runs", value: formatNumber(runCount, { notation: "compact" }) },
      { label: "Latency p95", value: formatLatency(LATENCY.p95) },
      { label: "Cost", value: formatUsd(TOTAL_COST, { style: "adaptive" }) },
      { label: "Error rate", value: percent.format(errorCount / runCount) },
    ],
    showTraceActivity: false,
    noRecordedRuns: false,
    resolvingRows: false,
    runsChange: null,
    runs: {
      totals: days.map((day, index) => ({
        time_dimension: day,
        dimension: "Runs",
        metric: RUNS[index] ?? 0,
      })),
      config: RUN_SERIES_COLORS,
      line: {
        label: "Named traces",
        color: TRACES_LINE_COLOR,
        data: days.map((day, index) => ({
          time_dimension: day,
          dimension: "Named traces",
          metric: Math.round((RUNS[index] ?? 0) * (0.7 + 0.02 * (index % 5))),
        })),
      },
      content: undefined,
    },
    errorRate: {
      data: days.map((day, index) => ({
        time_dimension: day,
        dimension: "Error rate",
        metric: (ERRORS[index] ?? 0) / (RUNS[index] ?? 1),
      })),
      content: undefined,
    },
    cost: {
      data: [
        ...models.map((model) => ({
          time_dimension: days[0],
          dimension: model.name,
          metric: null,
        })),
        ...days.flatMap((day, index) =>
          models.map((model) => ({
            time_dimension: day,
            dimension: model.name,
            metric: (model.cost * (RUNS[index] ?? 0)) / runCount,
          })),
        ),
      ],
      models,
      recordedModelCalls: MODEL_CALLS,
      total: TOTAL_COST,
      busy: false,
      content: undefined,
    },
    tools: {
      data: TOOLS.map((tool) => ({ time_dimension: undefined, ...tool })),
      total: TOOLS.reduce((total, tool) => total + tool.metric, 0),
      busy: false,
      content: undefined,
    },
  };
  return {
    name: AGENT_EXAMPLE_NAME,
    lastRun: at(RUN_ROWS[0][0]),
    dashboard,
    /** Percentiles per day, drifting around the period's values. */
    latency: days.map((day, index) => {
      const drift = 1 + 0.12 * Math.sin(index * 1.3);
      return {
        time_dimension: day,
        p50_latency: LATENCY.p50 * drift,
        p75_latency: LATENCY.p75 * drift,
        p90_latency: LATENCY.p90 * drift,
        p95_latency: LATENCY.p95 * drift,
        p99_latency: LATENCY.p99 * drift,
      };
    }),
    runs: RUN_ROWS.map(
      (
        [minutesAgo, traceName, task, answer, sources],
        index,
      ): AgentExampleRow => ({
        id: "run-" + index,
        startTime: at(minutesAgo),
        type: "AGENT",
        name: RUN_NAME,
        traceName,
        input: JSON.stringify({ task }),
        output: JSON.stringify({ answer, sources }),
      }),
    ),
    // Newest first, as the table lists them.
    observations: OBSERVATION_ROWS.map(
      (
        [minutesAgo, type, name, traceName, input, output],
        index,
      ): AgentExampleRow => ({
        id: "observation-" + index,
        // Later steps of a run started a little after it.
        startTime: new Date(at(minutesAgo).getTime() + index * 900),
        type,
        name,
        traceName,
        input: JSON.stringify(input),
        output: JSON.stringify(output),
      }),
    ).sort((a, b) => b.startTime.getTime() - a.startTime.getTime()),
  };
}
