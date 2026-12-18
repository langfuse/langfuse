import { useMemo, useState } from "react";

import { TimeRangePicker } from "@/src/components/date-picker";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { PageHeaderControlsPortal } from "@/src/components/layouts/page-header-controls-slot";
import { GatewayMcpServerDialogController } from "@/src/features/ai-gateway/components/GatewayMcpServerDialogController/GatewayMcpServerDialogController";
import { ConnectedGatewayNotSetUpNotice } from "@/src/features/ai-gateway/components/GatewayNotSetUpNotice/ConnectedGatewayNotSetUpNotice";
import { GATEWAY_ANALYTICS_TIME_RANGE_PRESETS } from "@/src/features/ai-gateway/constants/gatewayAnalyticsTimeRangePresets";
import { GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { GATEWAY_MCP_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import type { GatewayTimeSeriesInterval } from "@/src/features/ai-gateway/constants/gatewayTimeSeriesIntervals";
import { buildGatewayMcpVirtualServerNewPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpVirtualServerNewPath";
import { useGatewayMcpPageTab } from "@/src/features/ai-gateway/hooks/useGatewayMcpPageTab";
import { useGatewayMcpServersTableState } from "@/src/features/ai-gateway/hooks/useGatewayMcpServersTableState";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import {
  toAbsoluteTimeRange,
  type TimeRange,
} from "@/src/utils/date-range-utils";
import { GatewayMcpAccessPoliciesTab } from "./components/GatewayMcpAccessPoliciesTab/GatewayMcpAccessPoliciesTab";
import { GatewayMcpCallsChart } from "./components/GatewayMcpCallsChart/GatewayMcpCallsChart";
import { GatewayMcpServersEmptyState } from "./components/GatewayMcpServersEmptyState/GatewayMcpServersEmptyState";
import { ConnectedGatewayMcpServersTable } from "./components/GatewayMcpServersTable/ConnectedGatewayMcpServersTable";
import { GatewayMcpVirtualServersEmptyState } from "./components/GatewayMcpVirtualServersEmptyState/GatewayMcpVirtualServersEmptyState";
import { ConnectedGatewayMcpVirtualServersTable } from "./components/GatewayMcpVirtualServersTable/ConnectedGatewayMcpVirtualServersTable";

export type GatewayMcpPageProps = {
  organizationId: string;
};

/**
 * MCP Gateway list page with Calls time-series chart above a multi-select table
 * on the Servers and Virtual servers tabs, plus the Access policies tab.
 * Organization OWNER and ADMIN manage servers; members and AI_GATEWAY users
 * view servers and open Connect instructions.
 */
export function GatewayMcpPage({ organizationId }: GatewayMcpPageProps) {
  const {
    canManageGateway,
    showApiKeys,
    isIngestionConfigured,
    isRecording,
    isSetupStatusPending,
  } = useGatewaySettingsAccess(organizationId);
  const activeTab = useGatewayMcpPageTab();
  const isVirtualTab = activeTab === GATEWAY_MCP_TABS.virtualServers;
  const table = useGatewayMcpServersTableState(
    organizationId,
    isVirtualTab ? "VIRTUAL" : "REMOTE",
  );
  const [interval, setInterval] = useState<GatewayTimeSeriesInterval>("day");
  const [timeRange, setTimeRange] = useState<TimeRange>({
    range: "last30Days",
  });
  const absoluteTimeRange = useMemo(
    () => toAbsoluteTimeRange(timeRange),
    [timeRange],
  );

  if (isSetupStatusPending) return <McpPageSkeleton />;

  if (!canManageGateway && isIngestionConfigured === false) {
    return <ConnectedGatewayNotSetUpNotice />;
  }

  if (activeTab === GATEWAY_MCP_TABS.policies && canManageGateway) {
    return <GatewayMcpAccessPoliciesTab organizationId={organizationId} />;
  }

  if (table.servers.isPending) return <McpPageSkeleton />;

  if (table.servers.data?.typeCount === 0) {
    if (isVirtualTab) {
      if (!canManageGateway) {
        return <GatewayMcpVirtualServersEmptyState mode="readOnly" />;
      }
      return (
        <GatewayMcpVirtualServersEmptyState
          mode="manage"
          createHref={buildGatewayMcpVirtualServerNewPath(organizationId)}
        />
      );
    }

    if (!canManageGateway) {
      return <GatewayMcpServersEmptyState mode="readOnly" />;
    }

    return (
      <GatewayMcpServerDialogController
        organizationId={organizationId}
        gatewayBaseUrl={table.servers.data.gatewayBaseUrl}
      >
        {({ openDialog, openTemplateDialog }) => (
          <GatewayMcpServersEmptyState
            mode="manage"
            onAddServer={openDialog}
            onSelectTemplate={openTemplateDialog}
          />
        )}
      </GatewayMcpServerDialogController>
    );
  }

  const canQueryAnalytics = isRecording === true && absoluteTimeRange !== null;
  const isAtServerLimit =
    canManageGateway &&
    (table.servers.data?.organizationCount ?? 0) >=
      GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION;
  const notRecordingMessage = canManageGateway
    ? "MCP call counts come from the traces the gateway writes to its ingestion project. Turn on usage or full ingestion on the Overview page to see counts here."
    : "Ask your organization admin to turn on usage or full ingestion for the AI Gateway to see MCP call counts here.";

  return (
    <>
      <PageHeaderControlsPortal>
        <TimeRangePicker
          timeRange={timeRange}
          onTimeRangeChange={setTimeRange}
          timeRangePresets={GATEWAY_ANALYTICS_TIME_RANGE_PRESETS}
          className="my-0 max-w-full overflow-x-auto"
          triggerClassName="px-2"
        />
      </PageHeaderControlsPortal>
      <div className="flex h-full min-h-0 flex-col gap-2">
        {isAtServerLimit ? (
          <Banner
            variant="info"
            title={`You’ve reached the limit of ${GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION} MCP servers`}
          >
            Organizations can have up to{" "}
            {GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION} MCP servers configured.
            Delete an existing server to add another.
          </Banner>
        ) : null}
        {isRecording === false ? (
          <Banner title="Gateway requests aren’t recorded">
            {notRecordingMessage}
          </Banner>
        ) : null}
        {isRecording === undefined ? (
          <div className="bg-skeleton h-96 shrink-0 rounded-lg" />
        ) : null}
        {canQueryAnalytics ? (
          <GatewayMcpCallsChart
            organizationId={organizationId}
            timeRange={absoluteTimeRange}
            interval={interval}
            onIntervalChange={setInterval}
            table={table}
          />
        ) : null}
        <div className="flex min-h-64 flex-1 flex-col">
          {isVirtualTab ? (
            <ConnectedGatewayMcpVirtualServersTable
              organizationId={organizationId}
              canManage={canManageGateway}
              canConnect={showApiKeys}
              table={table}
            />
          ) : (
            <ConnectedGatewayMcpServersTable
              organizationId={organizationId}
              canManage={canManageGateway}
              canConnect={showApiKeys}
              table={table}
            />
          )}
        </div>
      </div>
    </>
  );
}

function McpPageSkeleton() {
  return (
    <div className="flex flex-col gap-2">
      <div className="bg-skeleton h-96 rounded-lg" />
      <div className="bg-skeleton h-48 rounded-lg" />
    </div>
  );
}
