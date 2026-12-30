import { addHours, startOfHour, subMonths } from "date-fns";

import { GATEWAY_USAGE_EXISTS_QUERY } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/constants/gatewayAnalyticsWidgets";
import { GATEWAY_MCP_USAGE_EXISTS_QUERY } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/constants/gatewayMcpAnalyticsWidgets";
import { buildGatewayAnalyticsQuery } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/fns/buildGatewayAnalyticsQuery";
import {
  GATEWAY_OVERVIEW_TABS,
  type GatewayOverviewTab,
} from "@/src/features/ai-gateway/constants/gatewayOverviewTabs";
import { api } from "@/src/utils/api";

/**
 * Whether the viewer has gateway usage within the last month, e.g. from keys or
 * MCP servers that were since deleted. The count cannot stop at the first row,
 * so the range stays short: it scans the ingestion project's metadata for every
 * keyless or serverless viewer who opens Overview.
 * Undefined until loaded or while disabled, and false when the check fails.
 * The range is rounded to the hour so every caller shares one query.
 */
export function useHasGatewayUsageHistory({
  organizationId,
  tab,
  enabled,
}: {
  organizationId: string;
  tab: GatewayOverviewTab;
  enabled: boolean;
}): boolean | undefined {
  const to = addHours(startOfHour(new Date()), 1);
  const existsWidget =
    tab === GATEWAY_OVERVIEW_TABS.mcp
      ? GATEWAY_MCP_USAGE_EXISTS_QUERY
      : GATEWAY_USAGE_EXISTS_QUERY;
  const query = buildGatewayAnalyticsQuery(
    existsWidget,
    { from: subMonths(to, 1), to },
    [],
  );
  const result = api.aiGateway.executeAnalyticsQuery.useQuery(
    { orgId: organizationId, query },
    {
      enabled,
      trpc: { context: { skipBatch: true } },
      meta: { silentAllErrors: true },
    },
  );

  if (!enabled) return undefined;
  if (result.isError) return false;
  if (!result.data) return undefined;
  return result.data.some((row) => Number(row.count_count ?? 0) > 0);
}
