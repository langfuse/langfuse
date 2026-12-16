import { Plus } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { GatewayMcpAccessPolicyDialogController } from "@/src/features/ai-gateway/components/GatewayMcpAccessPolicyDialogController/GatewayMcpAccessPolicyDialogController";
import { GATEWAY_MCP_ACCESS_POLICY_MAX_PER_ORGANIZATION } from "@/src/features/ai-gateway/constants/gatewayMcpAccessPolicies";
import { useGatewayMcpAccessPoliciesTableState } from "@/src/features/ai-gateway/hooks/useGatewayMcpAccessPoliciesTableState";

export type GatewayMcpAccessPoliciesHeaderActionsProps = {
  organizationId: string;
};

/** "+ Add policy" button in the MCP Gateway page header when Access policies tab is active. */
export function GatewayMcpAccessPoliciesHeaderActions({
  organizationId,
}: GatewayMcpAccessPoliciesHeaderActionsProps) {
  const { policies } = useGatewayMcpAccessPoliciesTableState(organizationId);
  const organizationCount = policies.data?.organizationCount ?? 0;
  const defaultPolicyId = policies.data?.defaultPolicyId ?? null;
  const isAtLimit =
    organizationCount >= GATEWAY_MCP_ACCESS_POLICY_MAX_PER_ORGANIZATION;

  if (isAtLimit) {
    return (
      <DisabledActionTooltip
        label={`Organizations can have up to ${GATEWAY_MCP_ACCESS_POLICY_MAX_PER_ORGANIZATION} MCP access policies.`}
      >
        <Button icon={Plus} text="Add policy" disabled />
      </DisabledActionTooltip>
    );
  }

  return (
    <GatewayMcpAccessPolicyDialogController
      organizationId={organizationId}
      defaultPolicyId={defaultPolicyId}
    >
      {({ openDialog }) => {
        const handleAddClick = () => openDialog({ mode: "create" });
        return (
          <Button icon={Plus} text="Add policy" onClick={handleAddClick} />
        );
      }}
    </GatewayMcpAccessPolicyDialogController>
  );
}
