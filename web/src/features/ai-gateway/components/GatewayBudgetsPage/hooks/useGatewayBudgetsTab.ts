import { useRouter } from "next/router";

import type { GatewaySpendTab } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/constants/gatewaySpendTabs";

/**
 * The Budgets page tab, kept in the `tab` query parameter. Only gateway
 * managers see user and group budgets, so everyone else always gets the keys tab.
 */
export function useGatewayBudgetsTab(
  canManageGateway: boolean,
): GatewaySpendTab {
  const router = useRouter();
  if (!canManageGateway) return "apiKeys";
  if (router.query.tab === "apiKeys") return "apiKeys";
  if (router.query.tab === "groups") return "groups";
  return "users";
}
