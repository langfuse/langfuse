import {
  type ViewBlock,
  type ViewDefinition,
  type ViewPage,
  type ViewRequest,
  type ViewTransform,
  type ViewUnit,
} from "@/src/features/views/definition/schema";
import { type SampleDatasetId } from "./datasets";

export const GALLERY_TEMPLATE_IDS = [
  "quality",
  "investigations",
  "users",
  "agent_costs",
  "regressions",
  "calibration",
  "classification",
  "conversations",
  "feedback",
  "reliability",
  "automation",
  "retention",
  "models",
  "tenants",
] as const;

type GalleryTemplateId = (typeof GALLERY_TEMPLATE_IDS)[number];

export const GALLERY_TEMPLATES: Record<
  GalleryTemplateId,
  { label: string; description: string }
> = {
  quality: {
    label: "Quality library",
    description:
      "Synthetic demo · Explore ten scorecards, open an individual score dashboard, review its examples and inspect a seeded trace.",
  },
  investigations: {
    label: "Investigation economics",
    description:
      "Synthetic demo · Compare total model spend per investigation, find expensive runs and inspect their direct agent costs.",
  },
  users: {
    label: "User activity",
    description:
      "Synthetic demo · Rank active users, compare activity over time and open each user's workflow spend and runs.",
  },
  agent_costs: {
    label: "Agent spend",
    description:
      "Synthetic demo · Compare direct model spend by agent over time, separate from descendant or whole-investigation costs.",
  },
  regressions: {
    label: "Regression review",
    description:
      "Synthetic demo · Compare experiment quality, cost and latency, then review the largest score drops and their explanations.",
  },
  calibration: {
    label: "Judge calibration",
    description:
      "Synthetic demo · Compare human and judge labels and read their reasoning alongside the underlying response.",
  },
  classification: {
    label: "Classification lab",
    description:
      "Synthetic demo · Compute precision, recall and F1 per label, inspect a confusion table and open classified examples.",
  },
  conversations: {
    label: "Conversation outcomes",
    description:
      "Synthetic demo · Measure completed, escalated and abandoned conversations at session level, then review individual turns.",
  },
  feedback: {
    label: "Feedback explorer",
    description:
      "Synthetic demo · Compare feedback sources and read individual comments with their session and trace context.",
  },
  reliability: {
    label: "Reliability",
    description:
      "Synthetic demo · Track error rate, endpoint latency and graph versus call TTFT, then inspect failed runs.",
  },
  automation: {
    label: "Automation outcomes",
    description:
      "Synthetic demo · Follow escalation and automatic-response rates with visible denominators and conversation drilldowns.",
  },
  retention: {
    label: "Quality and retention",
    description:
      "Synthetic demo · Join usage and quality with retention, compare cohorts and inspect individual users.",
  },
  models: {
    label: "Model throughput",
    description:
      "Synthetic demo · Compare token throughput, model spend and latency, then open a model's recent trace examples.",
  },
  tenants: {
    label: "Workspace health",
    description:
      "Synthetic demo · Compare workspace adoption, cost and quality, then inspect each workspace's workflow mix.",
  },
};

type Layout = ViewBlock["layout"];
type Column = [column: string, label: string, unit?: ViewUnit];
type SampleFilter = { column: string; value: string };

const layout = (x: number, y: number, w: number, h: number): Layout => ({
  x,
  y,
  w,
  h,
});
const navigate = (page: string, param: string) => ({
  page,
  param,
  open: "navigate" as const,
});
const popup = (page: string, param: string) => ({
  page,
  param,
  open: "popup" as const,
});

function sample(
  id: string,
  dataset: SampleDatasetId,
  filters: SampleFilter[] = [],
): ViewRequest {
  return {
    id,
    kind: "sample",
    label: dataset.replaceAll("_", " "),
    dataset,
    filters,
    filterSource: "scope",
  };
}

function text(
  id: string,
  content: string,
  y: number,
  input?: string,
): ViewBlock {
  return {
    id,
    kind: "markdown",
    title: "",
    content,
    ...(input ? { input } : {}),
    layout: layout(0, y, 12, 1),
  };
}

function numbers(input: string, items: Column[], y = 3): ViewBlock[] {
  const width = 12 / items.length;
  return items.map(([column, title, unit = "none"], index) => ({
    id: `${column.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}_number`,
    kind: "chart",
    title,
    input,
    chartType: "NUMBER",
    y: column,
    unit,
    layout: layout(index * width, y, width, 2),
  }));
}

function chart(
  id: string,
  title: string,
  input: string,
  x: string,
  y: string,
  box: Layout,
  options: {
    series?: string;
    unit?: ViewUnit;
    type?: Extract<ViewBlock, { kind: "chart" }>["chartType"];
    description?: string;
  } = {},
): ViewBlock {
  return {
    id,
    kind: "chart",
    title,
    input,
    chartType: options.type ?? "LINE_TIME_SERIES",
    x,
    y,
    unit: options.unit ?? "none",
    series: options.series,
    description: options.description,
    layout: box,
  };
}

