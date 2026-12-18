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
