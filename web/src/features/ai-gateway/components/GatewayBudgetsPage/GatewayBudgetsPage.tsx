import { useMemo, useState } from "react";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { TimeRangePicker } from "@/src/components/date-picker";
import { PageHeaderControlsPortal } from "@/src/components/layouts/page-header-controls-slot";
import { useGatewayAnalyticsFetchQuery } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useGatewayAnalyticsFetchQuery";
import { GatewayBudgetExceededBanner } from "@/src/features/ai-gateway/components/GatewayBudgetExceededBanner/GatewayBudgetExceededBanner";
import { ConnectedGatewayNotSetUpNotice } from "@/src/features/ai-gateway/components/GatewayNotSetUpNotice/ConnectedGatewayNotSetUpNotice";
import type { GatewaySpendInterval } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/constants/gatewaySpendIntervals";
import { GatewayBudgetsTabContent } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/components/GatewayBudgetsTabContent/GatewayBudgetsTabContent";
import { useGatewayBudgetsTab } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/hooks/useGatewayBudgetsTab";
import { useGatewayGroupSpendFetchQuery } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/hooks/useGatewayGroupSpendFetchQuery";
import { GATEWAY_ANALYTICS_TIME_RANGE_PRESETS } from "@/src/features/ai-gateway/constants/gatewayAnalyticsTimeRangePresets";
import { useGatewayExceededBudgetStatus } from "@/src/features/ai-gateway/hooks/useGatewayExceededBudgetStatus";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import {
  toAbsoluteTimeRange,
  type TimeRange,
} from "@/src/utils/date-range-utils";

type GatewayBudgetsPageProps = {
  organizationId: string;
};

/**
 * Spend over time for the whole gateway, or broken down by the keys or users
 * selected in the table. Managers see all usage; everyone else
 * only their own, which the server enforces. Managers are redirected to Setup
 * until ingestion is configured.
 */
export function GatewayBudgetsPage({
  organizationId,
}: GatewayBudgetsPageProps) {
  const { canManageGateway, isIngestionConfigured, isRecording } =
    useGatewaySettingsAccess(organizationId);
  const exceededBudget = useGatewayExceededBudgetStatus(organizationId);
  const fetchQuery = useGatewayAnalyticsFetchQuery(organizationId);
  const groupFetchQuery = useGatewayGroupSpendFetchQuery(organizationId);
  const tab = useGatewayBudgetsTab(canManageGateway);
  const [spendInterval, setSpendInterval] =
    useState<GatewaySpendInterval>("day");
  const [timeRange, setTimeRange] = useState<TimeRange>({
    range: "last30Days",
  });
  const absoluteTimeRange = useMemo(
    () => toAbsoluteTimeRange(timeRange),
    [timeRange],
  );
  if (!canManageGateway && isIngestionConfigured === false) {
    return <ConnectedGatewayNotSetUpNotice />;
  }

  const canQueryAnalytics = isRecording === true && absoluteTimeRange !== null;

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
        {isRecording === false && (
          <Banner title="Gateway requests aren’t recorded">
            {canManageGateway
              ? "Spend is built from the traces the gateway writes to its ingestion project. Turn on usage or full ingestion on the Overview page to see spend here."
              : "Ask your organization admin to turn on usage or full ingestion for the AI Gateway to see your spend here."}
          </Banner>
        )}
        {exceededBudget ? (
          <GatewayBudgetExceededBanner
            organizationId={organizationId}
            page="budgets"
            canManageGateway={exceededBudget.canManageGateway}
            exceeded={exceededBudget.exceeded}
          />
        ) : null}
        {isRecording === undefined && (
          <div className="bg-skeleton h-80 shrink-0 rounded-lg" />
        )}
        <GatewayBudgetsTabContent
          key={tab}
          organizationId={organizationId}
          tab={tab}
          chart={
            canQueryAnalytics
              ? {
                  fetchQuery,
                  groupFetchQuery,
                  timeRange: absoluteTimeRange,
                  interval: spendInterval,
                  onIntervalChange: setSpendInterval,
                }
              : null
          }
        />
      </div>
    </>
  );
}
