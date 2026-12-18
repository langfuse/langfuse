import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import { type useAgentDashboard } from "../hooks/useAgentDashboard";
import { AgentChart, type AgentChartSpec } from "./AgentChart";
import { AgentStatTabs } from "./AgentStatTabs";
import { AgentStatTabsLineFade } from "./AgentStatTabsLineFade";
import { AgentPanel } from "./AgentPanel";

const percent = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});
const LATENCY_SERIES = ["p50", "p75", "p90", "p95", "p99"];
const ERROR_RATE_COLORS = {
  "Error rate": { color: "hsl(var(--destructive))" },
};

type Dashboard = ReturnType<typeof useAgentDashboard>;

/** The agent's four numbers; the picked one is charted over the period under them. */
export function AgentStatChartView({
  dashboard,
  selected,
  onSelect,
  latency,
}: {
  dashboard: Pick<
    Dashboard,
    "showTraceActivity" | "stats" | "runs" | "errorRate" | "cost"
  >;
  selected: string;
  onSelect: (label: string) => void;
  /** Latency percentiles per bucket, and what stands in for them until they are read. */
  latency: {
    rows: Record<string, unknown>[] | undefined;
    content: AgentChartSpec["content"];
  };
}) {
  const { showTraceActivity } = dashboard;
  const runs: AgentChartSpec = {
    chartType: "BAR_TIME_SERIES",
    data: dashboard.runs.totals,
    config: dashboard.runs.config,
    line: dashboard.runs.line,
    label: "Runs",
    missingValue: "zero",
    content: dashboard.runs.content,
  };
  // A flat rate would put the line chart's automatic padding outside 0–100%.
  const rates = new Set(
    dashboard.errorRate.data.flatMap(({ metric }) =>
      metric === null ? [] : [metric],
    ),
  );
  const [rate] = rates;
  // The shared bar scale has a minimum upper bound of one unit. Plot
  // microdollars so sub-cent calls remain visible, and label them in USD.
  const micros = 1_000_000;
  const views: Record<string, AgentChartSpec> = {
    "Error rate": {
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
    },
    "Latency p95": {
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
    },
    Cost: {
      chartType: "BAR_TIME_SERIES",
      data: dashboard.cost.data.map((point) => ({
        ...point,
        metric: point.metric === null ? null : point.metric * micros,
      })),
      label: "Cost",
      metricFormatter: (value) => ({
        main: formatUsd(value / micros),
      }),
      missingValue: "gap",
      content: dashboard.cost.content,
    },
  };
  const chart: AgentChartSpec =
    views[selected] ??
    (showTraceActivity && runs.line
      ? {
          chartType: "BAR_TIME_SERIES",
          data: runs.line.data,
          label: runs.line.label,
          missingValue: "zero",
        }
      : runs);
  return (
    <div className="relative">
      <AgentPanel>
        <AgentStatTabs
          stats={dashboard.stats}
          selected={selected}
          onSelect={onSelect}
        />
        <div className="h-64 px-4 pt-8 pb-4">
          <div className="relative size-full">
            <div className="absolute inset-0">
              {selected === "Runs" && showTraceActivity && (
                <p className="text-muted-foreground absolute -top-6 text-xs">
                  No matching runs. Showing traces with this agent.
                </p>
              )}
              <AgentChart key={selected} {...chart} />
            </div>
          </div>
        </div>
      </AgentPanel>
      <AgentStatTabsLineFade
        count={dashboard.stats.length}
        picked={dashboard.stats.findIndex((stat) => stat.label === selected)}
      />
    </div>
  );
}
