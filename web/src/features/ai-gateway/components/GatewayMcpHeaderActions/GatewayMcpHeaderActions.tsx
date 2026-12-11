import { Plus } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { GatewayMcpServerDialogController } from "@/src/features/ai-gateway/components/GatewayMcpServerDialogController/GatewayMcpServerDialogController";
import { GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { useGatewayMcpServersTableState } from "@/src/features/ai-gateway/hooks/useGatewayMcpServersTableState";

export type GatewayMcpHeaderActionsProps = {
  organizationId: string;
};

/** "+ Add MCP server" button in the MCP Gateway page header, for org admins only. */
export function GatewayMcpHeaderActions({
  organizationId,
}: GatewayMcpHeaderActionsProps) {
  const { servers } = useGatewayMcpServersTableState(organizationId);
  const isAtLimit =
    (servers.data?.organizationCount ?? 0) >=
    GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION;

  if (isAtLimit) {
    return (
      <DisabledActionTooltip
        label={`Organizations can have up to ${GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION} MCP servers. Delete an existing server to add another.`}
      >
        <Button icon={Plus} text="Add MCP server" disabled />
      </DisabledActionTooltip>
    );
  }

  return (
    <GatewayMcpServerDialogController
      organizationId={organizationId}
      gatewayBaseUrl={servers.data?.gatewayBaseUrl}
    >
      {({ openDialog }) => (
        <Button icon={Plus} text="Add MCP server" onClick={openDialog} />
      )}
    </GatewayMcpServerDialogController>
  );
}
