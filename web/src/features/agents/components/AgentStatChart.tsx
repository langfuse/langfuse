import { useState } from "react";
import {
  type AgentDashboardContext,
  agentQueryContent,
  type useAgentDashboard,
  useAgentWidget,
} from "../hooks/useAgentDashboard";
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

/** Fewer runs than the period before read red, more read green. */
function changeTone(change: string) {
  if (change.startsWith("−")) return "text-dark-red";
  if (change.startsWith("+")) return "text-dark-green";
  return "";
}

/** The agent's four numbers; the picked one is charted over the period under them. */
export function AgentStatChart({
  context,
  dashboard,
}: {
  context: AgentDashboardContext;
  dashboard: ReturnType<typeof useAgentDashboard>;
}) {
  const [selected, setSelected] = useState("Runs");
  const latency = useAgentWidget(
    context,
    "latencySeries",
    selected === "Latency p95",
  );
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
      data: (latency.data ?? []).flatMap((row) =>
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
      content:
        agentQueryContent(latency, context.unsupported) ??
        (dashboard.runs.recorded === 0
          ? { type: "empty", message: "Latency requires recorded runs" }
          : undefined),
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
  const chart = views[selected] ?? runs;
  const change = dashboard.runsChange;
  return (
    <div className="relative">
      <AgentPanel>
        <AgentStatTabs
          stats={dashboard.stats.map((stat) => ({
            ...stat,
            corner: stat.label === "Runs" && change !== null && (
              <>
                <span className={changeTone(change)}>{change}</span> vs. prev
                period
              </>
            ),
          }))}
          selected={selected}
          onSelect={setSelected}
        />
        <div className="flex h-64 flex-col px-4 pt-2 pb-4">
          <div className="text-muted-foreground min-h-6 text-xs">
            {selected === "Runs" && Boolean(dashboard.runs.inferred) && (
              <span>
                {dashboard.runs.inferred} inferred · One per trace without a
                recorded start in this period
              </span>
            )}
            {(selected === "Latency p95" || selected === "Error rate") &&
              Boolean(dashboard.runs.inferred) &&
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
