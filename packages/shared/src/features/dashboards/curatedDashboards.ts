import { singleFilterList } from "../../interfaces/filters";
import catalog from "./curated-dashboards.json";
import { LANGFUSE_HOME_DASHBOARD_ID } from "../../domain/home-dashboard";
import { getGenerationLikeTypes } from "../../domain/observations";
import {
  toWidgetDefinition,
  type EditableWidgetDefinition,
} from "./widgetDefinition";
import { type MultiQueryConfig } from "./multiQuery";
import { type DashboardDefinition } from "./index";

export const langfuseDashboardCatalog = catalog;
const publishedAt = "2026-12-14T12:00:00.000Z";
type Chart = MultiQueryConfig;
type Source = Chart["queries"][number];

const generationFilters: Source["filters"] = [
  {
    column: "type",
    type: "stringOptions",
    operator: "any of",
    value: getGenerationLikeTypes(),
  },
];
const metric = (
  measure: string,
  aggregation: Source["metrics"][number]["aggregation"] = "sum",
) => ({ id: "value", measure, aggregation });
const query = (
  measure: string,
  aggregation: Source["metrics"][number]["aggregation"] = "sum",
  dimensions: string[] = [],
  filters: Source["filters"] = [],
  view: Source["view"] = "observations",
): Source => ({
  id: "a",
  label: "Series",
  view,
  metrics: [metric(measure, aggregation)],
  dimensions: dimensions.map((field) => ({ field })),
  filters,
});
const chart = (
  title: string,
  description: string,
  source: Source,
  chartType: Chart["display"]["chartType"] = "LINE_TIME_SERIES",
  timeBuckets: Chart["display"]["timeBuckets"] = "dashboard",
): EditableWidgetDefinition => ({
  schemaVersion: 1,
  kind: "multiQuery",
  config: {
    title,
    description,
    queries: [{ ...source, label: title }],
    display: {
      chartType,
      ...(chartType.endsWith("_TIME_SERIES")
        ? { timeBuckets }
        : { rowLimit: 20 }),
    },
  },
});
const note = (title: string, content: string): EditableWidgetDefinition => ({
  schemaVersion: 1,
  kind: "markdown",
  config: { title: "", content: `## ${title}\n\n${content}` },
});

type Section = {
  key?: string;
  title: string;
  content: string;
  charts: {
    key: string;
    definition: EditableWidgetDefinition;
    width?: number;
  }[];
};
const widgetsById = new Map<string, EditableWidgetDefinition>();
const layouts = new Map<string, DashboardDefinition>();

function publishSections(
  dashboardId: string,
  key: string,
  sections: Section[],
  layoutKey = `${dashboardId}:${key.endsWith("-v4") ? "v4" : "v3"}`,
) {
  const placements: DashboardDefinition["widgets"] = [];
  let y = 0;
  const add = (
    widgetKey: string,
    definition: EditableWidgetDefinition,
    x: number,
    width: number,
    height: number,
  ) => {
    const id = `langfuse-chart-${key}-${widgetKey}`;
    if (!widgetsById.has(id)) widgetsById.set(id, definition);
    placements.push({
      type: "widget",
      id,
      widgetId: id,
      x,
      y,
      x_size: width,
      y_size: height,
    });
  };
  for (const [sectionIndex, section] of sections.entries()) {
    add(
      `section-${section.key ?? sectionIndex}`,
      note(section.title, section.content),
      0,
      12,
      2,
    );
    y += 2;
    for (let index = 0; index < section.charts.length; index += 2) {
      const row = section.charts.slice(index, index + 2);
      const isNumber = row.every(
        ({ definition }) =>
          definition.kind === "multiQuery" &&
          definition.config.display.chartType === "NUMBER",
      );
      const height = isNumber ? 3 : 6;
      let x = 0;
      for (const { key: widgetKey, definition, width = 6 } of row) {
        add(widgetKey, definition, x, width, height);
        x += width;
      }
      y += height;
    }
  }
  layouts.set(layoutKey, {
    widgets: placements,
  });
}

