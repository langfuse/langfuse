import { type AbsoluteTimeRange } from "@langfuse/shared";
import { useCanViewTopics } from "@/src/features/topics/topicsAccess";
import { useAgentLastRun } from "../hooks/useAgentLastRun";
import {
  AgentSummaryCardView,
  type AgentSummaryCardViewProps,
} from "./AgentSummaryCardView";
import { AgentTopicsSetup } from "./AgentTopicsSetup";

/** The card of a recorded agent: reads its last run and offers topic setup. */
export function AgentSummaryCard({
  projectId,
  range,
  ...card
}: Omit<AgentSummaryCardViewProps, "lastRun" | "topics"> & {
  projectId: string;
  range: AbsoluteTimeRange;
}) {
  const lastRun = useAgentLastRun(projectId, card.name, range);
  const canViewTopics = useCanViewTopics(projectId);
  if (!canViewTopics)
    return (
      <AgentSummaryCardView
        {...card}
        lastRun={lastRun}
        topics={{ kind: "link", href: "/project/" + projectId + "/topics" }}
      />
    );
  return (
    <AgentTopicsSetup projectId={projectId}>
      {(openSetup) => (
        <AgentSummaryCardView
          {...card}
          lastRun={lastRun}
          topics={{ kind: "setup", onSetup: openSetup }}
        />
      )}
    </AgentTopicsSetup>
  );
}
