import { Plus } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { GatewayVirtualModelDialogController } from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/GatewayVirtualModelDialogController";
import { GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { useGatewayVirtualModelsTableState } from "@/src/features/ai-gateway/hooks/useGatewayVirtualModelsTableState";

export type GatewayVirtualModelsHeaderActionsProps = {
  organizationId: string;
};

/** "+ Add virtual model" button in the Connections & Models page header when Virtual models tab is active. */
export function GatewayVirtualModelsHeaderActions({
  organizationId,
}: GatewayVirtualModelsHeaderActionsProps) {
  const { virtualModels } = useGatewayVirtualModelsTableState(organizationId);
  const totalCount = virtualModels.data?.totalCount ?? 0;
  const isAtLimit = totalCount >= GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION;

  if (isAtLimit) {
    return (
      <DisabledActionTooltip
        label={`Organizations can have up to ${GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION} virtual models.`}
      >
        <Button icon={Plus} text="Add virtual model" disabled />
      </DisabledActionTooltip>
    );
  }

  return (
    <GatewayVirtualModelDialogController organizationId={organizationId}>
      {({ openDialog }) => (
        <Button
          icon={Plus}
          text="Add virtual model"
          onClick={() => openDialog({ mode: "create" })}
        />
      )}
    </GatewayVirtualModelDialogController>
  );
}
