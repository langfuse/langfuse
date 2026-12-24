import type { FilterState } from "@langfuse/shared";

import {
  GATEWAY_SPEND_TABS,
  type GatewaySpendTab,
} from "@/src/features/ai-gateway/components/GatewayBudgetsPage/constants/gatewaySpendTabs";

import { NO_GATEWAY_SPEND_SUBJECT_ID } from "@/src/features/ai-gateway/constants/gatewayGroupSpendDimension";

/** Spend of exactly these keys, users, or groups; none matches nothing. */
export function toGatewaySpendFilters(
  tab: GatewaySpendTab,
  selectedIds: string[],
): FilterState {
  return [
    {
      column: GATEWAY_SPEND_TABS[tab].column,
      operator: "any of",
      value:
        selectedIds.length > 0 ? selectedIds : [NO_GATEWAY_SPEND_SUBJECT_ID],
      type: "stringOptions",
    },
  ];
}
