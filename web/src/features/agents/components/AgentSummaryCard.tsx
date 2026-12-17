import Link from "next/link";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { useCanViewTopics } from "@/src/features/topics/topicsAccess";
import { useAgentLastRun } from "../hooks/useAgentLastRun";
import {
  type AgentSummaryCardProps,
  AgentSummaryCardView,
} from "./AgentSummaryCardView";
import { AGENT_TOPICS_BOX, AgentTopicsInvite } from "./AgentTopicsInvite";
import { AgentTopicsSetup } from "./AgentTopicsSetup";

/** The card of a recorded agent: reads its last run and offers topic setup. */
export function AgentSummaryCard({
  projectId,
  range,
  ...card
}: AgentSummaryCardProps & { projectId: string; range: AbsoluteTimeRange }) {
  const lastRun = useAgentLastRun(projectId, card.name, range);
  const canViewTopics = useCanViewTopics(projectId);
  return (
    <AgentSummaryCardView
      {...card}
      lastRun={lastRun}
      topics={
        canViewTopics ? (
          <AgentTopicsSetup projectId={projectId}>
            {(openSetup) => (
              <button
                type="button"
                onClick={openSetup}
                className={
                  AGENT_TOPICS_BOX + " w-full cursor-pointer text-left"
                }
              >
                <AgentTopicsInvite />
              </button>
            )}
          </AgentTopicsSetup>
        ) : (
          <Link
            href={"/project/" + projectId + "/topics"}
            className={AGENT_TOPICS_BOX}
          >
            <AgentTopicsInvite />
          </Link>
        )
      }
    />
  );
}