function table(
  id: string,
  title: string,
  input: string,
  columns: Column[],
  box: Layout,
  link?: Extract<ViewBlock, { kind: "table" }>["link"],
): ViewBlock {
  return {
    id,
    kind: "table",
    title,
    input,
    columns: columns.map(([column, label, unit = "none"]) => ({
      column,
      label,
      unit,
      ...(column === "subjectLevel" ? { display: "scoreLevel" as const } : {}),
    })),
    layout: box,
    ...(link ? { link } : {}),
  };
}

function cards(
  id: string,
  title: string,
  input: string,
  stats: Column[],
  y: number,
  link?: Extract<ViewBlock, { kind: "cards" }>["link"],
  scoreLevelColumn?: string,
): ViewBlock {
  return {
    id,
    kind: "cards",
    title,
    input,
    titleColumn: "name",
    stats: stats.map(([column, label, unit = "none"]) => ({
      column,
      label,
      unit,
    })),
    layout: layout(0, y, 12, 5),
    ...(link ? { link } : {}),
    ...(scoreLevelColumn ? { scoreLevelColumn } : {}),
  };
}

function compute(
  id: string,
  label: string,
  input: string,
  columns: [string, string][],
  sortBy?: string,
  sortDirection: "asc" | "desc" = "desc",
): ViewTransform {
  return {
    id,
    kind: "compute",
    label,
    input,
    columns: columns.map(([name, formula]) => ({ name, formula })),
    ...(sortBy ? { sortBy, sortDirection } : {}),
  };
}

function page(
  id: string,
  title: string,
  description: string,
  requests: ViewRequest[],
  blocks: ViewBlock[],
  options: {
    param?: string;
    transforms?: ViewTransform[];
    tabs?: ViewPage["tabs"];
  } = {},
): ViewPage {
  return {
    id,
    title,
    slug: id.replaceAll("_", "-"),
    ...(options.param
      ? { param: { name: options.param, label: options.param } }
      : {}),
    requests,
    transforms: options.transforms ?? [],
    tabs: [
      {
        id: "overview",
        title: "Overview",
        blocks: [
          {
            id: "scope",
            kind: "filter",
            title: "Filters",
            layout: layout(0, 0, 12, 1),
          },
          text("intro", `**Synthetic demo** · ${description}`, 1),
          ...blocks,
        ],
      },
      ...(options.tabs ?? []),
    ],
  };
}

function seededTracePage(): ViewPage {
  return {
    id: "trace",
    title: "Seeded trace",
    slug: "trace",
    param: { name: "traceId", label: "Trace" },
    requests: [
      {
        id: "trace_steps",
        kind: "trace",
        label: "Seeded trace steps",
        traceId: "{{traceId}}",
      },
    ],
    transforms: [],
    tabs: [
      {
        id: "trace",
        title: "Trace",
        blocks: [
          text(
            "trace_note",
            "**Illustrative seeded trace** · This trace comes from the `views-agents-demo` seed scenario. The synthetic score and analytics responses in this demo are separate sample data.",
            0,
          ),
          {
            id: "trace_canvas",
            kind: "trace",
            title: "Execution",
            traceId: "{{traceId}}",
            layout: layout(0, 2, 12, 16),
          },
          table(
            "trace_steps_table",
            "Execution steps",
            "trace_steps",
            [
              ["name", "Step"],
              ["type", "Type"],
              ["level", "Level"],
              ["latency", "Latency", "s"],
              ["startTime", "Started", "datetime"],
            ],
            layout(0, 18, 12, 7),
          ),
        ],
      },
    ],
  };
}

function definition(...pages: ViewPage[]): ViewDefinition {
  return { version: 3, pages: [...pages, seededTracePage()] };
}

