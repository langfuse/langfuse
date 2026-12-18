import { useState } from "react";
import {
  type AgentDashboardContext,
  agentQueryContent,
  type useAgentDashboard,
  useAgentWidget,
} from "../hooks/useAgentDashboard";
import { AgentStatChartView } from "./AgentStatChartView";

/** The numbers and chart of a recorded agent; latency percentiles are read once Latency is picked. */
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
  return (
    <AgentStatChartView
      dashboard={dashboard}
      selected={selected}
      onSelect={setSelected}
      latency={{
        rows: latency.data,
        content:
          agentQueryContent(latency, context.unsupported) ??
          (dashboard.runs.recorded === 0
            ? { type: "empty", message: "Latency requires recorded runs" }
            : undefined),
      }}
    />
  );
}
