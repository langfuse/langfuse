import { CHB_ACTIVATION_MAX_POLLS } from "@/src/ee/features/billing/utils/chbCheckoutActivation";

export type ChbPlanChangeState = "activating" | "activated" | "unconfirmed";

/**
 * Where an immediate ClickHouse Billing plan change stands while the page waits
 * for the gateway's webhook. Success is confirmed only to a visit that waited
 * for it: null when the plan was already reached before this visit polled, as
 * on a reload that kept the marker.
 */
export function chbPlanChangeState({
  isTargetReached,
  polls,
  isPolling,
}: {
  isTargetReached: boolean;
  polls: number;
  isPolling: boolean;
}): ChbPlanChangeState | null {
  if (isTargetReached) return polls > 0 || isPolling ? "activated" : null;
  return polls >= CHB_ACTIVATION_MAX_POLLS ? "unconfirmed" : "activating";
}