function quality(): ViewDefinition {
  const selected = [{ column: "scoreName", value: "{{scoreName}}" }];
  return definition(
    page(
      "quality",
      "Quality library",
      "Ten scorecards across observation, trace and session levels. Open a scorecard to see its dashboard and individual examples.",
      [sample("scores", "quality_catalog"), sample("trends", "score_series")],
      [
        cards(
          "score_cards",
          "Scorecards",
          "scores",
          [
            ["passRate", "Pass rate", "percent"],
            ["coverage", "Coverage", "percent"],
            ["count", "Scored"],
          ],
          3,
          navigate("score", "scoreName"),
          "subjectLevel",
        ),
        chart(
          "quality_trends",
          "Score trends",
          "trends",
          "time",
          "value",
          layout(0, 8, 12, 6),
          { series: "scoreName", unit: "percent" },
        ),
      ],
    ),
    page(
      "score",
      "{{scoreName}}",
      "Score-level thresholds, coverage and example responses. Sample distributions and trend values illustrate the same connected report.",
      [
        sample("score_summary", "quality_catalog", selected),
        sample("trend", "score_series", selected),
        sample("distribution", "score_distribution", selected),
        sample("examples", "score_observations", selected),
      ],
      [
        ...numbers("score_summary", [
          ["passRate", "Pass rate", "percent"],
          ["coverage", "Coverage", "percent"],
          ["needsReview", "Needs review"],
        ]),
        chart(
          "score_trend",
          "Score over time",
          "trend",
          "time",
          "value",
          layout(0, 5, 7, 5),
          { unit: "percent" },
        ),
        chart(
          "score_distribution",
          "Value distribution",
          "distribution",
          "bucket",
          "count",
          layout(7, 5, 5, 5),
          { type: "VERTICAL_BAR" },
        ),
        table(
          "score_examples",
          "Individual scored examples",
          "examples",
          [
            ["scoreName", "Score"],
            ["subjectLevel", "Level"],
            ["value", "Value"],
            ["result", "Result"],
            ["category", "Category"],
            ["agent", "Agent"],
          ],
          layout(0, 10, 12, 7),
          popup("score_example", "observationId"),
        ),
      ],
      { param: "scoreName" },
    ),
    page(
      "score_example",
      "Score example",
      "Read the complete evaluation before opening the illustrative execution trace.",
      [
        sample("example", "score_observations", [
          { column: "observationId", value: "{{observationId}}" },
        ]),
      ],
      [
        text(
          "example_reason",
          "### {{row.scoreName}} · {{row.subjectLevel}}\n\n**Result:** {{row.result}} · **Value:** {{row.value}}\n\n**User input**\n\n{{row.input}}\n\n**Response**\n\n{{row.output}}\n\n**Evaluation reasoning**\n\n{{row.reasoning}}",
          3,
          "example",
        ),
        table(
          "open_execution",
          "Execution reference",
          "example",
          [
            ["agent", "Agent"],
            ["userId", "User"],
            ["traceId", "Illustrative trace"],
          ],
          layout(0, 5, 12, 4),
          popup("trace", "traceId"),
        ),
      ],
      { param: "observationId" },
    ),
  );
}

function investigations(): ViewDefinition {
  return definition(
    page(
      "investigations",
      "Investigation economics",
      "Precomputed synthetic investigation totals sum the model-call costs within each run. These are whole-run totals, not averages of individual generations.",
      [
        sample("summary", "investigation_summary"),
        sample("runs", "investigations"),
      ],
      [
        ...numbers("summary", [
          ["investigations", "Investigations"],
          ["cost", "Total model spend", "usd"],
          ["average", "Average per investigation", "usd"],
          ["median", "Median per investigation", "usd"],
        ]),
        chart(
          "run_costs",
          "Model spend by investigation",
          "ranked",
          "investigationId",
          "cost",
          layout(0, 5, 5, 7),
          { type: "HORIZONTAL_BAR", unit: "usd" },
        ),
        table(
          "investigation_table",
          "Investigations",
          "ranked",
          [
            ["investigationId", "Investigation"],
            ["outcome", "Outcome"],
            ["calls", "Calls"],
            ["retries", "Retries"],
            ["cost", "Model spend", "usd"],
            ["duration", "Duration", "s"],
          ],
          layout(5, 5, 7, 7),
          navigate("investigation", "investigationId"),
        ),
      ],
      {
        transforms: [
          compute(
            "ranked",
            "Most expensive investigations",
            "runs",
            [],
            "cost",
          ),
        ],
      },
    ),
    page(
      "investigation",
      "{{investigationId}}",
      "Direct agent spend partitions this synthetic investigation's model cost. It does not include overlapping descendant rollups.",
      [
        sample("run", "investigations", [
          { column: "investigationId", value: "{{investigationId}}" },
        ]),
        sample("steps", "investigation_steps", [
          { column: "investigationId", value: "{{investigationId}}" },
        ]),
      ],
      [
        ...numbers("run", [
          ["cost", "Total model spend", "usd"],
          ["calls", "Model calls"],
          ["duration", "Duration", "s"],
        ]),
        text(
          "objective",
          "### {{row.objective}}\n\n**Outcome:** {{row.outcome}} · **Owner:** {{row.userId}}",
          5,
          "run",
        ),
        table(
          "step_costs",
          "Direct model spend by agent",
          "steps",
          [
            ["agent", "Agent"],
            ["directCost", "Direct spend", "usd"],
            ["calls", "Calls"],
            ["note", "Responsibility"],
          ],
          layout(0, 7, 12, 6),
          popup("trace", "traceId"),
        ),
      ],
      { param: "investigationId" },
    ),
  );
}

function users(): ViewDefinition {
  return definition(
    page(
      "users",
      "User activity",
      "Activity counts root runs and distinct sessions in the synthetic response. Model-call counts are kept separate from user activity.",
      [sample("users", "user_activity"), sample("activity", "user_series")],
      [
        chart(
          "user_activity_trend",
          "Runs by user over time",
          "activity",
          "time",
          "runs",
          layout(0, 3, 12, 6),
          { series: "userId" },
        ),
        table(
          "active_users",
          "Most active users",
          "ranked",
          [
            ["userId", "User"],
            ["runs", "Runs"],
            ["sessions", "Sessions"],
            ["activeDays", "Active days"],
            ["cost", "Model spend", "usd"],
            ["costPerRun", "Spend per run", "usd"],
          ],
          layout(0, 9, 12, 7),
          navigate("user", "userId"),
        ),
      ],
      {
        transforms: [
          compute(
            "ranked",
            "User economics",
            "users",
            [["costPerRun", "cost / max(runs, 1)"]],
            "runs",
          ),
        ],
      },
    ),
    userPage(),
  );
}

