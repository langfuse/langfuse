import { useRouter } from "next/router";

import type { GatewaySpendTab } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/constants/gatewaySpendTabs";
import { GATEWAY_GROUPS_ENTITLEMENT } from "@/src/features/ai-gateway/constants/gatewayGroupsEntitlement";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";

/**
 * The Budgets page tab, kept in the `tab` query parameter. Only gateway
 * managers see user and group budgets, and groups require the Enterprise
 * entitlement; non-managers always get the keys tab.
 */
export function useGatewayBudgetsTab(
  canManageGateway: boolean,
): GatewaySpendTab {
  const router = useRouter();
  const hasGroupsEntitlement = useHasEntitlement(GATEWAY_GROUPS_ENTITLEMENT);
  if (!canManageGateway) return "apiKeys";
  if (router.query.tab === "apiKeys") return "apiKeys";
  if (router.query.tab === "groups" && hasGroupsEntitlement) return "groups";
  return "users";
}
