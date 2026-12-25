import { useState } from "react";
import { TimeRangePicker } from "@/src/components/date-picker";
import { PageHeaderControlsPortal } from "@/src/components/layouts/page-header-controls-slot";
import { GatewayAnalyticsDashboard } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/components/GatewayAnalyticsDashboard/GatewayAnalyticsDashboard";
import { GatewayAnalyticsMcpEmptyState } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/components/GatewayAnalyticsMcpEmptyState/GatewayAnalyticsMcpEmptyState";
import { GatewayAnalyticsLlmEmptyState } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/components/GatewayAnalyticsLlmEmptyState/GatewayAnalyticsLlmEmptyState";
import { GATEWAY_ANALYTICS_WIDGET_SIZE_CLASSES } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/constants/gatewayAnalyticsWidgetSizeClasses";
import { GATEWAY_ANALYTICS_WIDGETS } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/constants/gatewayAnalyticsWidgets";
import { GATEWAY_MCP_ANALYTICS_WIDGETS } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/constants/gatewayMcpAnalyticsWidgets";
import { useGatewayAnalyticsView } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useGatewayAnalyticsView";
import { useGatewayOverviewMcpServersQuery } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useGatewayOverviewMcpServersQuery";
import {
  GATEWAY_ANALYTICS_DOCS_URL,
  GATEWAY_FIRST_REQUEST_DOCS_URL,
  GATEWAY_MCP_DOCS_URL,
} from "@/src/features/ai-gateway/constants/gatewayDocsUrls";
import { CreateGatewayApiKeyDialogController } from "@/src/features/ai-gateway/components/CreateGatewayApiKeyDialogController/CreateGatewayApiKeyDialogController";
import { GatewayBudgetExceededBanner } from "@/src/features/ai-gateway/components/GatewayBudgetExceededBanner/GatewayBudgetExceededBanner";
import { ConnectedGatewayCreateFirstKeyPlaceholder } from "@/src/features/ai-gateway/components/GatewayCreateFirstKeyPlaceholder/ConnectedGatewayCreateFirstKeyPlaceholder";
import { GatewayMcpServerDialogController } from "@/src/features/ai-gateway/components/GatewayMcpServerDialogController/GatewayMcpServerDialogController";
import { ConnectedGatewayNotSetUpNotice } from "@/src/features/ai-gateway/components/GatewayNotSetUpNotice/ConnectedGatewayNotSetUpNotice";
import { ProviderDialogController } from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/ProviderDialogController";
import { Button } from "@/src/components/design-system/Button/Button";
import { GatewayTrafficDiagram } from "@/src/features/ai-gateway/components/GatewayPlaceholder/GatewayTrafficDiagram";
import { GatewayPlaceholder } from "@/src/features/ai-gateway/components/GatewayPlaceholder/GatewayPlaceholder";
import { useGatewayExceededBudgetStatus } from "@/src/features/ai-gateway/hooks/useGatewayExceededBudgetStatus";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import type { TimeRange } from "@/src/utils/date-range-utils";
import { cn } from "@/src/utils/tailwind";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { GATEWAY_ANALYTICS_TIME_RANGE_PRESETS } from "@/src/features/ai-gateway/constants/gatewayAnalyticsTimeRangePresets";
import {
  GATEWAY_OVERVIEW_TABS,
  type GatewayOverviewTab,
} from "@/src/features/ai-gateway/constants/gatewayOverviewTabs";
import { useGatewayOverviewTab } from "@/src/features/ai-gateway/hooks/useGatewayOverviewTab";

/**
 * Managers see all gateway usage; members see only their own, which the
 * server enforces. The settings route sends managers to Setup until ingestion
 * is configured.
 */
export function GatewayAnalyticsPage({
  organizationId,
}: {
  organizationId: string;
}) {
  const { canManageGateway } = useGatewaySettingsAccess(organizationId);
  // The dialogs sit above the view switch, so they stay open when the view changes.
  return (
    <CreateGatewayApiKeyDialogController organizationId={organizationId}>
      {({ openDialog }) =>
        canManageGateway ? (
          <ManagedGatewayAnalyticsContent
            organizationId={organizationId}
            onCreateKey={openDialog}
          />
        ) : (
          <GatewayAnalyticsContent
            organizationId={organizationId}
            onCreateKey={openDialog}
          />
        )
      }
    </CreateGatewayApiKeyDialogController>
  );
}

