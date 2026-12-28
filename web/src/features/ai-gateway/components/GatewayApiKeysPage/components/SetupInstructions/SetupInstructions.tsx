import { Banner } from "@/src/components/design-system/Banner/Banner";
import { SetupInstructionsTabs } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/SetupInstructions/components/SetupInstructionsTabs/SetupInstructionsTabs";
import {
  type GatewaySecretKey,
  GatewaySecretKeyContext,
} from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/SetupInstructions/contexts/gatewaySecretKeyContext";
import { useAgentSetupInstructions } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/SetupInstructions/hooks/useAgentSetupInstructions";

type SetupInstructionsProps = {
  organizationId: string;
  apiKeyId?: string;
  defaultExpanded?: boolean;
  /** Fills the snippets with this key instead of the placeholder. */
  secretKey?: GatewaySecretKey;
};

export function SetupInstructions({
  organizationId,
  apiKeyId,
  defaultExpanded,
  secretKey,
}: SetupInstructionsProps) {
  const { instructions, isPending, isError } = useAgentSetupInstructions(
    organizationId,
    apiKeyId,
  );

  if (isPending) {
    return <div className="bg-skeleton h-48 w-full rounded-md" />;
  }
  if (isError || !instructions) {
    return (
      <Banner variant="error" title="Setup instructions could not be loaded">
        Your key works. Follow the docs to connect your tools.
      </Banner>
    );
  }

  return (
    <GatewaySecretKeyContext value={secretKey}>
      <SetupInstructionsTabs
        organizationId={organizationId}
        instructions={instructions}
        defaultExpanded={defaultExpanded}
      />
    </GatewaySecretKeyContext>
  );
}
