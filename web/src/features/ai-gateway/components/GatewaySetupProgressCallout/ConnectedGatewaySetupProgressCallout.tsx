import { DismissController } from "@/src/components/DismissController";
import { GatewaySetupProgressCallout } from "@/src/features/ai-gateway/components/GatewaySetupProgressCallout/GatewaySetupProgressCallout";
import type { GatewaySetupCompletion } from "@/src/features/ai-gateway/fns/getGatewaySetupCompletion";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import { openGatewayOverviewSetup } from "@/src/features/ai-gateway/hooks/useGatewayOverviewSetupVisit";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";

export type ConnectedGatewaySetupProgressCalloutProps = {
  organizationId: string;
  userId: string;
  completion: GatewaySetupCompletion;
};

/** Dismissible per user and organization; the page renders it only while setup is in progress. */
export function ConnectedGatewaySetupProgressCallout({
  organizationId,
  userId,
  completion,
}: ConnectedGatewaySetupProgressCalloutProps) {
  const capture = usePostHogClientCapture();
  const progress = {
    orgId: organizationId,
    completedCount: completion.completedCount,
    totalCount: completion.totalCount,
  };

  return (
    <DismissController
      id={`ai-gateway-setup-progress:v1:${userId}:${organizationId}`}
      family="callouts"
      onDismiss={() => capture("ai_gateway:setup_callout_dismissed", progress)}
    >
      {({ onDismiss }) => (
        <div className="mb-4">
          <GatewaySetupProgressCallout
            completedCount={completion.completedCount}
            totalCount={completion.totalCount}
            nextStep={completion.nextStep}
            href={buildGatewayPagePath(organizationId)}
            onContinue={() => {
              capture("ai_gateway:setup_callout_continue_clicked", progress);
              openGatewayOverviewSetup(organizationId);
            }}
            onDismiss={onDismiss}
          />
        </div>
      )}
    </DismissController>
  );
}
