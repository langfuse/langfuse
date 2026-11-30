import type { GatewaySpendBudgetInterval } from "@/src/features/ai-gateway/constants/gatewaySpendBudgetIntervalOptions";
import {
  getGatewaySpendLimitWindowEnd,
  getGatewaySpendLimitWindowStart,
} from "@/src/features/ai-gateway/fns/gatewaySpendLimitWindow";

/** Next reset timestamp formatted in the viewer's locale, or undefined for limits that never reset. */
export function formatGatewaySpendBudgetResetsAt(
  interval: GatewaySpendBudgetInterval,
) {
  return getGatewaySpendLimitWindowEnd(
    interval,
    getGatewaySpendLimitWindowStart(interval),
  )?.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