function homeSections(v4: boolean): Section[] {
  const traces = (grouped = false): Source =>
    v4
      ? query("traceId", "uniq", grouped ? ["traceName"] : [])
      : query("count", "count", grouped ? ["name"] : [], [], "traces");
  const scoreCount = v4 ? ("sum" as const) : ("count" as const);
  const item = (key: string, definition: EditableWidgetDefinition) => ({
    key,
    definition,
  });
  return [
    {
      title: "Traffic",
      content:
        "Understand how much your application is used and where requests originate. Counts use the selected time range; distinct traces are counted across that whole range.",
      charts: [
        item(
          "observations",
          chart(
            "Observations",
            "All observation records in the selected period.",
            query("count", "count"),
            "NUMBER",
          ),
        ),
        item(
          "traces",
          chart(
            "Traces",
            v4
              ? "Distinct trace IDs among observations in the selected period."
              : "Trace records in the selected period.",
            traces(),
            "NUMBER",
          ),
        ),
        item(
          "traffic",
          chart(
            "Observations by level",
            "Observation counts per time bucket.",
            query("count", "count", ["level"]),
          ),
        ),
        item(
          "trace-names",
          chart(
            "Trace names",
            "The top 20 trace names by trace count.",
            {
              ...traces(true),
              orderBy: [
                {
                  field: v4 ? "uniq_traceId" : "count_count",
                  direction: "desc",
                },
              ],
            },
            "HORIZONTAL_BAR",
          ),
        ),
      ],
    },
    {
      title: "Cost and usage",
      content:
        "Compare models and token categories using the same dashboard filters. Each chart is independent: cost is measured in USD and usage in tokens. Click a legend item to hide or show it.",
      charts: [
        item(
          "model-cost",
          chart(
            "Cost by model",
            "Cost of generation-like observations over time.",
            query("totalCost", "sum", ["providedModelName"], generationFilters),
          ),
        ),
        item(
          "model-tokens",
          chart(
            "Tokens by model",
            "Token usage of generation-like observations over time.",
            query(
              "totalTokens",
              "sum",
              ["providedModelName"],
              generationFilters,
            ),
          ),
        ),
        item(
          "cost-types",
          chart(
            "Cost by type",
            "Input, output and custom cost categories.",
            query("costByType", "sum", ["costType"], generationFilters),
            "LINE_TIME_SERIES",
            v4 ? "dashboard" : "auto",
          ),
        ),
        item(
          "token-types",
          chart(
            "Tokens by type",
            "Input, output and custom token categories.",
            query("usageByType", "sum", ["usageType"], generationFilters),
            "LINE_TIME_SERIES",
            v4 ? "dashboard" : "auto",
          ),
        ),
        item(
          "user-cost",
          chart(
            "Cost by user",
            "The top 20 users by generation cost.",
            {
              ...query("totalCost", "sum", ["userId"], generationFilters),
              orderBy: [{ field: "sum_totalCost", direction: "desc" }],
            },
            "HORIZONTAL_BAR",
          ),
        ),
        item(
          "user-traces",
          chart(
            "Traces by user",
            "The top 20 users by trace count.",
            {
              ...traces(),
              dimensions: [{ field: "userId" }],
              orderBy: [
                {
                  field: v4 ? "uniq_traceId" : "count_count",
                  direction: "desc",
                },
              ],
            },
            "HORIZONTAL_BAR",
          ),
        ),
      ],
    },
    {
      title: "Latency",
      content:
        "Compare generation duration by model at different percentiles. p50 describes the median; higher percentiles reveal slower requests. These are independent charts, so all comparisons stay visible.",
      charts: [
        ...(["p50", "p75", "p90", "p95", "p99"] as const).map((p) =>
          item(
            `latency-${p}`,
            chart(
              `Model latency ${p}`,
              "Generation duration in seconds by model.",
              query("latency", p, ["providedModelName"], generationFilters),
            ),
          ),
        ),
        item(
          "latency-observations",
          chart(
            "Observation latency p95",
            "The top 20 observation names ranked by p95 duration.",
            {
              ...query("latency", "p95", ["type", "name"]),
              orderBy: [{ field: "p95_latency", direction: "desc" }],
            },
            "PIVOT_TABLE",
          ),
        ),
      ],
    },
    {
      title: "Scores",
      content:
        "Scores use their own timestamps and include all matching attachment targets. Numeric and categorical scores are shown separately. Grouping by score name and source keeps different evaluators distinguishable; edit a copy to select a specific target or score definition.",
      charts: [
        item(
          "numeric-scores",
          chart(
            "Numeric scores over time",
            "Mean numeric score value by score name and source.",
            query(
              "value",
              "avg",
              ["name", "source"],
              [
                {
                  column: "dataType",
                  type: "string",
                  operator: "=",
                  value: "NUMERIC",
                },
              ],
              "scores-numeric",
            ),
          ),
        ),
        item(
          "boolean-scores",
          chart(
            "Boolean scores over time",
            "Mean boolean score value by score name and source.",
            query(
              "value",
              "avg",
              ["name", "source"],
              [
                {
                  column: "dataType",
                  type: "string",
                  operator: "=",
                  value: "BOOLEAN",
                },
              ],
              "scores-numeric",
            ),
          ),
        ),
        item(
          "categorical-scores",
          chart(
            "Categorical score values",
            "Score counts by score name and recorded category.",
            query(
              "count",
              scoreCount,
              ["name", "stringValue"],
              [],
              "scores-categorical",
            ),
            "PIVOT_TABLE",
          ),
        ),
        item(
          "score-counts",
          chart(
            "Score counts",
            "Numeric and boolean score counts by name and source.",
            query(
              "count",
              scoreCount,
              ["name", "source"],
              [],
              "scores-numeric",
            ),
            "PIVOT_TABLE",
          ),
        ),
      ],
    },
  ];
}

