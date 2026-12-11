import { Banner } from "@/src/components/design-system/Banner/Banner";
import { GatewayMcpServerDialogController } from "@/src/features/ai-gateway/components/GatewayMcpServerDialogController/GatewayMcpServerDialogController";
import { ConnectedGatewayNotSetUpNotice } from "@/src/features/ai-gateway/components/GatewayNotSetUpNotice/ConnectedGatewayNotSetUpNotice";
import { GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { GATEWAY_MCP_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { useGatewayMcpPageTab } from "@/src/features/ai-gateway/hooks/useGatewayMcpPageTab";
import { useGatewayMcpServersTableState } from "@/src/features/ai-gateway/hooks/useGatewayMcpServersTableState";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { GatewayMcpServersEmptyState } from "./components/GatewayMcpServersEmptyState/GatewayMcpServersEmptyState";
import { ConnectedGatewayMcpServersTable } from "./components/GatewayMcpServersTable/ConnectedGatewayMcpServersTable";
import { GatewayMcpVirtualServersEmptyState } from "./components/GatewayMcpVirtualServersEmptyState/GatewayMcpVirtualServersEmptyState";

export type GatewayMcpPageProps = {
  organizationId: string;
};

/**
 * MCP Gateway list page with Servers and Virtual servers tabs. Organization
 * OWNER and ADMIN manage servers; members and AI_GATEWAY users view servers
 * and open Connect instructions.
 */
export function GatewayMcpPage({ organizationId }: GatewayMcpPageProps) {
  const { canManageGateway, isIngestionConfigured, isSetupStatusPending } =
    useGatewaySettingsAccess(organizationId);
  const activeTab = useGatewayMcpPageTab();
  const table = useGatewayMcpServersTableState(organizationId);

  if (isSetupStatusPending) return <McpPageSkeleton />;

  if (!canManageGateway && isIngestionConfigured === false) {
    return <ConnectedGatewayNotSetUpNotice />;
  }

  if (activeTab === GATEWAY_MCP_TABS.virtualServers) {
    return <GatewayMcpVirtualServersEmptyState />;
  }

  if (table.servers.isPending) return <McpPageSkeleton />;

  if (table.servers.data?.organizationCount === 0) {
    if (!canManageGateway) {
      return <GatewayMcpServersEmptyState mode="readOnly" />;
    }

    return (
      <GatewayMcpServerDialogController
        organizationId={organizationId}
        gatewayBaseUrl={table.servers.data.gatewayBaseUrl}
      >
        {({ openDialog }) => (
          <GatewayMcpServersEmptyState mode="manage" onAddServer={openDialog} />
        )}
      </GatewayMcpServerDialogController>
    );
  }

  const isAtServerLimit =
    canManageGateway &&
    (table.servers.data?.organizationCount ?? 0) >=
      GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      {isAtServerLimit ? (
        <Banner
          variant="info"
          title={`You’ve reached the limit of ${GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION} MCP servers`}
        >
          Organizations can have up to {GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION}{" "}
          MCP servers configured. Delete an existing server to add another.
        </Banner>
      ) : null}
      <div className="flex min-h-64 flex-1 flex-col">
        <ConnectedGatewayMcpServersTable
          organizationId={organizationId}
          canManage={canManageGateway}
          table={table}
        />
      </div>
    </div>
  );
}

function McpPageSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <div className="bg-skeleton h-9 w-72 rounded-md" />
      <div className="bg-skeleton h-64 rounded-lg" />
    </div>
  );
}
