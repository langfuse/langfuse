import { Plus } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { GatewayRateLimitDialogController } from "@/src/features/ai-gateway/components/GatewayRateLimitDialogController/GatewayRateLimitDialogController";
import { GATEWAY_RATE_LIMIT_MAX_PER_ORGANIZATION } from "@/src/features/ai-gateway/constants/gatewayRateLimits";
import { useGatewayRateLimitsTableState } from "@/src/features/ai-gateway/hooks/useGatewayRateLimitsTableState";

export type GatewayRateLimitsHeaderActionsProps = {
  organizationId: string;
};

/** "+ Add rate limit" button in the Connections & Models page header when Rate limits tab is active. */
export function GatewayRateLimitsHeaderActions({
  organizationId,
}: GatewayRateLimitsHeaderActionsProps) {
  const { rateLimits } = useGatewayRateLimitsTableState(organizationId);
  const organizationCount = rateLimits.data?.organizationCount ?? 0;
  const isAtLimit =
    organizationCount >= GATEWAY_RATE_LIMIT_MAX_PER_ORGANIZATION;

  if (isAtLimit) {
    return (
      <DisabledActionTooltip
        label={`Organizations can have up to ${GATEWAY_RATE_LIMIT_MAX_PER_ORGANIZATION} rate limits.`}
      >
        <Button icon={Plus} text="Add rate limit" disabled />
      </DisabledActionTooltip>
    );
  }

  return (
    <GatewayRateLimitDialogController organizationId={organizationId}>
      {({ openDialog }) => {
        const handleAddClick = () => openDialog({ mode: "create" });
        return (
          <Button icon={Plus} text="Add rate limit" onClick={handleAddClick} />
        );
      }}
    </GatewayRateLimitDialogController>
  );
}