/** Adds the dialogs only managers can use. */
function ManagedGatewayAnalyticsContent({
  organizationId,
  onCreateKey,
}: {
  organizationId: string;
  onCreateKey: () => void;
}) {
  const mcpServersQuery = useGatewayOverviewMcpServersQuery(organizationId);

  return (
    <ProviderDialogController
      organizationId={organizationId}
      surface="overview"
    >
      {({ openAddDialog }) => (
        <GatewayMcpServerDialogController
          organizationId={organizationId}
          gatewayBaseUrl={mcpServersQuery.data?.gatewayBaseUrl}
        >
          {({ openDialog }) => (
            <GatewayAnalyticsContent
              organizationId={organizationId}
              onCreateKey={onCreateKey}
              onAddConnection={openAddDialog}
              onAddMcpServer={openDialog}
            />
          )}
        </GatewayMcpServerDialogController>
      )}
    </ProviderDialogController>
  );
}

function GatewayAnalyticsContent({
  organizationId,
  onCreateKey,
  onAddConnection,
  onAddMcpServer,
}: {
  organizationId: string;
  onCreateKey: () => void;
  /** Only managers can add connections. */
  onAddConnection?: () => void;
  /** Only managers can add MCP servers. */
  onAddMcpServer?: () => void;
}) {
  const { canManageGateway, showMcp } =
    useGatewaySettingsAccess(organizationId);
  const activeTab = useGatewayOverviewTab(showMcp);
  const exceededBudget = useGatewayExceededBudgetStatus(organizationId);
  const view = useGatewayAnalyticsView(organizationId);
  const [timeRange, setTimeRange] = useState<TimeRange>({
    range: "last30Days",
  });

  if (view === "notSetUp") return <ConnectedGatewayNotSetUpNotice />;
  if (view === "notRecorded") {
    return <AnalyticsNotRecorded canManageGateway={canManageGateway} />;
  }
  const exceededBanner = exceededBudget ? (
    <GatewayBudgetExceededBanner
      organizationId={organizationId}
      page="overview"
      canManageGateway={exceededBudget.canManageGateway}
      exceeded={exceededBudget.exceeded}
    />
  ) : null;

  if (view === "noConnections") {
    return (
      <div className="flex flex-col gap-4">
        {exceededBanner}
        <NoConnectionsPlaceholder onAddConnection={onAddConnection} />
      </div>
    );
  }

  if (view === "noMcpServers") {
    return (
      <div className="flex flex-col gap-4">
        {exceededBanner}
        <NoMcpServersPlaceholder
          organizationId={organizationId}
          onAddMcpServer={onAddMcpServer}
        />
      </div>
    );
  }

  if (view === "noKeys") {
    return (
      <div className="flex flex-col gap-4">
        {exceededBanner}
        <EmptyKeysPlaceholder
          activeTab={activeTab}
          canManageGateway={canManageGateway}
          organizationId={organizationId}
          onCreateKey={onCreateKey}
        />
      </div>
    );
  }
  return (
    <>
      {/* Rendered while the setup status loads too, so the header controls do not pop in. */}
      <PageHeaderControlsPortal>
        <TimeRangePicker
          timeRange={timeRange}
          onTimeRangeChange={setTimeRange}
          timeRangePresets={GATEWAY_ANALYTICS_TIME_RANGE_PRESETS}
          className="my-0 max-w-full overflow-x-auto"
          triggerClassName="px-2"
        />
      </PageHeaderControlsPortal>
      <div className="flex flex-col gap-4">
        {exceededBanner}
        {view === "loading" ? (
          <AnalyticsSkeleton activeTab={activeTab} />
        ) : (
          <GatewayAnalyticsDashboard
            organizationId={organizationId}
            timeRange={timeRange}
            canManageGateway={canManageGateway}
            activeTab={activeTab}
          />
        )}
      </div>
    </>
  );
}

