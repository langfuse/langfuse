import { describe, expect, it } from "vitest";
import { singleChart } from "@langfuse/shared/dashboards";
import { applyMultiQueryFormulas } from "@/src/features/dashboard-blocks/multi-query/multiQueryFormulas";
import { normalizeMultiQueryResults } from "@/src/features/dashboard-blocks/multi-query/multiQueryModel";
import {
  notebookChartToWidget,
  widgetToNotebookChart,
} from "./convertNotebookChart";
import { planNotebookChart } from "./planNotebookChart";
import { type NotebookBlock } from "../schema";

const chart = {
  id: "calls",
  schema: "chart@1",
  props: {
    timeRange: {
      fromTimestamp: "2026-11-18T09:00:00Z",
      toTimestamp: "2026-11-18T16:00:00Z",
    },
    config: {
      title: "Compare observation counts",
      description: "",
      queries: [
        {
          id: "a",
          label: "First",
          view: "observations",
          metrics: [{ id: "count", measure: "count", aggregation: "count" }],
          dimensions: [],
          filters: [],
        },
        {
          id: "b",
          label: "Second",
          view: "observations",
          metrics: [{ id: "count", measure: "count", aggregation: "count" }],
          dimensions: [],
          filters: [],
        },
      ],
      formulas: [
        {
          id: "ratio",
          label: "Ratio",
          expression: "a.count / b.count",
          format: "number",
        },
      ],
      display: { chartType: "LINE_TIME_SERIES" },
    },
  },
} satisfies NotebookBlock;

describe("notebook chart conversion", () => {
  it("round trips multiple queries and formulas with a fixed notebook time range", () => {
    const { definition, timeRange } = notebookChartToWidget(chart);
    const converted = widgetToNotebookChart(definition, {
      id: chart.id,
      timeRange,
    });
    expect(converted).toEqual(chart);
    const plan = planNotebookChart(converted);
    expect(
      plan.queries.map(({ source, query }) => ({
        id: source.id,
        from: new Date(query.fromTimestamp),
        to: new Date(query.toTimestamp),
      })),
    ).toEqual(
      ["a", "b"].map((id) => ({
        id,
        from: new Date(timeRange.fromTimestamp),
        to: new Date(timeRange.toTimestamp),
      })),
    );
    const results = normalizeMultiQueryResults(
      plan,
      [12, 4].map((count) => ({
        data: [{ time_dimension: timeRange.fromTimestamp, count_count: count }],
        isPending: false,
        isError: false,
        error: null,
      })),
    );
    expect(
      applyMultiQueryFormulas(
        singleChart(converted.props.config),
        results,
      ).values.find(({ metricId }) => metricId === "ratio")?.value,
    ).toBe(3);
  });
});