function userPage(): ViewPage {
  const filters = [{ column: "userId", value: "{{userId}}" }];
  return page(
    "user",
    "{{userId}}",
    "A user's activity, workflow mix and direct model spend in one place.",
    [
      sample("user", "user_activity", filters),
      sample("activity", "user_series", filters),
      sample("workflows", "user_workflows", filters),
    ],
    [
      ...numbers("user", [
        ["runs", "Runs"],
        ["sessions", "Sessions"],
        ["cost", "Model spend", "usd"],
      ]),
      chart(
        "user_trend",
        "Runs over time",
        "activity",
        "time",
        "runs",
        layout(0, 5, 6, 5),
      ),
      chart(
        "workflow_cost",
        "Spend by workflow",
        "workflows",
        "name",
        "cost",
        layout(6, 5, 6, 5),
        { type: "HORIZONTAL_BAR", unit: "usd" },
      ),
      table(
        "workflow_runs",
        "Workflow examples",
        "workflows",
        [
          ["name", "Workflow"],
          ["runs", "Runs"],
          ["cost", "Spend", "usd"],
          ["latency", "Average latency", "s"],
        ],
        layout(0, 10, 12, 5),
        popup("trace", "traceId"),
      ),
    ],
    { param: "userId" },
  );
}

function agentCosts(): ViewDefinition {
  return definition(
    page(
      "agent_spend",
      "Agent spend",
      "Direct model spend is attributed to the agent that made each call. These synthetic aggregates exclude descendant-agent costs and should not be read as subtree totals.",
      [sample("agents", "agent_costs"), sample("trend", "agent_cost_series")],
      [
        chart(
          "agent_spend_trend",
          "Direct model spend over time",
          "trend",
          "time",
          "directCost",
          layout(0, 3, 12, 6),
          { series: "agent", unit: "usd" },
        ),
        cards(
          "agent_cards",
          "Agent economics",
          "agents",
          [
            ["directCost", "Direct spend", "usd"],
            ["runs", "Runs"],
            ["costPerRun", "Direct spend per run", "usd"],
          ],
          9,
          navigate("agent", "agent"),
        ),
      ],
    ),
    page(
      "agent",
      "{{agent}}",
      "Direct spend, model-call volume and failure rate. The same agent-scoped sample output feeds both charts and tables.",
      [
        sample("agent", "agent_costs", [
          { column: "agent", value: "{{agent}}" },
        ]),
        sample("trend", "agent_cost_series", [
          { column: "agent", value: "{{agent}}" },
        ]),
      ],
      [
        ...numbers("agent_stats", [
          ["directCost", "Direct model spend", "usd"],
          ["costPerRun", "Direct spend per run", "usd"],
          ["errorRate", "Failure rate", "percent"],
        ]),
        chart(
          "agent_direct_spend",
          "Direct model spend",
          "trend",
          "time",
          "directCost",
          layout(0, 5, 7, 5),
          { unit: "usd" },
        ),
        chart(
          "agent_run_volume",
          "Agent runs",
          "trend",
          "time",
          "runs",
          layout(7, 5, 5, 5),
          { type: "BAR_TIME_SERIES" },
        ),
        table(
          "agent_execution",
          "Illustrative execution",
          "agent",
          [
            ["name", "Agent"],
            ["calls", "Model calls"],
            ["latency", "P95 run latency", "s"],
          ],
          layout(0, 10, 12, 4),
          popup("trace", "traceId"),
        ),
      ],
      {
        param: "agent",
        transforms: [
          compute("agent_stats", "Failure rate", "agent", [
            ["errorRate", "errors / max(runs, 1)"],
          ]),
        ],
      },
    ),
  );
}

function regressions(): ViewDefinition {
  return definition(
    page(
      "regressions",
      "Regression review",
      "A pinned synthetic experiment report. Compare run-level quality, model cost and latency, then inspect individual score changes.",
      [sample("runs", "experiment_runs"), sample("cases", "regressions")],
      [
        cards(
          "run_cards",
          "Experiment runs",
          "runs",
          [
            ["quality", "Mean quality", "percent"],
            ["cost", "Spend per item", "usd"],
            ["latency", "Mean latency", "s"],
          ],
          3,
          undefined,
          "subjectLevel",
        ),
        table(
          "regression_cases",
          "Cases ranked by score change",
          "deltas",
          [
            ["name", "Case"],
            ["scoreName", "Score"],
            ["subjectLevel", "Level"],
            ["baseline", "Baseline"],
            ["candidate", "Candidate"],
            ["delta", "Change"],
          ],
          layout(0, 8, 12, 7),
          popup("case", "caseId"),
        ),
      ],
      {
        transforms: [
          compute(
            "deltas",
            "Score changes",
            "cases",
            [["delta", "candidate - baseline"]],
            "delta",
            "asc",
          ),
        ],
      },
    ),
    page(
      "case",
      "Comparison case",
      "Review the response and evaluation rationale, then inspect an illustrative trace.",
      [
        sample("case", "regressions", [
          { column: "caseId", value: "{{caseId}}" },
        ]),
      ],
      [
        ...numbers("case", [
          ["baseline", "Baseline score"],
          ["candidate", "Candidate score"],
        ]),
        text(
          "comparison",
          "### {{row.scoreName}} · {{row.subjectLevel}}\n\n**Input**\n\n{{row.input}}\n\n**Expected**\n\n{{row.expected}}\n\n**Candidate response**\n\n{{row.actual}}\n\n**Explanation**\n\n{{row.reason}}",
          5,
          "case",
        ),
        table(
          "case_trace",
          "Execution reference",
          "case",
          [
            ["name", "Case"],
            ["traceId", "Illustrative trace"],
          ],
          layout(0, 7, 12, 4),
          popup("trace", "traceId"),
        ),
      ],
      { param: "caseId" },
    ),
  );
}

