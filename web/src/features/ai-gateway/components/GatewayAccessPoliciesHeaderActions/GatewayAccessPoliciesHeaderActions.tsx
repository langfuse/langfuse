import { Plus } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { GatewayMcpAccessPolicyDialogController } from "@/src/features/ai-gateway/components/GatewayMcpAccessPolicyDialogController/GatewayMcpAccessPolicyDialogController";
import { GatewayModelAccessPolicyDialogController } from "@/src/features/ai-gateway/components/GatewayModelAccessPolicyDialogController/GatewayModelAccessPolicyDialogController";
import { GATEWAY_ACCESS_POLICY_MAX_PER_ORGANIZATION } from "@/src/features/ai-gateway/constants/gatewayAccessPolicies";
import { useGatewayMcpAccessPoliciesTableState } from "@/src/features/ai-gateway/hooks/useGatewayMcpAccessPoliciesTableState";
import { useGatewayModelAccessPoliciesTableState } from "@/src/features/ai-gateway/hooks/useGatewayModelAccessPoliciesTableState";

export type GatewayAccessPoliciesHeaderActionsProps = {
  organizationId: string;
  kind: "model" | "mcp";
};

/** "+ Add policy" header button shared by Model and MCP Access policies tabs. */
export function GatewayAccessPoliciesHeaderActions({
  organizationId,
  kind,
}: GatewayAccessPoliciesHeaderActionsProps) {
  if (kind === "mcp") {
    return <McpPoliciesHeaderAction organizationId={organizationId} />;
  }
  return <ModelPoliciesHeaderAction organizationId={organizationId} />;
}

function McpPoliciesHeaderAction({
  organizationId,
}: {
  organizationId: string;
}) {
  const { policies } = useGatewayMcpAccessPoliciesTableState(organizationId);
  const organizationCount = policies.data?.organizationCount ?? 0;
  const defaultPolicyId = policies.data?.defaultPolicyId ?? null;
  if (organizationCount >= GATEWAY_ACCESS_POLICY_MAX_PER_ORGANIZATION) {
    return <DisabledAddPolicyButton pluralLabel="MCP access policies" />;
  }
  return (
    <GatewayMcpAccessPolicyDialogController
      organizationId={organizationId}
      defaultPolicyId={defaultPolicyId}
    >
      {({ openDialog }) => (
        <Button
          icon={Plus}
          text="Add policy"
          onClick={() => openDialog({ mode: "create" })}
        />
      )}
    </GatewayMcpAccessPolicyDialogController>
  );
}

function ModelPoliciesHeaderAction({
  organizationId,
}: {
  organizationId: string;
}) {
  const { policies } = useGatewayModelAccessPoliciesTableState(organizationId);
  const organizationCount = policies.data?.organizationCount ?? 0;
  const defaultPolicyId = policies.data?.defaultPolicyId ?? null;
  if (organizationCount >= GATEWAY_ACCESS_POLICY_MAX_PER_ORGANIZATION) {
    return <DisabledAddPolicyButton pluralLabel="model access policies" />;
  }
  return (
    <GatewayModelAccessPolicyDialogController
      organizationId={organizationId}
      defaultPolicyId={defaultPolicyId}
    >
      {({ openDialog }) => (
        <Button
          icon={Plus}
          text="Add policy"
          onClick={() => openDialog({ mode: "create" })}
        />
      )}
    </GatewayModelAccessPolicyDialogController>
  );
}

function DisabledAddPolicyButton({ pluralLabel }: { pluralLabel: string }) {
  return (
    <DisabledActionTooltip
      label={`Organizations can have up to ${GATEWAY_ACCESS_POLICY_MAX_PER_ORGANIZATION} ${pluralLabel}.`}
    >
      <Button icon={Plus} text="Add policy" disabled />
    </DisabledActionTooltip>
  );
}
