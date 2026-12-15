import { type ReactNode, useMemo } from "react";
import {
  type AbsoluteTimeRange,
  type FilterState,
  type TracingSearchType,
} from "@langfuse/shared";
import { useAgentDashboard } from "../hooks/useAgentDashboard";
import { AgentStatChart } from "./AgentStatChart";
import { type AgentCardPick, AgentSummaryCard } from "./AgentSummaryCard";
import { AgentPanel } from "./AgentPanel";

const NO_FILTERS: FilterState = [];
const NO_SEARCH_TYPES: TracingSearchType[] = [];

/** One agent: its card is a side pane on the left; numbers with a chart, then its rows, scroll on the right. */
export function AgentDetailSplit({
  projectId,
  name,
  range,
  mark,
  picked,
  onPick,
  children,
}: {
  projectId: string;
  name: string;
  range: AbsoluteTimeRange;
  mark: "avatar" | "mark" | null;
  picked: AgentCardPick;
  onPick: (kind: keyof AgentCardPick, value: string) => void;
  /** The agent's rows: their switch, search and table. */
  children: ReactNode;
}) {
  const context = useMemo(
    () => ({
      projectId,
      name,
      range,
      filters: NO_FILTERS,
      searchQuery: null,
      searchType: NO_SEARCH_TYPES,
      unsupported: false,
    }),
    [projectId, name, range],
  );
  const dashboard = useAgentDashboard(context);
  return (
    <div className="bg-surface-sunken @container flex min-h-0 flex-1 flex-col">
      <div className="ph-no-capture flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4 @5xl:flex-row @5xl:gap-0 @5xl:overflow-hidden @5xl:p-0">
        <div className="@5xl:bg-background @5xl:w-80 @5xl:shrink-0 @5xl:overflow-y-auto @5xl:border-r">
          <div className="flex min-h-full flex-col">
            <AgentSummaryCard
              projectId={projectId}
              name={name}
              range={range}
              mark={mark}
              cost={dashboard.cost}
              tools={dashboard.tools}
              picked={picked}
              onPick={onPick}
            />
          </div>
        </div>
        <div className="min-w-0 flex-1 @5xl:overflow-y-auto @5xl:p-4">
          <div className="flex min-h-full flex-col gap-3">
            <AgentStatChart context={context} dashboard={dashboard} />
            <AgentPanel fill>
              <div className="flex min-h-96 flex-1 flex-col gap-3 p-4">
                {children}
              </div>
            </AgentPanel>
          </div>
        </div>
      </div>
    </div>
  );
}