function calibration(): ViewDefinition {
  return definition(
    page(
      "calibration",
      "Judge calibration",
      "Human and judge labels are compared at observation level. Disagreement is a review signal; either the rubric or the reference label may need attention.",
      [sample("cases", "calibration_cases")],
      [
        table(
          "calibration_cases",
          "Human and judge comparisons",
          "ranked",
          [
            ["name", "Case"],
            ["subjectLevel", "Level"],
            ["human", "Human label"],
            ["judge", "Judge label"],
            ["disagreement", "Difference"],
            ["verdict", "Review focus"],
          ],
          layout(0, 3, 12, 9),
          popup("calibration_case", "caseId"),
        ),
      ],
      {
        transforms: [
          compute(
            "ranked",
            "Disagreement magnitude",
            "cases",
            [["disagreement", "abs(human - judge)"]],
            "disagreement",
          ),
        ],
      },
    ),
    page(
      "calibration_case",
      "Calibration case",
      "Full explanations make it possible to review a judge without relying on truncated hover content.",
      [
        sample("case", "calibration_cases", [
          { column: "caseId", value: "{{caseId}}" },
        ]),
      ],
      [
        ...numbers("case", [
          ["human", "Human label"],
          ["judge", "Judge label"],
        ]),
        text(
          "reasoning",
          "### {{row.scoreName}} · {{row.subjectLevel}}\n\n**User input**\n\n{{row.input}}\n\n**Response**\n\n{{row.output}}\n\n**Human reasoning**\n\n{{row.humanReason}}\n\n**Judge reasoning**\n\n{{row.judgeReason}}\n\n**Review focus:** {{row.verdict}}",
          5,
          "case",
        ),
        table(
          "calibration_trace",
          "Execution reference",
          "case",
          [
            ["name", "Case"],
            ["traceId", "Illustrative trace"],
          ],
          layout(0, 7, 12, 4),
          popup("trace", "traceId"),
        ),
      ],
      { param: "caseId" },
    ),
  );
}

function classification(): ViewDefinition {
  return definition(
    page(
      "classification",
      "Classification lab",
      "Precision, recall and F1 are computed from true positives, false positives and false negatives. The confusion table uses expected labels as rows and predicted labels as columns.",
      [
        sample("labels", "classification_labels"),
        sample("confusion", "classification_confusion"),
      ],
      [
        table(
          "label_metrics",
          "Per-label performance",
          "metrics",
          [
            ["name", "Label"],
            ["precision", "Precision", "percent"],
            ["recall", "Recall", "percent"],
            ["f1", "F1", "percent"],
            ["support", "Examples"],
          ],
          layout(0, 3, 12, 6),
          navigate("label", "classificationLabel"),
        ),
        table(
          "confusion_matrix",
          "Expected × predicted counts",
          "confusion",
          [
            ["name", "Expected label"],
            ["account", "Account"],
            ["billing", "Billing"],
            ["technical", "Technical issue"],
            ["howto", "How-to"],
            ["other", "Other"],
          ],
          layout(0, 9, 12, 6),
          navigate("label", "classificationLabel"),
        ),
      ],
      {
        transforms: [
          compute(
            "metrics",
            "Precision, recall and F1",
            "labels",
            [
              ["precision", "tp / max(tp + fp, 1)"],
              ["recall", "tp / max(tp + fn, 1)"],
              [
                "f1",
                "2 * precision * recall / max(precision + recall, 0.0001)",
              ],
            ],
            "f1",
            "asc",
          ),
        ],
      },
    ),
    page(
      "label",
      "{{classificationLabel}}",
      "A sample of correctly classified and misclassified inputs for this expected label.",
      [
        sample("cases", "classification_cases", [
          { column: "classificationLabel", value: "{{classificationLabel}}" },
        ]),
      ],
      [
        table(
          "classification_examples",
          "Classification examples",
          "cases",
          [
            ["input", "Input"],
            ["expected", "Expected"],
            ["predicted", "Predicted"],
            ["result", "Result"],
          ],
          layout(0, 3, 12, 8),
          popup("trace", "traceId"),
        ),
      ],
      { param: "classificationLabel" },
    ),
  );
}

