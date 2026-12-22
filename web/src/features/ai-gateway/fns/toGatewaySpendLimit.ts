import { normalizeGatewaySpendBudgetAlertThresholds } from "@/src/features/ai-gateway/fns/spendLimits/normalizeGatewaySpendBudgetAlertThresholds";
import type { GatewaySpendBudgetFormValue } from "@/src/features/ai-gateway/types/gatewaySpendBudgetFormSchema";
import type { GatewaySpendLimit } from "@/src/features/ai-gateway/types/gatewaySpendLimit";

/** A checked form value as the budget the API takes. */
export function toGatewaySpendLimit(
  value: GatewaySpendBudgetFormValue,
): GatewaySpendLimit {
  return {
    interval: value.interval,
    limitUsd: Number(value.limitUsd.trim()),
    alertThresholds: normalizeGatewaySpendBudgetAlertThresholds(
      value.alertThresholds,
    ),
  };
}
