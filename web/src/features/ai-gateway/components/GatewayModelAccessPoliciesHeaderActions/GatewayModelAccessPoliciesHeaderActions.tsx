import { Plus } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { GatewayModelAccessPolicyDialogController } from "@/src/features/ai-gateway/components/GatewayModelAccessPolicyDialogController/GatewayModelAccessPolicyDialogController";
import { GATEWAY_MODEL_ACCESS_POLICY_MAX_PER_ORGANIZATION } from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import { useGatewayModelAccessPoliciesTableState } from "@/src/features/ai-gateway/hooks/useGatewayModelAccessPoliciesTableState";

export type GatewayModelAccessPoliciesHeaderActionsProps = {
  organizationId: string;
};

/** "+ Add policy" button in the Connections & Models page header when Access policies tab is active. */
export function GatewayModelAccessPoliciesHeaderActions({
  organizationId,
}: GatewayModelAccessPoliciesHeaderActionsProps) {
  const { policies } = useGatewayModelAccessPoliciesTableState(organizationId);
  const organizationCount = policies.data?.organizationCount ?? 0;
  const defaultPolicyId = policies.data?.defaultPolicyId ?? null;
  const isAtLimit =
    organizationCount >= GATEWAY_MODEL_ACCESS_POLICY_MAX_PER_ORGANIZATION;

  if (isAtLimit) {
    return (
      <DisabledActionTooltip
        label={`Organizations can have up to ${GATEWAY_MODEL_ACCESS_POLICY_MAX_PER_ORGANIZATION} model access policies.`}
      >
        <Button icon={Plus} text="Add policy" disabled />
      </DisabledActionTooltip>
    );
  }

  return (
    <GatewayModelAccessPolicyDialogController
      organizationId={organizationId}
      defaultPolicyId={defaultPolicyId}
    >
      {({ openDialog }) => {
        const handleAddClick = () => openDialog({ mode: "create" });
        return (
          <Button icon={Plus} text="Add policy" onClick={handleAddClick} />
        );
      }}
    </GatewayModelAccessPolicyDialogController>
  );
}