function conversations(): ViewDefinition {
  return definition(
    page(
      "conversations",
      "Conversation outcomes",
      "Count conversations once, even when they contain many turns. Completion metrics use session-level outcomes rather than a count of per-turn tags.",
      [sample("outcomes", "session_outcomes"), sample("sessions", "sessions")],
      [
        cards(
          "intent_cards",
          "Outcomes by intent",
          "rates",
          [
            ["total", "Conversations"],
            ["completionRate", "Completed", "percent"],
            ["abandoned", "Abandoned"],
          ],
          3,
        ),
        table(
          "conversation_list",
          "Conversations",
          "sessions",
          [
            ["name", "Conversation"],
            ["intent", "Intent"],
            ["outcome", "Outcome"],
            ["turns", "Turns"],
            ["subjectLevel", "Score level"],
            ["quality", "Session quality", "percent"],
            ["cost", "Model spend", "usd"],
          ],
          layout(0, 8, 12, 7),
          navigate("conversation", "sessionId"),
        ),
      ],
      {
        transforms: [
          compute("rates", "Conversation completion", "outcomes", [
            ["total", "completed + escalated + abandoned"],
            ["completionRate", "completed / max(total, 1)"],
          ]),
        ],
      },
    ),
    conversationPage(),
  );
}

function conversationPage(): ViewPage {
  const filters = [{ column: "sessionId", value: "{{sessionId}}" }];
  return page(
    "conversation",
    "Conversation review",
    "Terminal session quality is shown alongside turn-level runtime. Individual turns open illustrative execution traces.",
    [
      sample("session", "sessions", filters),
      sample("turns", "session_turns", filters),
    ],
    [
      ...numbers("session", [
        ["turns", "Turns"],
        ["quality", "Session quality", "percent"],
        ["cost", "Model spend", "usd"],
      ]),
      text(
        "conversation_summary",
        "**Intent:** {{row.intent}} · **Outcome:** {{row.outcome}} · **User:** {{row.userId}}",
        5,
        "session",
      ),
      table(
        "turns",
        "Conversation turns",
        "turns",
        [
          ["turn", "Turn"],
          ["agent", "Agent"],
          ["input", "User input"],
          ["output", "Response"],
          ["latency", "Latency", "s"],
        ],
        layout(0, 7, 12, 8),
        popup("trace", "traceId"),
      ),
    ],
    { param: "sessionId" },
  );
}

function feedback(): ViewDefinition {
  return definition(
    page(
      "feedback",
      "Feedback explorer",
      "Feedback origin belongs to the score response; user and workspace belong to its conversation context. The source fields remain distinct.",
      [sample("feedback", "feedback"), sample("origins", "feedback_summary")],
      [
        cards(
          "feedback_origins",
          "Feedback by source",
          "rates",
          [
            ["positiveRate", "Positive", "percent"],
            ["positive", "Positive responses"],
            ["negative", "Negative responses"],
          ],
          3,
          navigate("feedback_source", "origin"),
        ),
        table(
          "feedback_table",
          "Recent feedback",
          "feedback",
          [
            ["sentiment", "Feedback"],
            ["subjectLevel", "Level"],
            ["origin", "Source"],
            ["userId", "User"],
            ["comment", "Comment"],
          ],
          layout(0, 8, 12, 7),
          popup("feedback_detail", "feedbackId"),
        ),
      ],
      {
        transforms: [
          compute("rates", "Positive feedback rate", "origins", [
            ["positiveRate", "positive / max(positive + negative, 1)"],
          ]),
        ],
      },
    ),
    page(
      "feedback_source",
      "{{origin}}",
      "Feedback from one specific action source.",
      [
        sample("feedback", "feedback", [
          { column: "origin", value: "{{origin}}" },
        ]),
      ],
      [
        table(
          "source_feedback",
          "Feedback comments",
          "feedback",
          [
            ["sentiment", "Feedback"],
            ["userId", "User"],
            ["comment", "Comment"],
          ],
          layout(0, 3, 12, 8),
          popup("feedback_detail", "feedbackId"),
        ),
      ],
      { param: "origin" },
    ),
    page(
      "feedback_detail",
      "Feedback detail",
      "Read the full comment before opening the illustrative trace.",
      [
        sample("feedback", "feedback", [
          { column: "feedbackId", value: "{{feedbackId}}" },
        ]),
      ],
      [
        text(
          "comment",
          "### {{row.sentiment}} feedback · {{row.subjectLevel}}\n\n{{row.comment}}\n\n**Source:** {{row.origin}}\n\n**User:** {{row.userId}}\n\n**Workspace:** {{row.tenant}}",
          3,
          "feedback",
        ),
        table(
          "feedback_trace",
          "Execution reference",
          "feedback",
          [
            ["startTime", "Recorded", "datetime"],
            ["traceId", "Illustrative trace"],
          ],
          layout(0, 5, 12, 4),
          popup("trace", "traceId"),
        ),
      ],
      { param: "feedbackId" },
    ),
  );
}

