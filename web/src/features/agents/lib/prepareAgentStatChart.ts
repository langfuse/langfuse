import { formatMetric } from "@/src/features/widgets/chart-library/utils";
import { type AgentChartSpec } from "../components/AgentChart";
import { type useAgentDashboard } from "../hooks/useAgentDashboard";

const percent = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});
const LATENCY_SERIES = ["p50", "p75", "p90", "p95", "p99"];
const ERROR_RATE_COLORS = {
  "Error rate": { color: "hsl(var(--destructive))" },
};

export type AgentStatChartInput = {
  dashboard: Pick<
    ReturnType<typeof useAgentDashboard>,
    "showTraceActivity" | "stats" | "runs" | "errorRate" | "cost"
  >;
  selected: string;
  /** Latency percentiles per bucket, and what stands in for them until they are read. */
  latency: {
    rows: Record<string, unknown>[] | undefined;
    content: AgentChartSpec["content"];
  };
};

/** Prepare the selected agent metric for the shared widget renderer. */
export function prepareAgentStatChart({
  dashboard,
  selected,
  latency,
}: AgentStatChartInput): AgentChartSpec {
  if (selected === "Error rate") {
    // A flat rate would put the line chart's automatic padding outside 0–100%.
    const rates = new Set(
      dashboard.errorRate.data.flatMap(({ metric }) =>
        metric === null ? [] : [metric],
      ),
    );
    const [rate] = rates;
    return {
      chartType: rates.size === 1 ? "NUMBER" : "LINE_TIME_SERIES",
      data:
        rates.size === 1
          ? [{ time_dimension: undefined, dimension: undefined, metric: rate }]
          : dashboard.errorRate.data,
      config: ERROR_RATE_COLORS,
      label: "Error rate",
      missingValue: "gap",
      metricFormatter: (value) => ({ main: percent.format(value) }),
      content: dashboard.errorRate.content,
    };
  }
  if (selected === "Latency p95") {
    return {
      chartType: "LINE_TIME_SERIES",
      data: (latency.rows ?? []).flatMap((row) =>
        LATENCY_SERIES.map((series) => {
          const value = row[series + "_latency"];
          return {
            time_dimension: String(row.time_dimension),
            dimension: series,
            metric:
              value === null || value === undefined ? null : Number(value),
          };
        }),
      ),
      label: "Latency",
      unit: "milliseconds",
      missingValue: "gap",
      content: latency.content,
    };
  }
  if (selected === "Cost") {
    // The bar domain spans at least one unit. For nonzero costs, make that
    // $0.00001 so the USD formatter can distinguish ticks at six decimals.
    const scale = dashboard.cost.data.some(
      ({ metric }) => metric !== null && metric !== 0,
    )
      ? 100_000
      : 1;
    return {
      chartType: "BAR_TIME_SERIES",
      data: dashboard.cost.data.map((point) => ({
        ...point,
        metric: point.metric === null ? null : point.metric * scale,
      })),
      label: "Cost",
      metricFormatter: (value, options) =>
        formatMetric(value / scale, { ...options, unit: "USD" }),
      missingValue: "gap",
      content: dashboard.cost.content,
    };
  }

  const { runs, showTraceActivity } = dashboard;
  if (showTraceActivity && runs.line) {
    return {
      chartType: "BAR_TIME_SERIES",
      data: runs.line.data,
      label: runs.line.label,
      missingValue: "zero",
    };
  }
  return {
    chartType: "BAR_TIME_SERIES",
    data: runs.totals,
    config: runs.config,
    line: runs.line,
    label: "Runs",
    missingValue: "zero",
    content: runs.content,
  };
}
