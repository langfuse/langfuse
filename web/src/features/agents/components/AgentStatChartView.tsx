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
  const views: Record<string, AgentChartSpec> = {
    "Error rate": {
      chartType: "LINE_TIME_SERIES",
      data: dashboard.errorRate.data,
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
      data: dashboard.cost.data,
      label: "Cost",
      unit: "USD",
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
        <div className="flex h-64 flex-col px-4 pt-2 pb-4">
          <div className="text-muted-foreground min-h-6 text-xs">
            {selected === "Runs" &&
              (showTraceActivity
                ? "No matching runs. Showing traces with this agent."
                : "Each trace without a recorded start for this agent counts as one run.")}
            {(selected === "Latency p95" || selected === "Error rate") &&
              "Recorded runs only"}
            {selected === "Cost" && "Recorded generation costs only"}
          </div>
          <div className="relative min-h-0 flex-1">
            <div className="absolute inset-0">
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