function NoConnectionsPlaceholder({
  onAddConnection,
}: {
  onAddConnection?: () => void;
}) {
  if (!onAddConnection) {
    return (
      <GatewayAnalyticsLlmEmptyState
        variant="noConnectionsReadOnly"
        docsHref={GATEWAY_FIRST_REQUEST_DOCS_URL}
      />
    );
  }

  return (
    <GatewayAnalyticsLlmEmptyState
      variant="noConnections"
      onAddConnection={onAddConnection}
      docsHref={GATEWAY_FIRST_REQUEST_DOCS_URL}
    />
  );
}

function NoMcpServersPlaceholder({
  organizationId,
  onAddMcpServer,
}: {
  organizationId: string;
  onAddMcpServer?: () => void;
}) {
  if (!onAddMcpServer) {
    return (
      <GatewayAnalyticsMcpEmptyState
        variant="noMcpServersReadOnly"
        mcpGatewayHref={buildGatewayPagePath(
          organizationId,
          GATEWAY_PAGE_SLUGS.mcp,
        )}
        docsHref={GATEWAY_MCP_DOCS_URL}
      />
    );
  }

  return (
    <GatewayAnalyticsMcpEmptyState
      variant="noMcpServers"
      onAddServer={onAddMcpServer}
      docsHref={GATEWAY_MCP_DOCS_URL}
    />
  );
}

function EmptyKeysPlaceholder({
  activeTab,
  canManageGateway,
  organizationId,
  onCreateKey,
}: {
  activeTab: GatewayOverviewTab;
  canManageGateway: boolean;
  organizationId: string;
  onCreateKey: () => void;
}) {
  if (activeTab === GATEWAY_OVERVIEW_TABS.mcp) {
    return (
      <GatewayAnalyticsMcpEmptyState
        variant={canManageGateway ? "noKeys" : "createFirstKey"}
        onCreateKey={onCreateKey}
        docsHref={GATEWAY_MCP_DOCS_URL}
      />
    );
  }

  if (canManageGateway) {
    return (
      <GatewayAnalyticsLlmEmptyState
        variant="noKeys"
        onCreateKey={onCreateKey}
        docsHref={GATEWAY_FIRST_REQUEST_DOCS_URL}
      />
    );
  }

  return (
    <ConnectedGatewayCreateFirstKeyPlaceholder
      organizationId={organizationId}
      onCreateKey={onCreateKey}
    />
  );
}

function AnalyticsNotRecorded({
  canManageGateway,
}: {
  canManageGateway: boolean;
}) {
  return (
    <GatewayPlaceholder.Frame
      title="Gateway requests aren’t recorded"
      description={
        canManageGateway
          ? "Analytics are built from the traces the gateway writes to its ingestion project. Turn on usage or full ingestion with the Ingestion button at the top right to see cost and usage here."
          : "Ask your organization admin to turn on usage or full ingestion for the AI Gateway to see your cost and usage here."
      }
    >
      <Button
        variant="outline"
        text="How gateway analytics work"
        href={GATEWAY_ANALYTICS_DOCS_URL}
      />
      <GatewayTrafficDiagram />
    </GatewayPlaceholder.Frame>
  );
}

/** Mirrors the active tab's widget grid so nothing moves when it loads. */
function AnalyticsSkeleton({ activeTab }: { activeTab: GatewayOverviewTab }) {
  const widgets =
    activeTab === GATEWAY_OVERVIEW_TABS.mcp
      ? GATEWAY_MCP_ANALYTICS_WIDGETS
      : GATEWAY_ANALYTICS_WIDGETS;
  return (
    <div
      className="flex flex-col gap-4"
      data-testid="gateway-analytics-loading"
    >
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-6">
        {widgets.map((widget) => (
          <div
            key={widget.id}
            className={cn(
              "bg-skeleton rounded-lg",
              GATEWAY_ANALYTICS_WIDGET_SIZE_CLASSES[widget.size],
            )}
          />
        ))}
      </div>
    </div>
  );
}
