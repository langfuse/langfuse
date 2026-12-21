import {
  prepareAgentStatChart,
  type AgentStatChartInput,
} from "../lib/prepareAgentStatChart";
import { AgentChart } from "./AgentChart";
import { AgentStatTabs } from "./AgentStatTabs";
import { AgentStatTabsLineFade } from "./AgentStatTabsLineFade";
import { AgentPanel } from "./AgentPanel";

/** The agent's four numbers; the picked one is charted over the period under them. */
export function AgentStatChartView({
  dashboard,
  selected,
  onSelect,
  latency,
}: AgentStatChartInput & { onSelect: (label: string) => void }) {
  const { showTraceActivity } = dashboard;
  const chart = prepareAgentStatChart({ dashboard, selected, latency });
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