publishSections(LANGFUSE_HOME_DASHBOARD_ID, "home-v3", homeSections(false));
publishSections(LANGFUSE_HOME_DASHBOARD_ID, "home-v4", homeSections(true));

// Charts the Home page shows beside its dashboard's own; no layout places them.
for (const key of ["home-v3", "home-v4"]) {
  widgetsById.set(
    `langfuse-chart-${key}-model-cost-share`,
    chart(
      "Cost by model",
      "",
      {
        ...query("totalCost", "sum", ["providedModelName"], generationFilters),
        orderBy: [{ field: "sum_totalCost", direction: "desc" }],
      },
      "PIE",
    ),
  );
  widgetsById.set(
    `langfuse-chart-${key}-observation-types`,
    chart(
      "Observations by type",
      "",
      {
        ...query("count", "count", ["type"]),
        orderBy: [{ field: "count_count", direction: "desc" }],
      },
      "PIE",
    ),
  );
  const isV4 = key === "home-v4";
  widgetsById.set(
    `langfuse-chart-${key}-trace-cost`,
    chart(
      "Top trace names by cost",
      "The top 20 trace names by generation cost.",
      {
        ...(isV4
          ? query("totalCost", "sum", ["traceName"], generationFilters)
          : query("totalCost", "sum", ["name"], [], "traces")),
        orderBy: [{ field: "sum_totalCost", direction: "desc" }],
      },
      "VERTICAL_BAR",
    ),
  );
}

const usageBillableUnitsSection: Section = {
  key: "billable-units",
  title: "Billable units",
  content:
    "Counts from the append-only billing ledger by ingestion time across traces, observations, all score types, and topic facet summaries. The ledger is not backfilled — earlier periods appear in Activity below. Only the dashboard environment filter applies.",
  charts: [
    {
      key: "billable-units-total",
      width: 4,
      definition: chart(
        "Total billable units",
        "Distinct billable units ingested across traces, observations, scores, and topic facet summaries.",
        query("count", "count", [], [], "billable-units"),
        "NUMBER",
      ),
    },
    {
      key: "billable-units-by-type",
      width: 8,
      definition: chart(
        "Billable units by type",
        "Distinct billable units over time, grouped by unit type.",
        query("count", "count", ["unitType"], [], "billable-units"),
        "BAR_TIME_SERIES",
      ),
    },
  ],
};

for (const dashboard of catalog.dashboards) {
  const sections: Section[] = [];
  const placements = [...dashboard.definition.widgets].sort(
    (a, b) => a.y - b.y || a.x - b.x,
  );
  const titles = [
    {
      match: "Latency",
      titles: ["Application latency", "Model responsiveness"],
    },
    {
      match: "Usage",
      titles: ["Activity", "Activity over time", "Environments"],
    },
    {
      match: "Cost",
      titles: ["Spend", "Cost distribution", "Volume and models"],
    },
  ].find(({ match }) => dashboard.name.includes(match))?.titles ?? [
    "Agent activity",
    "Tool reliability",
  ];
  const groupSize = Math.ceil(placements.length / titles.length);
  for (let offset = 0; offset < placements.length; offset += groupSize) {
    const sectionIndex = Math.floor(offset / groupSize);
    sections.push({
      key: String(sectionIndex),
      title: titles[sectionIndex]!,
      content:
        "Each chart uses the dashboard time range and filters. Duplicate a chart or clone this dashboard to tailor its series and formulas to your application.",
      charts: placements.slice(offset, offset + groupSize).map((placement) => {
        const widget = catalog.widgets.find(
          (candidate) => candidate.id === placement.widgetId,
        )!;
        const definition = toWidgetDefinition({
          ...widget,
          filters: singleFilterList.parse(widget.filters),
        });
        if (definition.kind !== "multiQuery")
          throw new Error("Curated charts must have a single visualization");
        return { key: widget.id, definition };
      }),
    });
  }
  publishSections(dashboard.id, dashboard.id, sections);
  if (dashboard.name.includes("Usage")) {
    publishSections(
      dashboard.id,
      dashboard.id,
      [usageBillableUnitsSection, ...sections],
      `${dashboard.id}:v4`,
    );
  } else {
    layouts.set(`${dashboard.id}:v4`, layouts.get(`${dashboard.id}:v3`)!);
  }
}

export const curatedDashboardWidgets = [...widgetsById.entries()].map(
  ([id, definition]) => ({
    id,
    definition,
    createdAt: publishedAt,
    updatedAt: publishedAt,
  }),
);

/** Only managed dashboards receive the new layout; project copies retain their saved placements. */
export function selectCuratedDashboard<
  T extends { id: string; owner: string; definition: DashboardDefinition },
>(dashboard: T, isV4 = false): T {
  if (dashboard.owner !== "LANGFUSE") return dashboard;
  const definition = layouts.get(`${dashboard.id}:${isV4 ? "v4" : "v3"}`);
  return definition
    ? { ...dashboard, definition: structuredClone(definition) }
    : dashboard;
}
