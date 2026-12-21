import { describe, expect, it } from "vitest";
import { toFullMetricString } from "@/src/features/widgets/chart-library/utils";
import { agentExample } from "./agentExample";
import { prepareAgentStatChart } from "./prepareAgentStatChart";

const latency = { rows: undefined, content: undefined };

describe("agent metric charts", () => {
  it("keeps sub-cent bars visible but rounds larger USD labels to cents", () => {
    const { dashboard } = agentExample(new Date("2026-01-01"));
    dashboard.cost.data = [0.000123, null, 123.456789].map((metric, i) => ({
      time_dimension: String(i),
      dimension: "model",
      metric,
    }));
    const chart = prepareAgentStatChart({
      dashboard,
      selected: "Cost",
      latency,
    });
    const [small, gap, large] = chart.data.map(({ metric }) => metric);
    expect(small).toBeGreaterThan(1);
    expect(gap).toBeNull();
    const label = (value: number) =>
      toFullMetricString(chart.metricFormatter!(value, { style: "compact" }));
    expect(label(Number(small))).toBe("$0.000123");
    expect(label(Number(large))).toBe("$123.46");
  });

  it.each([0, 0.000001])(
    "keeps cost ticks distinct for a $%s series",
    (metric) => {
      const { dashboard } = agentExample(new Date("2026-01-01"));
      dashboard.cost.data = [
        { time_dimension: "2026-01-01", dimension: "model", metric },
      ];
      const chart = prepareAgentStatChart({
        dashboard,
        selected: "Cost",
        latency,
      });
      // The bar chart has a minimum domain of [0, 1].
      const labels = [0, 0.2, 0.4, 0.6, 0.8, 1].map((tick) =>
        toFullMetricString(chart.metricFormatter!(tick, { style: "compact" })),
      );
      expect(new Set(labels).size).toBe(labels.length);
    },
  );

  it("shows a constant rate once even with missing buckets", () => {
    const { dashboard } = agentExample(new Date("2026-01-01"));
    dashboard.errorRate.data = [0.25, null, 0.25].map((metric, i) => ({
      time_dimension: String(i),
      dimension: "Error rate",
      metric,
    }));
    const chart = prepareAgentStatChart({
      dashboard,
      selected: "Error rate",
      latency,
    });
    expect(chart.chartType).toBe("NUMBER");
    expect(chart.data.map(({ metric }) => metric)).toEqual([0.25]);
  });
});
