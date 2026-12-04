export type PlanCardPaymentNotice =
  | "details-unavailable"
  | "payment-method-invalid";

/**
 * What the plan card says about payment under the plan name. A subscription
 * whose details failed to load is reported as such, never as a missing
 * payment method.
 */
export function planCardPaymentNotice({
  canManageSubscription,
  isLoading,
  hasSubscriptionInfo,
  hasValidPaymentMethod,
}: {
  canManageSubscription: boolean;
  isLoading: boolean;
  hasSubscriptionInfo: boolean;
  hasValidPaymentMethod: boolean;
}): PlanCardPaymentNotice | null {
  if (!canManageSubscription || isLoading) return null;
  if (!hasSubscriptionInfo) return "details-unavailable";
  return hasValidPaymentMethod ? null : "payment-method-invalid";
}
