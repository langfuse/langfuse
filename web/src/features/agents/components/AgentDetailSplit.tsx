import { type ReactNode } from "react";
import {
  type useAgentDashboard,
  type AgentDashboardContext,
} from "../hooks/useAgentDashboard";
import { AgentDetailLayout } from "./AgentDetailLayout";
import { AgentStatChart } from "./AgentStatChart";
import { AgentSummaryCard } from "./AgentSummaryCard";
import { type AgentCardPick } from "./AgentSummaryCardView";

/** The page of a recorded agent: reads its numbers for the card and the chart. */
export function AgentDetailSplit({
  context,
  dashboard,
  mark,
  picked,
  onPick,
  children,
}: {
  context: AgentDashboardContext;
  dashboard: ReturnType<typeof useAgentDashboard>;
  mark: "avatar" | "mark" | null;
  picked: AgentCardPick;
  onPick: (kind: keyof AgentCardPick, value: string) => void;
  children: ReactNode;
}) {
  const { projectId, name, range } = context;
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
