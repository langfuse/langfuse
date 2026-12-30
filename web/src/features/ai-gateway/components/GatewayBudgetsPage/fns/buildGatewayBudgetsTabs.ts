import { Lock } from "@langfuse/icons";

import type { PageTabsProps } from "@/src/components/layouts/PageTabs";
import {
  GATEWAY_SPEND_TABS,
  type GatewaySpendTab,
} from "@/src/features/ai-gateway/components/GatewayBudgetsPage/constants/gatewaySpendTabs";
import { GATEWAY_GROUPS_ENTITLEMENT_REASON } from "@/src/features/ai-gateway/constants/gatewayGroupsEntitlement";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";

export function buildGatewayBudgetsTabs(
  organizationId: string,
  activeTab: GatewaySpendTab,
  hasGroupsEntitlement: boolean,
): PageTabsProps {
  const href = buildGatewayPagePath(organizationId, GATEWAY_PAGE_SLUGS.budgets);
  return {
    activeTab,
    tabs: [
      { value: "users", label: GATEWAY_SPEND_TABS.users.label, href },
      {
        value: "groups",
        label: GATEWAY_SPEND_TABS.groups.label,
        href,
        querySelector: () => ({ tab: "groups" }),
        disabled: hasGroupsEntitlement
          ? undefined
          : { disabledReason: GATEWAY_GROUPS_ENTITLEMENT_REASON },
        icon: hasGroupsEntitlement ? undefined : Lock,
      },
      {
        value: "apiKeys",
        label: GATEWAY_SPEND_TABS.apiKeys.label,
        href,
        querySelector: () => ({ tab: "apiKeys" }),
      },
    ],
  };
}
