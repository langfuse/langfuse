import { ExpandableContentPeek } from "@/src/components/design-system/ExpandableContentPeek/ExpandableContentPeek";
import type { AgentSetupInstructions } from "@/src/features/ai-gateway/types/agentSetupInstructions";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { AgentSetupSteps } from "./AgentSetupSteps";
import { CopyForAgentButton } from "./CopyForAgentButton";

type AgentInstructionsPanelProps = {
  organizationId: string;
  instructions: AgentSetupInstructions;
  defaultExpanded?: boolean;
};

export function AgentInstructionsPanel({
  organizationId,
  instructions,
  defaultExpanded,
}: AgentInstructionsPanelProps) {
  const capture = usePostHogClientCapture();
  const agent = { orgId: organizationId, agentId: instructions.id };

  const handleCopyForAgent = () =>
    capture("ai_gateway:agent_setup_instructions_copied", {
      ...agent,
      source: "copy_for_agent",
    });

  const handleExpand = () =>
    capture("ai_gateway:agent_setup_instructions_viewed", {
      ...agent,
      hasProviderWarning: instructions.warning !== undefined,
    });

  const handleStepCopy = (stepNumber: number) =>
    capture("ai_gateway:agent_setup_instructions_copied", {
      ...agent,
      source: "step_code",
      stepNumber,
    });

  const handleStepDownload = (hasSecretKey: boolean) =>
    capture("ai_gateway:agent_setup_profile_downloaded", {
      ...agent,
      hasSecretKey,
    });

  return (
    <div className="flex flex-col items-start gap-3">
      <CopyForAgentButton
        instructions={instructions}
        onAfterCopy={handleCopyForAgent}
      />
      {/* Inactive tabs unmount, so switching tabs collapses the peek again. */}
      <div className="w-full">
        <ExpandableContentPeek
          expandLabel="Show all steps"
          defaultExpanded={defaultExpanded}
          onAfterExpand={handleExpand}
        >
          <AgentSetupSteps
            instructions={instructions}
            onAfterStepCopy={handleStepCopy}
            onAfterStepDownload={handleStepDownload}
          />
        </ExpandableContentPeek>
      </div>
    </div>
  );
}
