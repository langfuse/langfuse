import { formatBillingDay } from "@/src/ee/features/billing/utils/formatBillingDate";

export type BillingPlanStatus = {
  label: string;
  color: "info" | "filled" | "error" | "warning" | "success";
};

/**
 * The badge beside the plan name. A paid plan has none until its subscription
 * details have loaded, so a failed or pending request never reads as "Active"
 * or "Payment needed". A plan being activated after checkout has none either,
 * so the card never says "Free" under the activation banner.
 */
export function billingPlanStatus({
  plan,
  isActivating,
  hasActiveSubscription,
  hasSubscriptionInfo,
  hasValidPaymentMethod,
  cancellationDate,
  planSwitchDate,
}: {
  plan: string | undefined;
  isActivating: boolean;
  hasActiveSubscription: boolean;
  hasSubscriptionInfo: boolean;
  hasValidPaymentMethod: boolean;
  cancellationDate: Date | null | undefined;
  planSwitchDate: Date | null | undefined;
}): BillingPlanStatus | null {
  if (isActivating) return null;
  if (plan === "cloud:enterprise-trial")
    return { label: "Trial", color: "info" };
  if (!hasActiveSubscription) return { label: "Free", color: "filled" };
  if (!hasSubscriptionInfo) return null;
  if (!hasValidPaymentMethod)
    return { label: "Payment needed", color: "error" };
  if (cancellationDate) {
    return {
      label: `Ends ${formatBillingDay(cancellationDate)}`,
      color: "warning",
    };
  }
  if (planSwitchDate) {
    return {
      label: `Switches ${formatBillingDay(planSwitchDate)}`,
      color: "warning",
    };
  }
  return { label: "Active", color: "success" };
}
