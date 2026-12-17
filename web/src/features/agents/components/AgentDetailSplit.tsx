import { type ReactNode } from "react";
import {
  useAgentDashboard,
  type AgentDashboardContext,
} from "../hooks/useAgentDashboard";
import { type useAgentRunSummary } from "../hooks/useAgentRunSummary";
import { AgentDetailLayout } from "./AgentDetailLayout";
import { AgentStatChart } from "./AgentStatChart";
import { AgentSummaryCard } from "./AgentSummaryCard";
import { type AgentCardPick } from "./AgentSummaryCardView";

/** The page of a recorded agent: reads its numbers for the card and the chart. */
export function AgentDetailSplit({
  context,
  summary,
  mark,
  picked,
  onPick,
  children,
}: {
  context: AgentDashboardContext;
  summary: ReturnType<typeof useAgentRunSummary>;
  mark: "avatar" | "mark" | null;
  picked: AgentCardPick;
  onPick: (kind: keyof AgentCardPick, value: string) => void;
  children: ReactNode;
}) {
  const { projectId, name, range } = context;
  const dashboard = useAgentDashboard(context, summary);
  return (
    <AgentDetailLayout
      card={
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
      }
      chart={<AgentStatChart context={context} dashboard={dashboard} />}
    >
      {children}
    </AgentDetailLayout>
  );
}
