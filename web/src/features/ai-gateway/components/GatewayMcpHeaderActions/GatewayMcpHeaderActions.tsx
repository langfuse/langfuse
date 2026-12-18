import { Plus } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { GatewayMcpServerDialogController } from "@/src/features/ai-gateway/components/GatewayMcpServerDialogController/GatewayMcpServerDialogController";
import { GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import {
  GATEWAY_MCP_TABS,
  type GatewayMcpTab,
} from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayMcpVirtualServerNewPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpVirtualServerNewPath";
import { useGatewayMcpServersTableState } from "@/src/features/ai-gateway/hooks/useGatewayMcpServersTableState";

export type GatewayMcpHeaderActionsProps = {
  organizationId: string;
  tab?: Extract<GatewayMcpTab, "servers" | "virtual-servers">;
};

/** Header CTA button on the MCP Gateway page ("+ Add MCP server" or "+ Create virtual server"), for org admins only. */
export function GatewayMcpHeaderActions({
  organizationId,
  tab = GATEWAY_MCP_TABS.servers,
}: GatewayMcpHeaderActionsProps) {
  const isVirtual = tab === GATEWAY_MCP_TABS.virtualServers;
  const { servers } = useGatewayMcpServersTableState(
    organizationId,
    isVirtual ? "VIRTUAL" : "REMOTE",
  );
  const isAtLimit =
    (servers.data?.organizationCount ?? 0) >=
    GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION;
  const buttonLabel = isVirtual ? "Create virtual server" : "Add MCP server";

  if (isAtLimit) {
    return (
      <DisabledActionTooltip
        label={`Organizations can have up to ${GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION} MCP servers. Delete an existing server to add another.`}
      >
        <Button icon={Plus} text={buttonLabel} disabled />
      </DisabledActionTooltip>
    );
  }

  if (isVirtual) {
    return (
      <Button
        icon={Plus}
        text={buttonLabel}
        href={buildGatewayMcpVirtualServerNewPath(organizationId)}
      />
    );
  }

  return (
    <GatewayMcpServerDialogController
      organizationId={organizationId}
      gatewayBaseUrl={servers.data?.gatewayBaseUrl}
    >
      {({ openDialog }) => (
        <Button icon={Plus} text={buttonLabel} onClick={openDialog} />
      )}
    </GatewayMcpServerDialogController>
  );
}