function reliability(): ViewDefinition {
  return definition(
    page(
      "reliability",
      "Reliability",
      "Error rate uses all requests as its denominator. User-perceived graph TTFT and individual call TTFT measure different parts of the experience.",
      [
        sample("trend", "reliability_series"),
        sample("endpoints", "endpoint_latency"),
        sample("failures", "failures"),
      ],
      [
        chart(
          "error_rate",
          "Error rate",
          "rates",
          "time",
          "errorRate",
          layout(0, 3, 6, 5),
          { unit: "percent" },
        ),
        chart(
          "latency",
          "P95 end-to-end latency",
          "trend",
          "time",
          "p95Latency",
          layout(6, 3, 6, 5),
          { unit: "s" },
        ),
        table(
          "endpoint_table",
          "Endpoint responsiveness",
          "endpoints",
          [
            ["name", "Endpoint"],
            ["requests", "Requests"],
            ["p50", "P50 latency", "s"],
            ["p95", "P95 latency", "s"],
            ["graphTtft", "Graph TTFT", "s"],
            ["callTtft", "Call TTFT", "s"],
          ],
          layout(0, 8, 12, 5),
        ),
        table(
          "recent_failures",
          "Recent failures",
          "failures",
          [
            ["name", "Operation"],
            ["type", "Type"],
            ["reason", "Failure"],
            ["latency", "Latency", "s"],
            ["startTime", "Started", "datetime"],
          ],
          layout(0, 13, 12, 7),
          popup("trace", "traceId"),
        ),
      ],
      {
        transforms: [
          compute("rates", "Request error rate", "trend", [
            ["errorRate", "errors / max(requests, 1)"],
          ]),
        ],
      },
    ),
  );
}

function automation(): ViewDefinition {
  return definition(
    page(
      "automation",
      "Automation outcomes",
      "Escalation rate is escalations divided by escalations plus automatic responses. Abandoned conversations are displayed separately from that denominator.",
      [
        sample("outcomes", "automation_series"),
        sample("escalations", "sessions", [
          { column: "outcome", value: "Escalated" },
        ]),
      ],
      [
        chart(
          "escalation_rate",
          "Escalation rate",
          "rates",
          "time",
          "escalationRate",
          layout(0, 3, 7, 6),
          { unit: "percent" },
        ),
        chart(
          "auto_responses",
          "Automatic responses",
          "rates",
          "time",
          "autosends",
          layout(7, 3, 5, 6),
          { type: "BAR_TIME_SERIES" },
        ),
        table(
          "outcome_counts",
          "Daily outcome counts",
          "rates",
          [
            ["time", "Time", "datetime"],
            ["escalations", "Escalations"],
            ["autosends", "Automatic responses"],
            ["decisions", "Rate denominator"],
            ["abandoned", "Abandoned"],
            ["escalationRate", "Escalation rate", "percent"],
          ],
          layout(0, 9, 12, 6),
        ),
        table(
          "escalated_sessions",
          "Escalated conversations",
          "escalations",
          [
            ["name", "Conversation"],
            ["intent", "Intent"],
            ["turns", "Turns"],
            ["userId", "User"],
          ],
          layout(0, 15, 12, 5),
          navigate("conversation", "sessionId"),
        ),
      ],
      {
        transforms: [
          compute("rates", "Escalation and automation rates", "outcomes", [
            ["decisions", "escalations + autosends"],
            ["escalationRate", "escalations / max(decisions, 1)"],
            ["automationRate", "autosends / max(decisions, 1)"],
          ]),
        ],
      },
    ),
    conversationPage(),
  );
}

function retention(): ViewDefinition {
  return definition(
    page(
      "retention",
      "Quality and retention",
      "Join synthetic product outcomes to quality signals. Differences between cohorts show an association; they do not establish that quality flags caused churn.",
      [
        sample("cohorts", "retention_cohorts"),
        sample("quality", "retention_users"),
        sample("usage", "user_activity"),
      ],
      [
        cards(
          "retention_cohorts",
          "Seven-day retention by quality cohort",
          "cohort_rates",
          [
            ["retentionRate", "Retained", "percent"],
            ["users", "Users"],
            ["cost", "Model spend", "usd"],
          ],
          3,
        ),
        table(
          "joined_users",
          "Quality, activity and retention",
          "user_economics",
          [
            ["userId", "User"],
            ["qualityFlags", "Quality flags"],
            ["runs", "Runs"],
            ["retained", "Retained (0/1)"],
            ["cost", "Model spend", "usd"],
            ["costPerRun", "Spend per run", "usd"],
          ],
          layout(0, 8, 12, 7),
          navigate("user", "userId"),
        ),
      ],
      {
        transforms: [
          compute("cohort_rates", "Cohort retention", "cohorts", [
            ["retentionRate", "retained / max(users, 1)"],
          ]),
          {
            id: "joined_users",
            kind: "join",
            label: "Quality with usage",
            left: "quality",
            right: "usage",
            on: "userId",
          },
          compute(
            "user_economics",
            "Cost per run",
            "joined_users",
            [["costPerRun", "cost / max(runs, 1)"]],
            "qualityFlags",
          ),
        ],
      },
    ),
    userPage(),
  );
}

