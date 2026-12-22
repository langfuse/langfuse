import type { ParsedUrlQuery } from "querystring";

import type { PageTabsProps } from "@/src/components/layouts/PageTabs";
import {
  GATEWAY_OVERVIEW_TABS,
  type GatewayOverviewTab,
} from "@/src/features/ai-gateway/constants/gatewayOverviewTabs";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";

const FILTER_QUERY_KEYS = ["groups", "users", "gatewayKeys"] as const;

export function buildGatewayOverviewTabs(
  organizationId: string,
  activeTab: GatewayOverviewTab,
): PageTabsProps {
  const href = buildGatewayPagePath(
    organizationId,
    GATEWAY_PAGE_SLUGS.overview,
  );
  return {
    activeTab,
    tabs: [
      {
        value: GATEWAY_OVERVIEW_TABS.llm,
        label: "LLM",
        href,
        querySelector: preserveFilterParams,
      },
      {
        value: GATEWAY_OVERVIEW_TABS.mcp,
        label: "MCP",
        href,
        querySelector: (query) => ({
          ...preserveFilterParams(query),
          tab: GATEWAY_OVERVIEW_TABS.mcp,
        }),
      },
    ],
  };
}

function preserveFilterParams(
  query: ParsedUrlQuery,
): Record<string, string | string[] | undefined> {
  const preserved: Record<string, string | string[] | undefined> = {};
  for (const key of FILTER_QUERY_KEYS) {
    if (query[key] !== undefined) {
      preserved[key] = query[key];
    }
  }
  return preserved;
}