function models(): ViewDefinition {
  return definition(
    page(
      "models",
      "Model throughput",
      "Synthetic throughput samples show tokens per minute by model. Model spend and generation latency remain separate from total investigation cost and duration.",
      [sample("models", "model_usage"), sample("throughput", "model_series")],
      [
        chart(
          "token_throughput",
          "Tokens per minute",
          "throughput",
          "time",
          "tokensPerMinute",
          layout(0, 3, 12, 6),
          { series: "providedModelName" },
        ),
        table(
          "model_table",
          "Model usage",
          "totals",
          [
            ["providedModelName", "Model"],
            ["calls", "Calls"],
            ["tokens", "Tokens"],
            ["cost", "Model spend", "usd"],
            ["latency", "Mean call latency", "s"],
          ],
          layout(0, 9, 12, 6),
          navigate("model", "providedModelName"),
        ),
      ],
      {
        transforms: [
          compute(
            "totals",
            "Total model tokens",
            "models",
            [["tokens", "inputTokens + outputTokens"]],
            "cost",
          ),
        ],
      },
    ),
    page(
      "model",
      "{{providedModelName}}",
      "A model's synthetic usage profile with seeded trace examples for inspection.",
      [
        sample("model", "model_usage", [
          { column: "providedModelName", value: "{{providedModelName}}" },
        ]),
        sample("trend", "model_series", [
          { column: "providedModelName", value: "{{providedModelName}}" },
        ]),
        sample("examples", "score_observations", [
          { column: "scoreName", value: "Groundedness" },
          { column: "providedModelName", value: "{{providedModelName}}" },
        ]),
      ],
      [
        ...numbers("model", [
          ["calls", "Model calls"],
          ["cost", "Model spend", "usd"],
          ["latency", "Mean call latency", "s"],
        ]),
        chart(
          "model_throughput",
          "Token throughput",
          "trend",
          "time",
          "tokensPerMinute",
          layout(0, 5, 12, 5),
        ),
        table(
          "model_examples",
          "Illustrative scored responses",
          "examples",
          [
            ["agent", "Agent"],
            ["subjectLevel", "Score level"],
            ["value", "Groundedness"],
            ["result", "Result"],
          ],
          layout(0, 10, 12, 6),
          popup("trace", "traceId"),
        ),
      ],
      { param: "providedModelName" },
    ),
  );
}

function tenants(): ViewDefinition {
  return definition(
    page(
      "workspaces",
      "Workspace health",
      "Canonical workspace keys keep the comparison stable, instead of treating combinations of operational tags as separate customers.",
      [sample("tenants", "tenant_health")],
      [
        cards(
          "workspace_cards",
          "Workspaces",
          "tenants",
          [
            ["runs", "Runs"],
            ["cost", "Model spend", "usd"],
            ["passRate", "Pass rate", "percent"],
          ],
          3,
          navigate("workspace", "tenant"),
        ),
        table(
          "workspace_comparison",
          "Workspace comparison",
          "economics",
          [
            ["name", "Workspace"],
            ["users", "Users"],
            ["runs", "Runs"],
            ["cost", "Model spend", "usd"],
            ["costPerRun", "Spend per run", "usd"],
            ["passRate", "Pass rate", "percent"],
          ],
          layout(0, 8, 12, 6),
          navigate("workspace", "tenant"),
        ),
      ],
      {
        transforms: [
          compute(
            "economics",
            "Workspace economics",
            "tenants",
            [["costPerRun", "cost / max(runs, 1)"]],
            "cost",
          ),
        ],
      },
    ),
    page(
      "workspace",
      "{{tenant}}",
      "Workflow-level costs and quality for one synthetic workspace. Individual rows open an illustrative execution trace.",
      [
        sample("tenant", "tenant_health", [
          { column: "tenant", value: "{{tenant}}" },
        ]),
        sample("workflows", "tenant_workflows", [
          { column: "tenant", value: "{{tenant}}" },
        ]),
      ],
      [
        ...numbers("tenant", [
          ["runs", "Runs"],
          ["users", "Active users"],
          ["cost", "Model spend", "usd"],
          ["passRate", "Pass rate", "percent"],
        ]),
        chart(
          "workspace_spend",
          "Spend by workflow",
          "workflows",
          "name",
          "cost",
          layout(0, 5, 5, 6),
          { type: "HORIZONTAL_BAR", unit: "usd" },
        ),
        table(
          "workspace_workflows",
          "Workflow performance",
          "workflows",
          [
            ["name", "Workflow"],
            ["runs", "Runs"],
            ["cost", "Model spend", "usd"],
            ["passRate", "Pass rate", "percent"],
          ],
          layout(5, 5, 7, 6),
          popup("trace", "traceId"),
        ),
      ],
      { param: "tenant" },
    ),
  );
}

export function galleryTemplate(id: GalleryTemplateId): ViewDefinition {
  const templates: Record<GalleryTemplateId, () => ViewDefinition> = {
    quality,
    investigations,
    users,
    agent_costs: agentCosts,
    regressions,
    calibration,
    classification,
    conversations,
    feedback,
    reliability,
    automation,
    retention,
    models,
    tenants,
  };
  return templates[id]();
}
